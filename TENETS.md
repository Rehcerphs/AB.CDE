# Agent Bridge fork

## Scope and architecture

Workspace project groups are saved in the dashboard browser. They link
reported local working directories and show connected sessions without
changing project ownership, session consent, or harness configuration.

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
For App user-mode delivery changes, follow docs/ANTIGRAVITY_WAKER.md and run
node scripts/test.mjs all test/antigravity-wake.test.ts. Keep the sender at
one Bridge send call. Live user-mode tests require an explicitly authorized
target and prompt. Sidecar opt-in is independent of installing the plugin.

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

The primary dashboard opens Overview at #/home. Keep #/overview as the legacy
Workspace destination. Direct sends from Messages require /api/send/direct
and broker dashboardDirect. Verify the selected registration at write time and
never retry by name. Folder grouping is independent of exact-session membership.
A failed roster lookup retains the prior snapshot and disables targeting.
One-time grants use /api/approvals/:id/once and the non-reusable relay origin
"dashboard once". Do not add that origin to reusable deciders. Run the focused
test/dashboard-directory.test.ts, test/approval-reuse.test.ts and exported
inbox browser test for these paths. See docs/dashboard-review/BACKLOG.md
for the dashboard workflow acceptance checks. For changes to hash routes,
Overview targets or Classic grouping also run test/dashboard-bookmarks.test.ts
with the same exported dashboard and AB_INBOX_BROWSER=1. Never resolve a
missing explicit group to the first available job. For dashboard state or
routing changes also run test/dashboard-recovery.test.ts with AB_INBOX_BROWSER=1.
Keep draft text in the dashboard instance, scoped to the registration and
destination. Never restore a child destination as a session-level send.

For Windows tray changes, follow docs/WINDOWS_TRAY.md and run the required
TrayChecks fixture against the packaged ZIP. Never kill a PID from a saved
dashboard record. Keep tray port choices separate from agent profiles.

Before a dashboard rollout, run `node scripts/verify-dashboard.mjs` (see
`scripts/TOOLS.md`) for the combined isolated checks. Keep native acceptance
separate from the generated Vitest report.

For delivery or activity changes, keep routing, receiver insertion, transport
acceptance and replies separate. The optional delivery-events.sqlite stores
metadata only. Avoid inference from current group membership, display names
or the marked-read flag. Test with test/communication-view.test.ts,
test/antigravity-wake.test.ts and test/project-activity.test.ts. Set
AB_ACTIVITY_BROWSER=1 and AB_SESSION_PICKER_BROWSER=1 with AB_BROWSER_BIN
for the isolated browser checks. Browser assignments are local to the
dashboard origin. Do not change a live wake policy to verify the UI.

The Expo web workspace is apps/dashboard (SDK57, React Native Web, NativeWind4).
Root npm workspaces install its pinned graph. npm run build exports the app and
packages its static assets beside each MCP/CLI bundle; there is no Expo server
in production. The existing authenticated Bridge HTTP server serves /workspace/
and preserves original controls at /classic/. npm run typecheck:dashboard checks
the web source. Keep Context opt-in per exact live native session and read only;
do not start collectors, import transcripts, or estimate missing token metrics.
Communication filters are presentation only, never read receipts or routing.
Inbox filters recent history by recipient name. For session settings or Inbox
changes, run npm run build:dashboard and the required isolated browser check
with AB_INBOX_BROWSER=1 via node scripts/test.mjs all test/inbox-browser.test.ts.
Optionally set AB_BROWSER_BIN to an installed Chromium test executable.
Agents and Collaboration identify connected projects by the broker-reported
project root, falling back to the working directory. Collaboration owns shared
project groups, native Antigravity discovery, and exact live-session Context
grants. Project access must never change the global Context switch. Require
the explicit harness, peer ID, native ID and registration start time for each
grant or revocation. For these changes run test/context-dashboard.test.ts,
test/extensions-dashboard.test.ts and the exported browser test
test/project-context-browser.test.ts with AB_INBOX_BROWSER=1.
Development Workspace owns local path references and on-demand Git
status/worktree inspection. Keep these reads authenticated, loopback-only,
bounded, and free of repository writes. Direct messages address an exact peer.

Bundled collaboration skills use the `ab-cde-collaboration` ID and the
AB.CDE Collaboration label. Keep the skill directory, frontmatter, Codex UI
metadata, and OpenCode installer path aligned. Skill branding does not change
MCP server identifiers or bridge message tags.

Delegate startup shares a monotonic turn deadline across root and machine
admission, metadata preparation and provider retries. Await queue cleanup
before returning. Preserve the underlying storage refusal and caller
cancellation. Verify with test/delegate-native-startup.test.ts and
test/runfeed-readiness.test.ts. test/antigravity-process.test.ts exercises a
fixture CLI through real stdio and does not demonstrate provider acceptance.

Node 24+ and npm ci install the pinned dependencies. npm run typecheck checks
TypeScript. Use the repository's Vitest runner for focused affected tests and
npm run build for generated bundles. Feature commits exclude plugins/*/dist.
For a three-host release, use scripts/package-hosts.py after building, then
scripts/verify-hosts.mjs against the unpacked roots and installed roots. Both
steps are required for that release. See scripts/TOOLS.md for arguments.
For packaged dashboard or routing changes, also run the optional
AB_PACKAGE_BROWSER=1 smoke check on the unpacked candidate with AB_BROWSER_BIN.
Only synthetic peers are used. A provider or App wake requires separate
evidence from an authorized native session.
Use isolated AGENT_BRIDGE_HOME and a temporary dashboard port in runtime tests.
The mixed-release process and handoff readiness tests read released bundles
from the upstream Git tags `v0.29.14` and `v0.29.12`, respectively. In a fork
checkout missing either tag, fetch the exact tag from the Agent Bridge upstream
before running its test.
Windows daemon receipt tests require a fixture volume whose root and every
ancestor pass the native lifecycle ACL checks. Use
`AGENT_BRIDGE_TEST_TEMP_ROOT` to select a qualifying isolated volume.
The Windows path suite also creates a disposable fixture owned by
`BUILTIN\Administrators`. Use a test identity allowed to assign that owner.
An `unsafe_acl` refusal during fixture setup leaves receipt behavior
unverified. Keep the volume and verifier permissions intact when diagnosing it.
Test default-off behavior, enable/disable persistence, existing messaging,
DSH fake-CLI result/permission failures, unknown outcomes and data redaction.
Perform a rendered browser check of the settings on the isolated server.
Record actual test commands and results in the handoff, keeping logs outside Git.

## Git ownership

origin is the user's GitHub fork. upstream is rennerdo30/agent-bridge.
The integration branch is release/rc1-integration, based on
54b5c250197036ca396a19137a668dcfb3f7dc3e. Give independent implementation
packages separate feature branches/worktrees and review before integration.
