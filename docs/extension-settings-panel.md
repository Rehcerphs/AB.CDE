# Optional settings panel integration

Insert `extensionSettingsMarkup()` in Overview after default subagents. Insert
`extensionSettingsScript()` directly at the end of the page: it returns a complete
`<script>...</script>` tag. Both functions return strings with no arguments. This
panel is integrated in the fork dashboard. The installed server is unchanged.

## Global availability and session authorization

The ten global availability flags and ten session authorization flags are separate.
All checkboxes start unchecked. Global settings GET/POST
`/api/extensions/settings` use raw settings with `enabled`; POST sends only
`{enabled: {...ten booleans}}`. The backend preserves other settings.

The selector reads the dashboard's existing lexical `state.peers` snapshot, using
unique valid `peer.sessionId` values, with peer names as labels. Hosts and remote
peers with slash-qualified names are excluded. There is no guessed current session,
typed session ID, or automatic first selection. Unknown/slow broker snapshots
provide no selectable sessions. Existing `render()` is wrapped to update the list
without starting another poll or fetching settings on each render.

Selecting a session loads GET
`/api/extensions/sessions/<encodeURIComponent(sessionId)>`. Explicit save POSTs
`{enabled: {...ten booleans}}` to that path. Both responses must contain the matching
`sessionId` and all boolean flags in `enabled`. This follows backend commit
`c9e36c5`, read directly from `src/extensions/http.ts` and `sessions.ts`.

All action requests include `sessionId`. The UI requires loaded settings, a known
selected session, a saved session grant and global availability for the action's
feature. Merely checking an unsaved checkbox does not authorize actions. Session
switching resets grants before fetching. Disconnect, duplicate IDs, uncertain
save results and unavailable broker state disable actions. Response generations
prevent old session fetches from applying to a different selection.

The backend remains authoritative. The parent must provide `resolveSession` mapping
only live registered session IDs to unique registration incarnations, and revoke
grants on registration end. The panel cannot independently identify re-registration
under an identical ID. Durable grants remain bound to the exact registration and
require fresh live resolution on every action. New registrations cannot inherit them.

## Backend action contracts

Forms match `extensionOperationContracts()` and operation schemas in backend commit
`c9e36c5`. GET `/api/extensions/status` supplies advertised operation/feature pairs;
unadvertised forms remain disabled. There is no endpoint/model discovery or provider
probe. The reasoner endpoint is explicitly `127.0.0.1:<port>/api/generate`, using
the supplied local model only on explicit action submission.

| operation | fields in addition to operation and sessionId |
| --- | --- |
| `artifact.hash` | `root`, `files` as JSON string array |
| `long-command.start` | `executable`, `args` as JSON string array, `cwd`, numeric `timeoutMs` |
| `grade.record` | **Deferred by the user; form disabled.** Existing proposals remain unscored. |
| `budget.observe` | numeric `spent`, `limit`, `attempts`, `maxAttempts`, `observedAt`, `maxAgeMs`; saves operator-supplied policy for the exact live registration |
| `hardware.read` | none |
| `reasoner.advise` | numeric `port`, explicit `model`, `prompt`, optional bounded `evidenceRefs` |

The backend validates all numeric bounds, identifiers, paths, permission gates,
evidence and operation inputs. The browser requires inputs, nonnegative numbers
and valid JSON string arrays. Text fields are capped at 4096 characters. The
review form labels supplied reviewer attribution as untrusted and cannot submit.
It must not establish approved competence until trusted review integration exists.
DSH uses host configuration `dshBin` (default `dsh`); this panel does not install or
select a DSH profile. Global availability and the exact session grant gate native
admission and execution. Model overrides and live steering remain unsupported.

All requests retain `x-agent-bridge: 1`, JSON headers, same-origin credentials and
a bounded timeout. Settings and status fetch lazily on opening; refresh is explicit.
There is no additional timer or continuous polling. Saves and actions never retry
automatically. Only recognized status words render from action results; arbitrary
server bodies, paths, command output, advisory text and credentials are not echoed.
Returned action status is explicitly not independent proof of completion.

## Verification

Run `npx vitest run test/extension-settings-page.test.ts` and `npm run typecheck`.
The tests execute the generated script against a small fake DOM and intercepted
fetch implementation. They cover lazy loading, session selection, global/session
gates, raw encoded session routes and patches, session switching, unknown IDs,
duplicate/disconnected sessions, failed saves, unadvertised operations and safe
result rendering. They do not invoke browsers, servers, commands, DSH or inference.

The parent owns the rendered check against an isolated real dashboard and backend.
No browser install or launch attempts are required by this test suite. DOM layout,
responsive appearance, keyboard behavior, real resolver integration and action
execution remain outside these simulated tests. The release's separate isolated
desktop/mobile observations are recorded in RELEASE_RC1.md.
