# Agent Bridge fork plan and backlog

## Goal and change control

Deliver a Git-tracked, usage-conscious Agent Bridge fork with explicit session
participation, bounded inbox alerts, optional DSH compatibility and local tools,
and one dashboard server. Keep the currently installed server and profiles intact.
ARM is not enabled for this work.

The active Codex goal supplies scope and ordering. When the user edits that goal,
reconcile this backlog before dependent work, record scope changes here, and keep
stable item IDs. An edit is not acceptance evidence or deployment authorization.
This document is the versioned backlog, not a second task scheduler.

Scope amendment: the user explicitly said to skip grading. Its unfinished
authority draft is preserved in a local Git stash named "Deferred grading
authority draft at user request". Do not resume that draft without a new request.
Grading authority/scoring/strength summaries are excluded from this release's
completion criteria. Existing unscored/default-off compatibility code remains inert.

## Delivery order and acceptance

| ID | Priority | Work | State and acceptance |
| --- | --- | --- | --- |
| B01 | P0 | Explicit session participation and disconnect | Verified in the release candidate. Native identity opt-out persists; authenticated dashboard/MCP actions disconnect the exact registration, cancel owned waits and revoke its grant. No hook re-enrollment; sibling/broker survive. Handoff acceptance is enforced separately. Reconnect truthfully requires a subsequent explicit host action. |
| B02 | P0 | Bound inbox alerts | Integrated locally, final audit pending. Durable exact-ID reservations and one-shot attachment claims gate Codex queue, hooks, Claude channel/rewake and opencode/T3 notification paths. Defaults max1/5min and3 unanswered; only stricter policy settings allowed. Manual user-turn inbox consumption or explicit re-enable resets unanswered count without deleting cooldown/dedup. Hook/channel batch passed 87 tests, separate policy/delivery batch42. No live host activation. |
| B03 | P0 | Resolve confusing dashboard controls | Integrated and rendered in isolated preview. Separate session options require explicit selection/save; disconnect leaves sibling/broker live; reconnect truthfully says host action required. Desktop and 390px phone viewport inspected, no horizontal overflow. Existing ownership control label/tooltip clarifies supervision transfer. This is preview proof, not installed-server activation. |
| B04 | P1 | Reconcile and review existing packages | Reconciled in the release candidate. Backend c9e36c5, DSH 0fba3eb and UI 10cc107 were integrated and corrected for exact live grants, detached-process consent, dashboard contracts and unknown outcomes. Final integrated batch296 passed. Supplied reviewer attribution cannot establish approved competence; grading authority is deferred. |
| B05 | P1 | Integrate opt-in DSH | Integrated locally, review still required. Real registration-bound grant store now crosses detached-process boundary; authenticated live-owner check fails closed. Backend stand-in removed. Focused DSH/backend/dashboard/target batch passed 43 tests with fake DSH CLI. Live provider acceptance remains untested and unauthorized. |
| B06 | P1 | Integrate optional local tools | Integrated locally, final audit pending. Advisory bridge-advice.v1, atomic dispatch attempt budgets, independent watcher with isolated endpoint loops, artifact checks, saved command results and protected secret operations are present. Grading authority/scoring explicitly deferred by the user; draft stashed, existing proposals remain unscored. No automatic approval/dispatch/retry/account polling. |
| B07 | P1 | Verify and publish reviewable Git changes | Final verification passed:296 tests/22 files, typecheck and all-plugin build. Draft review stack starts at https://github.com/Rehcerphs/agent-bridge/pull/1; backend #2, guardian #3 and host/DSH/waker #4 published. Final dashboard/evidence branch review/05-dashboard-release-evidence completes the stack. See RELEASE_RC1.md for commands, mappings and limitations. Source-only candidate; no deployment or live restart. |
| B08 | P2 | PowerContext integration feasibility | Decision documented in POWERCONTEXT_FEASIBILITY.md. Local metadata is 1.6.0, plugin targets port 8000, no listener observed during inspection. Prefer existing-service reuse for a future bounded pilot. Host binding and live health remain unverified; no installation or runtime change. |
| B09 | P2 | Bounded project recall pilot | Conditional on B08. One explicitly selected backend and project scope, separate session read/capture consent, redaction, provenance, freshness and injection tests. Manual recall first. Enforce token/character/time caps and cache/dedup. Compare end-to-end usage including memory generation against no recall before enabling automation. |
| B10 | P3 | Unified dashboard pages | Planned. Reuse existing Bridge server for communication, jobs, optional tools, context and a separate hardware page. Usage data comes from already observed readings. Preserve upstream attribution and links. Additional service installation remains a separate decision. |
| B11 | P1 | Antigravity session waker | Implemented locally using officially documented App-supplied agentapi send-message to the exact current native conversation. No standalone agy resume/print/new-conversation fallback. Per-session notice/direct mode and explicit host executable configuration added to dashboard. Default off; positive idle + handling/alert consent, durable limits, bounded redacted direct body, failed/unknown no-retry. Focused fake-transport batch26 and combined batch66 passed. App executable/context availability and live consumption remain unproved and unauthorized to test. See ANTIGRAVITY_WAKER.md. |

