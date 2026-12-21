# AB.CDE dashboard backlog

14 December 2026 · [Audit and release review](REPORT.md) · [Visual baseline](index.html)

Production acceptance remains open. Source implementation and isolated verification are tracked below. Keep the release checkboxes open until the corresponding workflows have passed on the applicable installed hosts.

### Combined release check · 14 December

Run `node scripts/verify-dashboard.mjs` with Chromium available and `AB_ZOOM_BROWSER_BIN` pointing to full Chromium. The combined run passed all 202 tests across 24 suites with no skips. It rebuilt the web export and enabled the browser fixtures. The JSON report stays in the local test directory.

- D13 · The exported Connections panel opened Classic pairing against a temporary loopback desktop server and SQLite registry. A simulated Android client claimed the invitation through the in-process gateway. Chromium matched the comparison code and verified the default answer permission was off. The panel showed Paired. Cancelling revocation retained access. Confirming revocation changed the panel to Revoked on return and the gateway rejected the issued credentials. No physical phone, camera scan, TLS listener or live device was used.
- D17 · The exported dashboard passed axe-core checks in light and dark across Overview, five primary pages, six additional Project views and two additional Settings panels. The isolated browser checked keyboard focus, arrow navigation, long paths and viewport bounds with CSS zoom at 200%. A separate full Chromium run used native tab zoom at 200% and 400% on Overview, Agents, Messages, Projects, Activity, Files, Jobs and Settings. It verified the changed viewport and pixel ratio, horizontal bounds and keyboard reachability of all five navigation links. Automated checks cannot verify screen reader behavior or every data-dependent state.
- D16, D21 · Chromium added a real disposable Git repository and a non-Git folder through the exported dashboard. It checked a missing path, saved file and folder references, reload, an untracked file, the branch and worktree commit, cancellation and confirmed removal. File contents and HEAD survived removal. This used a single worktree.
- D20, D23 · A simulated seven-hour gap tested matching across reconnects. A second harness with the same native ID stayed out of the session trace. Skipped checks, failed preflight and replacement registrations left earlier requests unresolved.
- Still open for rollout are the installed host reload and exact live session checks, approved live wake and provider interactions, physical device pairing and assistive technology on the installed dashboard. Use the release gates below. Identical version labels alone cannot identify the installed build.

### Implementation checkpoint

- D19, D02, D18, D10 · The directory combines live registrations, observed departures, local participation records and on-demand Antigravity discovery. The picker searches projects and workers. Link and Move update browser groups. Sends check registration identity. Older records can lack identity evidence.
- D01, D03–D07, D14 · Overview and Waiting share the roster and attention count. One-time approvals have their own non-reusable route. A failed roster read disables targeting. Classic and legacy Workspace links remain available.
- D08, D09, D11–D13, D15 · Search, decisions, capacity, run controls, owner chat, diagnostics and settings are integrated. Verify live remote navigation, provider availability, ownership and failure handling before retiring any Classic workflow.
- D20, D22 · Check the selected registration, consent, App route and global executable separately. Routing, receiver insertion, wake attempts, transport outcome and replies have separate evidence. A marked-read record alone cannot prove consumption. Missing transport evidence stays unknown.
- D21, D23 · Collaboration includes folder references, Git views, sessions, sharing and project activity. Activity uses event-time folders and bounded local assignment history. No reconstruction of pre-instrumentation incidents is guaranteed.
- D16, D17 · Isolated tests cover the exported dashboard, simulated outages, narrow layouts, keyboard interaction, theme and reduced motion. Native Chromium zoom passed on the isolated export. Assistive technology, long outages and installed-host checks remain open.

### Project Context follow-up

- D21, D22 · Global dashboard availability and individual project grants are independent. Group changes check each member's harness, registration and native chat. Use Shared context to revoke just one session.
- The isolated exported dashboard test uses three chats in one folder. Two are explicitly linked. Neither the global setting nor membership alone grants access. A mismatched snapshot is rejected. Context access exposes saved Bridge activity in the local dashboard and does not forward messages to agents.

### Navigation and recovery follow-up

- D01, D05, D08 · Keep owner drafts, scoped receipts, queue answers, pending actions and search filters in the current dashboard tab. Reload clears this temporary state. A child destination requires a fresh list after returning.
- D05 · The exported dashboard test simulates an unavailable event stream and a hidden tab. It checks polling recovery, message arrival, a running task finishing and preservation of recipient and draft.
- D17 · Escape dismisses the session picker, returns focus to its summary and leaves the recipient alone. Keyboard reopening focuses the search field.

### Wake checks for D16, D20 and D22

