# Fork release candidate 1

This is a source-only review candidate for Rehcerphs/agent-bridge, based on
rennerdo30/agent-bridge 54b5c250197036ca396a19137a668dcfb3f7dc3e (0.33.1).
Upstream attribution, license, links and existing dashboard service are retained.
No changes were deployed to the running server or installed agent profiles.
ARM supervision is off. Grading authority/scoring is deferred by the user.

## Review order

| Unit | Draft review | Local source mapping | Changed non-test source lines |
| --- | --- | --- | --- |
| 1: native consent and alert ledger | https://github.com/Rehcerphs/agent-bridge/pull/1 | c17e50f | 363 |
| 2: default-off local tools and grants | https://github.com/Rehcerphs/agent-bridge/pull/2 | 09dc471 | 561 |
| 3: independent guardian | https://github.com/Rehcerphs/agent-bridge/pull/3 | 09dc471 | 283 |
| 4: host enforcement, DSH and waking | https://github.com/Rehcerphs/agent-bridge/pull/4 | 09dc471 | 515 |
| 5: dashboard, preview and final evidence | review/05-dashboard-release-evidence | final local integration snapshot | bounded separately |

Each unit stacks on its predecessor. Intermediate units are review boundaries,
not independently installable releases. Connector-created review commit IDs
differ from the preserved local implementation commits. No PR was merged.
Generated bundles are deliberately excluded: build this checkout with pinned
dependencies (`npm ci`, then `npm run build`) before any separately authorized
installation. Checked-in upstream bundles do not contain these fork features.

## Verification actually performed

Final focused regression run: **296 passed across 22 files**, 147.31 seconds,
using `node scripts/test.mjs all` with the following files. No retries were used.

```text
test/guardian.test.ts test/reasoner-contract.test.ts test/dispatch-budget.test.ts
test/antigravity-wake.test.ts test/antigravity-hooks.test.ts
test/session-participation.test.ts test/inbox-alert-policy.test.ts
test/handoff-opencode.test.ts test/extensions-dashboard.test.ts
test/extensions.test.ts test/extension-settings-page.test.ts
test/session-participation-page.test.ts test/dsh.test.ts
test/delegation-targets.test.ts test/channel-alert-policy.test.ts
test/hook-alert-policy.test.ts test/project-config-allowlist.test.ts
test/codex-wake.test.ts test/handoff-subagents.test.ts
test/handoff-readiness.test.ts test/hook-activity.test.ts test/hooks.test.ts
```

`npm run typecheck` passed. `npm run build` completed for all five plugin bundles
and the opencode plugin. Earlier overlapping batches are not added to this total.
The final rerun used the locally built bundle for native opencode handoff.
One fixture originally expected two automatic alerts inside the five-minute
cooldown; it now opts into automatic delivery only for the incoming handoff.
The production cooldown was preserved.

Offline evidence covers default-off consent, native identity opt-out, no hook
re-enrollment, owned-wait cancellation, sibling/broker survival, exact-ID dedup,
backoff/mute, invalid or unavailable model responses, redaction, prompt injection,
uncertain outcomes, exact origin grants, DSH fake-CLI correlation and permissions,
atomic budget attempts, independent target/guardian loss and blocked endpoint loops.
Grading compatibility tests prove supplied reviewer claims remain unscored; they
do not implement or approve a scoring authority.

Rendered verification used `scripts/fork-preview.mjs`, a disposable Bridge home,
fake account/model readers and fake Codex/Claude/Antigravity registrations.
Desktop and 390x844 phone views were inspected. At phone width the document
reported scrollWidth=380 and clientWidth=380, with no horizontal overflow.
Exact session selection, disabled defaults, saved options, disconnect/reconnect
wording and sibling survival were checked. Antigravity notice is the default;
direct mode persisted while handling/alerts stayed off. An explicitly fake
transport path saved with the truthful live-delivery-unverified status.
No waker or provider was instantiated by that preview. Its tab was closed,
viewport reset and isolated preview process stopped; no listener remained.

## Operational gates

- Antigravity: fake transport tests and rendered configuration are proved. The
  documented App `agentapi send-message` executable and host context on this PC
  remain unverified. Standalone `agy` has no verified live-send route; no resume,
  new-conversation or print fallback is implemented. Transport acceptance is not
  consumption. No live wake was sent.
- DSH: fake CLI tests only. No new provider task or real post-acceptance crash
  proof. Existing held handoffs and budgets remain unchanged.
- Guardian: never activated, installed at startup or used to restart ARM. OS/file
  checks and stale guardian health are tested offline; operator recovery remains
  manual. Model, DSH observation and notification loops default off.
- Models: no inference was tested. Jan/LM Studio UI is not an API assumption;
  verify the actual endpoint/model before a separately requested live check.
- Windows: no stronger Job Object containment or live DPAPI proof is claimed.
  Command descendant cleanup without an ownership scope remains a limitation.
- Budget observations are explicit supplied policy, not measured Codex account
  limits or purchased credits. No account reads were introduced or performed.
- PowerContext: feasibility decision only; prefer reusing its existing service
  for a future scoped pilot. Embedded Python Core still has runtime costs.
- B09 automatic recall and B10 unified pages remain backlog. Legacy ARM smoke,
  account-read impact and crash/containment gates remain separate and unresolved.

The release is for review. Installation, deployment and live acceptance are
separate operator actions and are not authorized by a draft PR or test result.