## Context component decisions

### Selected follow-up: B13 Context page and AB:CDE workspace

The user selected B10's same-server Context page, an Expo/NativeWind monochrome
dashboard rework, easy copy controls and one combined Communication pane with
All/Chat/System filtering. AB:CDE expands to Agent Bridge: Collaborative
Development Environment (confirmed branding handoff). Expo exports static web
assets into existing harness bundles, served by the existing authenticated Bridge
server. Original job/settings controls remain reused at /classic/ within the
new shell. No second server, CortexDB service, native app or deployment.

Context lists only eligible connected native peers, with global availability
and exact session read consent default off. DSH must explicitly connect/send
from the desired session first; do not discover/enroll unrelated sessions.
Read bounded redacted Bridge activity only. Native context token metrics remain
unknown until an exact supported saved-data reader is implemented; never infer
them from message counts. No automatic capture, account reads or memory writes.
Communication uses existing Bridge mail and send APIs, preserving single-send
workflow; filters do not mark read or change routing. New body-copy controls are
explicit user actions. No monitoring/model calls were added.

### Selected follow-up: B12 experimental DSH Windows containment

The user selected only DSH workers launched through this fork; DSH desktop-native
tools and installed profiles are excluded. Reuse the existing private Job Object
helper. Keep global/session options default off and require the optional
`experimental_windows_containment: true` argument on a normal background spawn.
No additional mandatory agent tool calls, periodic checks or diagnostics in the
ordinary workflow. Ownership must be confirmed before launch; failed setup stops
without retry, uncertain cleanup holds follow-ups. Bounded local disposable-process
proof is distinct from a real DSH/provider task. No deployment or restart.
Implementation verified with30 tests/5 files, typecheck and build. Reuses existing
saved-result/deduplicated completion delivery; no extra watcher or agent polling.
Real Windows disposable tree tests passed; actual DSH/provider execution is open.

- DSH cue-bank: candidate for local keyword/topic-switch recall patterns, not an
  automatic installation. Its cross-profile/user storage needs project isolation
  and per-session capture/recall opt-in. Pin and review source/license before reuse.
  https://github.com/itr-del/dsh-cue-bank
- Hindsight: supplied legacy recall.py URL is 404 and old Codex integration is
  retired. Current Coding Agents integration and embedded mode are alternatives,
  not an additional default memory layer. Defer unless a measured gap justifies it.
  https://github.com/vectorize-io/hindsight/blob/main/hindsight-docs/docs-integrations/codex.md
  https://github.com/vectorize-io/hindsight#python-embedded-no-server-required
- PowerContext: preferred feasibility candidate for scoped, source-linked history,
  reviewed learning and handoffs. README permits embedding Core; Python package
  requirements mean one dashboard does not establish one process. Existing plugin
  tools are present, but local health/version/scope and integration costs are unproved.
  https://github.com/oceanbase/powercontext

## Verification boundaries and open gates

Worker-reported tests are package evidence, not integrated acceptance. The final
director-run batch passed296 tests/22 files; typecheck, all-plugin build and
isolated rendered desktop/mobile checks passed. These supersede earlier pending
integration notes in B02/B05/B06. Windows Job Objects, DPAPI, live model and real
DSH provider acceptance remain unproved. Do not repeat live tests or enable a
model endpoint merely to close these gates. Grading authority/scoring is deferred.

Final Antigravity configuration render proved notice defaults, saved direct mode
without enabling handling/alerts, explicit fake transport path and truthful
unverified status. Phone rendering had no horizontal overflow. This supersedes
the pending render notes in B11; it does not prove a live App wake.

Previous ARM validation remains separate: sixth smoke result not approved for
content accuracy; account-read impact inconclusive; real post-acceptance crash
boundary and stronger Windows containment unproved. Preserve all existing holds.

## Completion boundary

B01 through B07 and B11 form the first release candidate. B08 produces a feasibility
decision, not automatic installation. B09 and B10 remain backlog until explicitly
selected through a goal edit. First milestone completes only after reviewed fork
commits, focused passing checks, isolated UI proof and an accurate limitation list.
Grading is explicitly excluded at the user's request.