- Run `node scripts/test.mjs all test/antigravity-wake.test.ts test/inbox-alert-policy.test.ts`. The isolated run passed 37 tests with simulated time, local message storage and stand-in App commands.
- New mail behind 32 reserved IDs, large escaped bodies, mail arriving during a send and cooldown expiry are covered. A deferred check must honor an intervening read, opt-out, busy state, shutdown or change of native chat. No repeat send for an attempted ID.
- These checks do not establish that the installed App received the messages or explain the historical outage. Retain separate evidence for the exact native chat, transport acceptance and any reply.

### Release candidate 5167afdb

The packaged CLI served the dashboard in a temporary Bridge home. Three
synthetic MCP clients registered from the packaged Codex, Antigravity and
DSH roots. Both Codex round trips passed, including reply_to correlation
with Antigravity. Chromium opened the five sections at 320 and 1024 CSS
pixels. Separate bookmark tests covered reload and Back, an unavailable
remote job, and phone access without a configured phone host.

Run the optional packaged browser check in ../../scripts/TOOLS.md on a
fresh candidate. The installed files passed the version and tool checks
in isolation. Native application reload, active-project routing, approved
App wake, paired devices and real accessibility checks remain open.

### Estimates

S, M and L estimate relative effort. Priorities for D19–D23 are planning recommendations. D19 comes first because routing and assignment depend on session identity.

## Rollout

| Phase | Tickets | Exit check |
|---|---|---|
| 1. Reliability | D19, D02, D18, D04, D05 | Two same-folder chats remain individually addressable after reconnect. Verify assignment, fresh data and correct draft routing. |
| 2. Dashboard | D01, D03, D06, D07, D10, D14 | Overview opens first. Pending work is visible from any page. Bookmarks and run links reach the intended target. |
| 3. Collaboration | D21, D22, D12, D20 | Project resources and session consent survive migration. Trace a message through supported delivery and wake events. |
| 4. Supervision | D11, D09, D08, D23 | Inspect task history, resolve approvals, hand off work, check capacity and reconstruct an incident. |
| 5. Consolidation | D13, D15 | Verify remaining Classic workflows on running hosts and finish native settings and diagnostics. |

D16 and D17 apply in every phase. D01 is a P0 requirement for the new dashboard. Keep the Classic queue accessible during reliability work.

## P0 • Identity, attention and continuous regression testing

- [ ] **D19 · L · Session discovery and registration** — Build one directory across harnesses. Show connection and registration separately from activity. Distinguish connected, disconnected, discovered but unregistered, saved or historical, running, idle and waiting for input. Show unknown when evidence is missing. Test two same-folder, same-name sessions on different hosts, a reconnect and an expired registration. Preserve the exact host, harness and native conversation identity across D02 and D18. Discovery alone must never register, wake or address a session. Explain how to connect an eligible chat.

- [ ] **D02 · S · Synchronize conversation and recipient** — From Alice’s filtered feed open Ben through both Agents and Message owner. Verify the thread, recipient, draft and receipt all identify Ben. Return to Alice and recover her draft. Verify offline, duplicate-name, delayed response and failed-send behavior using stable identities. Preserve intentional independent browsing with an explicit destination cue.

- [ ] **D18 · M · Assign from Agents** — Let users link one session to additional project groups or move it exclusively to one group. Preview removals before the action. Use a stable session identity independent of folder grouping. Keep Projects counts and Messages in sync. Verify duplicate links, cancellation, reconnect, empty groups and preservation of chat, draft, task ownership, working folder and consent. Never send a message or enable shared context through assignment.

- [ ] **D01 · M · Global attention queue** — Show a count on every page and a direct queue with owner questions, subagent questions and tool approvals. Distinguish answer, dismiss, allow once and deny. Verify a blocked session is visible before opening it, duplicate actions are prevented, and stale or rejected actions remain explainable. An answer must never grant permission.

- [ ] **D16 · M · Regression coverage** — Run continuously from phase 1 and before each rollout. Protect harness and project filters, missing-project help, project groups, provider marks, context metrics and evidence, opt-in settings, message categories, copy, dates, drafts and delivery semantics. Add focused tests for Communication state transitions.

## P1 • Navigation, continuity and collaboration

- [ ] **D03 · S · Classic and bookmarks** — Expose Classic globally. Test #/approvals, #/search, #/decisions, #/network, #/db and #/s/Alice on direct open, reload and Back. Preserve encoded targets or show a specific unavailable state. Include conditional phone routes.

- [ ] **D04 · S · Truthful connection status** — Derive status from bridge health independently of Context. Verify initial load, disconnected, stale and recovered states, including fresh timestamps without visiting Collaboration.

- [ ] **D05 · M · Shared updates** — After D04, subscribe to dashboard events with bounded polling fallback. Verify a new message and job transition appear while visible and after returning. Preserve drafts, scroll, selection and unsent edits. Test stream failure, retry and manual refresh.

