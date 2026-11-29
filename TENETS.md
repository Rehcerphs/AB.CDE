# Agent Bridge fork

## Scope and architecture

The fork adds dashboard-controlled optional local tools and DeepSeek Harness
compatibility. Every new feature defaults off. Preserve existing Agent Bridge
message delivery, job ownership, native permissions and installed profiles.
Use the existing dashboard HTTP server, authentication and Origin checks.
New features use Node's local runtime and the existing SQLite/file stores.
The independent crash watcher may be a lightweight process without a listener.
Local reasoning is event-triggered and explicitly configured. It proposes actions
and cannot grant permissions. Credentials stay outside prompts and HTTP results.

## Implementation packages

- DSH adapter. Add opt-in native CLI delegation and result parsing, registration
  or messaging where the host provides a supported boundary, and installer/profile
  configuration. Preserve native permission modes. Report unsupported host
  capabilities explicitly. Inspect the installed CLI or public SDK before choosing
  flags. Fake CLI tests precede any separately requested provider execution.
- Local tools. Reuse existing Bridge recovery, Windows ownership, command runners
  and data stores where possible. Add long-command completion, artifact hashes
  and verifier evidence, budget/attempt guards,
  deterministic inactivity/crash observations, local advisory inference, protected
  local secret use and hardware status. A feature setting must gate actual behavior.
  Grading authority, scoring and strength summaries are deferred at the user's
  request. Existing unscored proposals do not establish approved reviews.
- Dashboard. Give each feature its own setting, input validation and operational
  status. Expose tools through the existing authenticated dashboard routes. Show
  unknown and uncertain results truthfully. Keep routine messaging at one send call.

## Shared interfaces

The backend package owns src/extensions/config.ts with readExtensionSettings(home)
and saveExtensionSettings(home, patch). Export ExtensionSettings and DEFAULT_EXTENSION_SETTINGS.
Use boolean keys dsh, longCommands, artifactVerification, budgetGuards,
workerGrading, stalledJobAlerts, localReasoner, sealedSecrets, hardwareStatus,
windowsContainment inside settings.enabled. Each defaults false. Further options
are explicit and bounded. Existing Bridge config is retained in config.json.
DSH runtime integration reads readExtensionSettings(home).enabled.dsh.
Global availability does not grant consent to act on a session. Each new session
starts disabled and requires explicit session-scoped opt-in. DSH requires both
gates before job admission and native execution. Bind consent to the originating
authenticated Bridge peer identity, not a display name, root ancestor, process
environment flag or another session's dashboard toggle. Missing origin is denied.

Global availability does not authorize a session. New sessions start with all
optional capabilities disabled and require explicit per-session opt-in before
tools act on their behalf. Another session's choices cannot enroll a session.
Fail closed when the originating session or its authorization is unavailable.
Keep native development subagents separate from optional ARM supervision.

Antigravity waking uses an explicitly configured App-supplied agentapi transport
to an exact existing conversation. Never fall back to agy resume/print or a new
conversation. Notice/direct modes retain session opt-in, dedup and alert limits.
Report transport acceptance separately from consumption and fake tests from live proof.

DSH Windows containment is experimental and limited to newly launched bundled
background workers. Global/session availability plus the optional spawn argument
select it; no extra agent tool calls or routine diagnostics are required. Assign
only the dedicated runner before DSH starts, never shared hosts. Requested setup
failure stops without retry or uncontained fallback; uncertain cleanup holds
queued follow-ups. Other agents retain upstream ownership behavior.

Publish accumulated integration work as stacked review units with bounded source
diffs, preserving source-commit mappings. The local integration branch is not a
single oversized review or deployment. Do not publish generated bundles as source.

Backend owns src/extensions/ and exposes a handler for /api/extensions/* to be
called after existing dashboard authentication/Origin checks. The dashboard
package owns src/cli/extension-settings-page.ts and exports markup and script
strings for the existing dashboard. The director integrates imports and calls
in src/cli/ui.ts and src/cli/ui-page.ts. DSH owns agent unions and CLI/job/MCP
integration. Keep edits in separate worktrees and return commits for review.

## Development and verification

The Expo web workspace is apps/dashboard (SDK57, React Native Web, NativeWind4).
Root npm workspaces install its pinned graph. npm run build exports the app and
packages its static assets beside each MCP/CLI bundle; there is no Expo server
in production. The existing authenticated Bridge HTTP server serves /workspace/
and preserves original controls at /classic/. npm run typecheck:dashboard checks
the web source. Keep Context opt-in per exact live native session and read only;
do not start collectors, import transcripts, or estimate missing token metrics.
Communication filters are presentation only, never read receipts or routing.

Node 24+ and npm ci install the pinned dependencies. npm run typecheck checks
TypeScript. Use the repository's Vitest runner for focused affected tests and
npm run build for generated bundles. Feature commits exclude plugins/*/dist.
Use isolated AGENT_BRIDGE_HOME and a temporary dashboard port in runtime tests.
Test default-off behavior, enable/disable persistence, existing messaging,
DSH fake-CLI result/permission failures, unknown outcomes and data redaction.
Perform a rendered browser check of the settings on the isolated server.
Record actual test commands and results in the handoff, keeping logs outside Git.

## Git ownership

origin is the user's GitHub fork. upstream is rennerdo30/agent-bridge.
The integration branch is release/rc1-integration, based on
54b5c250197036ca396a19137a668dcfb3f7dc3e. Give independent implementation
packages separate feature branches/worktrees and review before integration.
