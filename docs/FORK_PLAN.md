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

## Delivery order and acceptance

| ID | Priority | Work | State and acceptance |
| --- | --- | --- | --- |
| B01 | P0 | Explicit session participation and disconnect | Integrated locally, final UI/review pending. Native identity opt-out persists, authenticated dashboard/MCP actions disconnect exact registration, cancel owned waits and revoke extension grant. Lifecycle tests prove sibling/broker survive and no hook re-enrollment before explicit reconnect. Dashboard reconnect truthfully requires a subsequent explicit host action. Optional choices default false; job-acceptance routing still needs enforcement review. |
| B02 | P0 | Bound inbox alerts | Integrated locally, final audit pending. Durable exact-ID reservations and one-shot attachment claims gate Codex queue, hooks, Claude channel/rewake and opencode/T3 notification paths. Defaults max1/5min and3 unanswered; only stricter policy settings allowed. Manual user-turn inbox consumption or explicit re-enable resets unanswered count without deleting cooldown/dedup. Hook/channel batch passed 87 tests, separate policy/delivery batch42. No live host activation. |
| B03 | P0 | Resolve confusing dashboard controls | Integrated and rendered in isolated preview. Separate session options require explicit selection/save; disconnect leaves sibling/broker live; reconnect truthfully says host action required. Desktop and 390px phone viewport inspected, no horizontal overflow. Existing ownership control label/tooltip clarifies supervision transfer. This is preview proof, not installed-server activation. |
| B04 | P1 | Reconcile and review existing packages | In progress. Backend c9e36c5 and initial UI 10cc107 cherry-picked. Dashboard resolves exact live peer registrations; focused integrated checks passed 16 tests with 2 browser skips and typecheck passed. DSH remains separate, UI action/session reconciliation ongoing. Supplied reviewer attribution cannot establish approved competence. |
| B05 | P1 | Integrate opt-in DSH | Integrated locally, review still required. Real registration-bound grant store now crosses detached-process boundary; authenticated live-owner check fails closed. Backend stand-in removed. Focused DSH/backend/dashboard/target batch passed 43 tests with fake DSH CLI. Live provider acceptance remains untested and unauthorized. |
| B06 | P1 | Integrate optional local tools | Partly integrated. Versioned bridge-advice.v1 prompt/strict schema separates evidence-linked facts/inferences/missing evidence and bounded proposed actions, with redaction and fake endpoint/injection tests; latest focused batch passed 21 tests. Worker reviews persist as unscored proposals pending trusted approval integration. Dispatch budget hook, independent watching, endpoint controls and approved scoring still need review/integration. No automatic approval/dispatch/retry/account polling. |
| B07 | P1 | Verify and publish reviewable Git changes | Pending. Resolve contracts, typecheck, focused regression tests, build, isolated rendered UI and security checks. Split review units at repository size limits. Publish branches/PRs only to the fork. Keep runtime logs and generated artifacts outside source commits. No deployment or live server restart. |
| B08 | P2 | PowerContext integration feasibility | Decision documented in POWERCONTEXT_FEASIBILITY.md. Local metadata is 1.6.0, plugin targets port 8000, no listener observed during inspection. Prefer existing-service reuse for a future bounded pilot. Host binding and live health remain unverified; no installation or runtime change. |
| B09 | P2 | Bounded project recall pilot | Conditional on B08. One explicitly selected backend and project scope, separate session read/capture consent, redaction, provenance, freshness and injection tests. Manual recall first. Enforce token/character/time caps and cache/dedup. Compare end-to-end usage including memory generation against no recall before enabling automation. |
| B10 | P3 | Unified dashboard pages | Planned. Reuse existing Bridge server for communication, jobs, optional tools, context and a separate hardware page. Usage data comes from already observed readings. Preserve upstream attribution and links. Additional service installation remains a separate decision. |
| B11 | P1 | Antigravity session waker | Added by user goal edit, transport gate open. Installed agy help confirms exact-conversation resume and stream-json stdin, but no send-to-already-running-session command. Resuming a second process is not proof of live delivery. Establish an owned live-session transport before implementing opt-in inbox notice/direct bounded delivery. Enforce exact target, durable dedup/cooldown/mute/disconnect; never use a fresh provider task as a wake. Fake tests first; live provider/model/account calls remain unauthorized. |

## Context component decisions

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

Worker-reported tests are package evidence, not integrated acceptance. Backend
reported 94 tests; DSH reported 113 plus a 28-test rerun; UI reported one passed and
two browser skips. Revalidate integration. Windows Job Objects, DPAPI, live model,
real DSH provider acceptance and rendered UI remain unproved. Do not repeat live
tests or enable a model endpoint merely to close these gates.

Previous ARM validation remains separate: sixth smoke result not approved for
content accuracy; account-read impact inconclusive; real post-acceptance crash
boundary and stronger Windows containment unproved. Preserve all existing holds.

## Completion boundary

B01 through B07 and B11 form the first release candidate. B08 produces a feasibility
decision, not automatic installation. B09 and B10 remain backlog until explicitly
selected through a goal edit. First milestone completes only after reviewed fork
commits, focused passing checks, isolated UI proof and an accurate limitation list.