- [ ] **D06 · S · Targeted job links** — After D03, put Open in Classic on each run. Preserve owner, group and remote identity. Test repeated names, missing jobs, deep links and return to prior filters.

- [ ] **D07 · M · Operational Overview** — Combine D01 and D04 with running work, recent messages, active sessions and capacity. Show meaningful empty, loading, partial and error states. Each summary must lead to its associated object.

- [ ] **D10 · M · Session picker** — Keep searchable project, session and worker shortcuts inside Messages with no global sidebar. Add a direct Message action on eligible cards. Test narrow screens, nested workers and preserving the selected session.

- [ ] **D14 · S · Navigation language** — Keep the full Overview menu on every page with the same five icons, ABCDE names, task subtitles and layout. Highlight the active section. Verify Back to Overview and the logo both return home on desktop and mobile. Keep the black and white base with gold for pending, blue for running, green for connected or complete, red for interrupted work and pink for projects. Test finding messages, tasks and settings without knowing the acronym.

- [ ] **D20 · L · Message delivery and wake visibility** — Keep one send call. Correlate each message with its exact destination and timestamped evidence for Stored, Delivered, Wake requested, Wake confirmed, Read and Replied. Show independent events as available. A wake may be unnecessary or unsupported. Never infer reading from delivery or confirmation from a wake request. Test queued mail, missing evidence, a failed Antigravity wake, delayed and out-of-order receipts, and a reply without a read receipt. Explain the failed step and safe recovery without automatically resending.

- [ ] **D21 · L · Project workspace explorer** — Bring the existing Development workspace and Collaboration groups into Projects. Provide Overview, Sessions, Shared context, Files and folders, Git changes, and Branches and worktrees tabs. Preserve saved browser groups, manual paths, attachments and Git inspection. Show connected, context-eligible and sharing counts separately. Verify two sessions sharing a folder, unavailable paths, a non-Git folder, branch and worktree identity, reload and old Workspace links. Removing a reference must leave files intact.

- [ ] **D22 · M · Per-session collaboration settings** — From a session show participation, automatic wake, supported transport, shared context and delivery capabilities. Identify the exact session and distinguish global availability from its own consent and effective state. Explain unavailable controls. Test two sessions in one folder, global disable, reconnect and a rejected save. Changing one session must leave the other unchanged. No implicit opt-in through discovery or assignment.

## P2 • Supervision and diagnostics

- [ ] **D08 · M · Global search and decisions** — Search messages, runs, decisions and archived conversations. Filter decisions by topic and text. Test keyboard access, empty results, archived targets and returning to results.

- [ ] **D09 · M · Capacity** — Show provider usage left, observation time, models, slot holders and queue order. Refresh independently. Unknown usage must not appear as zero. Keep context usage separate.

- [ ] **D11 · L · Run supervision** — After D06 and D10, show complete turns, steps, answers, follow-ups and child activity. Restore eligible controls, coordinator availability and supervisor handoff with note and explicit scope. Verify ownership, denial and partial failure.

- [ ] **D12 · M · Owner and remote chat** — After D02, distinguish direct mail, owner conversation and parent targeting. Show remote capabilities or a reason for unavailability. Verify supported and unsupported hosts, identity, queue receipts and no unintended broadcast.

- [ ] **D13 · M · Diagnostics and connections** — Expose Network, phone pairing when supported and read-only Database with raw/decoded values and row filters. Test unavailable capability, paired-device state, read-only boundaries and recovery.

- [ ] **D23 · L · Project activity history** — Build a chronological project timeline covering assignments, messages, decisions, task changes, connections and delivery failures. Link entries to their originating session, task or receipt. Filter by time, session and event type. Show gaps and retention limits. Reconstruct a simulated seven-hour wake outage from D20 receipts, including missing confirmations and recovery. Verify ordering, deduplication, project boundaries and history after reassignment.

## P3 • Consolidation

- [ ] **D15 · L · Native settings** — Replace iframe sections incrementally after D13. Compare defaults, models, participation, optional controls, errors and network settings against Classic. Preserve authentication and consent. Retire selectors only after parity.

## Every phase • Accessibility

- [ ] **D17 · M · Theme and accessibility** — Check accessibility on every changed flow. Restore Auto/Light/Dark, distinct status labels, visible focus, reduced motion and readable contrast. Verify keyboard-only use, long project names, zoom, narrow screens, picker dismissal and focus return.

## Release checks

Use isolated fixtures first. Record simulated and live results separately, including host, version, observed outcome and remaining gaps. Keep Classic available until each replacement workflow passes on the applicable running hosts. The prototype demonstrates design intent. This plan grants no permission to contact agents or modify active work.
