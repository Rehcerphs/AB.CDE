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
  and verifier evidence, budget/attempt guards, review-backed agent/domain grades,
  deterministic inactivity/crash observations, local advisory inference, protected
  local secret use and hardware status. A feature setting must gate actual behavior.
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

Backend owns src/extensions/ and exposes a handler for /api/extensions/* to be
called after existing dashboard authentication/Origin checks. The dashboard
package owns src/cli/extension-settings-page.ts and exports markup and script
strings for the existing dashboard. The director integrates imports and calls
in src/cli/ui.ts and src/cli/ui-page.ts. DSH owns agent unions and CLI/job/MCP
integration. Keep edits in separate worktrees and return commits for review.

## Development and verification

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
The integration branch is feat/opt-in-local-tools, based on
54b5c250197036ca396a19137a668dcfb3f7dc3e. Give independent implementation
packages separate feature branches/worktrees and review before integration.
