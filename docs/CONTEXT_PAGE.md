# Context page backend

This optional read-only backend runs inside the existing authenticated Bridge dashboard. No listener, provider, native transcript reader, model call, collector, capture, or memory writer is started. ARM remains off and CortexDB is deferred. Native DSH must explicitly connect/send through Bridge before appearing. Only registered local Codex, DSH and Antigravity peers with native session IDs are eligible. Remote peers, jobs, subagents, duplicate peer IDs and other agents are excluded.

## Integration and consent

Export `handleContextRequest({home,method,path,body?,peers,resolveSession?})` from `src/extensions/context.ts`. It returns `Promise<{status:number,body:unknown}|null>`; null means unrelated route. Pass actual authenticated local broker `PeerInfo[]` and the same exact-registration resolver used by `sessions.ts`. Call after existing authentication, Origin and request-size checks. The handler never accepts filesystem paths or native IDs supplied as request parameters.

`contextDashboard` defaults false. Existing settings and session-grant endpoints control global availability and exact registration consent. Snapshot access requires both, live resolution, and post-read revalidation. A reconnect invalidates the old grant. Listing works with the feature disabled and reads metadata/grant status only. The Context handler accepts GET with absent/null body; mutation returns 405, invalid input/IDs 400, unknown/ineligible peers or missing consent 403, unexpected failure 422 with a fixed error code. No exception text is returned.

## Stable response contract

GET `/api/extensions/context`:

```ts
{ version: 'bridge-context.v1', enabled: boolean,
  sessions: Array<{ id: string, nativeSessionId: string, name: string,
    agent: string, project: string, granted: boolean, startedAt?: number }>, asOf: number }
```

GET `/api/extensions/context/<encodedBridgePeerId>`:

```ts
{ version: 'bridge-context.v1',
  session: { id: string, nativeSessionId: string, name: string, agent: string, project: string },
  source: 'bridge-saved-context', asOf: number,
  metrics: { inputTokens: number|null, outputTokens: number|null,
    windowTokens: number|null, percent: number|null },
  events: Array<{ id: string, at: number, kind: string, summary: string, evidenceRef: string }>,
  missingEvidence: string[], truncated: boolean }
```

Times are Unix milliseconds. `name` is the validated peer name and `project` is its workspace basename. Labels accept at most 100 plain alphanumeric, space, underscore, dot, dash or parenthesis characters and must survive secret redaction unchanged. Invalid labels fall back to the agent kind or `Local project`. Full workspace paths and arbitrary titles are withheld. `granted` describes stored consent for the current live registration independently of global availability. Session lists stop at 100 entries. Snapshot events sort newest first. `asOf` is response time, not evidence freshness; each event carries its saved timestamp. `evidenceRef` is an opaque bounded-read reference, not a file path or transcript fetch URL, and is not stable across journal rotation.

## Evidence and limits

The journal portion reads only already-saved `home/context-events/YYYY-MM-DD-PID.jsonl` files. The message portion below reads the existing Bridge SQLite store. The existing context-journal module exposes a writer, so this module adds its own bounded reader without modifying collection. Maximum 128 directory entries inspected, 8 matching files read, 64 KiB tail per file, 50 events returned. Directory sampling is bounded and may omit newer files; `truncated` marks reached bounds and partial tails. Symlink/reparse paths are refused; unavailable sources produce missing evidence. Events require exact native session ID, same agent, no job association, and timestamp within the current registration. Unattributed/job events are deliberately omitted. Payloads never enter responses; summaries are fixed kind labels. A journal may legitimately have no matching events.

All metrics currently return null. Read-only inspection of codex-context-desktop's rollout parser confirmed explicit `token_count` records and `last_token_usage`, `total_token_usage`, `model_context_window` inputs. This implementation does not read those sources or infer an active meter from history length. `missingEvidence` always includes `native_token_metrics_not_collected` and `journal_is_partial_not_a_transcript`; missing/unreadable sources and empty bounded matches add explanatory codes. It makes no complete-history or active-window claim.

Offline verification: `npx vitest run test/context-dashboard.test.ts`; `npm run typecheck`. HTTP routing, frontend rendering and live operation belong to parent integration and are not proven by these tests.

## Saved Bridge message evidence

The same response contract now merges journal events with existing Bridge SQLite messages. `source` is `bridge-saved-context`. Message events use `kind: "message"`, `id` and `evidenceRef` of `bridge-message:<sha256-of-message-id>`, and `summary` beginning `Sent: ` or `Received: `. Journal IDs remain `bridge-context-journal:<file-sample-index>:<tail-offset>:<line-index>`. IDs are opaque evidence identifiers, not routes for fetching raw content. Frontend should render snippets as text, never HTML or instructions.

The reader uses `resolveDbPath(home)` and the `messages` schema from `src/core/store.ts`, opening SQLite read-only with query_only, trusted_schema off and a 100 ms busy timeout. No Store constructor is used because it can migrate/start maintenance. It samples only the most recent 512 rowids, then selects `(recipient = peer.name OR from_id = peer.id)` with timestamps at/after registration and at/before response time. This includes real messages from job workers addressed to the selected peer without exposing their unrelated conversations. At most 51 matching rows are read, 50 events returned across both sources, and each message snippet reads at most 16,384 characters. A bounded 16,385-character length probe detects clipped content without computing full body length. Duplicate delivery rows are deduplicated by message ID. Missing SQLite or incompatible schema returns an explicit missing-evidence code; it never creates a database.

Snippets redact bearer/API credentials, common token/password/secret assignments, key blocks, marked memory blocks and common absolute paths before clipping to 1,200 characters including the direction prefix. Redaction is conservative pattern matching and cannot identify every unmarked secret or arbitrary sensitive prose. Snippets are actual saved message excerpts after explicit consent, not fabricated summaries or a full transcript. Reached sampling/content limits set `truncated`; a sampled empty result does not prove absence of older evidence. `message_evidence_is_bounded_not_complete_history` is always present, and unavailable message stores add `message_store_unavailable_or_unreadable`.

Native Codex metrics remain deferred. The existing `history_files` index lives in the separate versioned history store and has no session-specific index in the inspected schema. This implementation does not scan it or open native files. All metrics remain null and `native_token_metrics_not_collected` remains explicit. A later reader must validate an exact indexed session, native session_meta identity, known CODEX_HOME/sessions containment and bounded IO before exposing observed usage.

Follow-up verification: 10 Context tests passed with the existing agent-bridge-settings checkout Vitest 5.0.2 runner and a temporary config because this checkout lacked its vite dependency. Repository typecheck passed. No dependency installs were performed.
