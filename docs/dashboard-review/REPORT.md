# Agent Bridge to AB.CDE • Dashboard audit

13 December 2026 | [Prioritized backlog](BACKLOG.md) | [Open the interactive prototype](index.html)

## Decision

Use the five AB.CDE names as Overview shortcuts with the existing icons. Keep project filters. Use the [prototype](index.html) as the visual baseline. Establish session identity and reliable routing before building the new Overview. A connected agent can be blocked on a human decision. The primary dashboard should make that visible without requiring a trip to Classic.

Compared the last pre-redesign page at `4a0349b7:src/cli/ui-page.ts` with the working tree based on `510c48e7`, including uncommitted dashboard changes, and the packaged Codex dashboard (web bundle prefix `df94a947`). The adjacent upstream-named folder already contained AB.CDE changes. This report describes the inspected versions, not every installed host.

## 0.34.0 follow-up • 14 December 2026

The follow-up compared `c36ce67f` with review branch tip `600a30ab`. Dashboard source matched. The five inspected host bundle copies shared the same dashboard JavaScript (prefix `04ab0cc6`). The browser checks used the packaged Codex UI with simulated responses. Matching bundles do not establish live host behavior.

| Result | Evidence and action |
|---|---|
| Reproduced wrong recipient context | Alice’s Inbox remained visible with Ben selected as recipient through both Agents and Message owner. D02 and D19 must preserve the exact session across navigation. |
| Still open | Six legacy routes fell back to Agents. The connection label still said “not loaded” with connected agents. Returning to Messages made no additional state request. Classic lost task selection. See D03–D06. |
| Verified useful behavior | Inbox filtered Alice’s incoming messages, her draft survived switching, and a saved folder group survived reload. Preserve these in D16. |
| Session membership gap | Linking one folder brought in both Alice and Ben. The existing group model cannot independently assign either session. Preserve folder links while introducing D18. |
| Ambiguous counts | Two connected peers appeared alongside zero eligible Context sessions in the fixture. D21 and D22 should distinguish connected, eligible and actively sharing. |
| Existing workspace | Development exposes folder references and Git inspection. Collaboration links folders and exposes Antigravity search. D21 consolidates these workflows under Projects. The old #/overview currently opens Workspace. Preserve access when Overview becomes the landing page. |

The [23-ticket rollout](BACKLOG.md) adds cross-harness discovery, delivery and wake evidence, a project explorer, per-session settings and activity history. D20 and D23 require controlled host verification before claiming a successful wake or reconstructing a real incident. Live approvals, physical devices, provider delivery and job admission were outside this browser review.

## Original observations in a browser with simulated data

| Finding | Reproduction and consequence | Work |
|---|---|---|
| Conversation and destination disagree | Filter Bridge to Alice. Open Ben’s task and choose Message owner. Alice remains the conversation filter while To becomes Ben. A reply can reach the wrong person. No message was sent. | D02 |
| Returning to Bridge can show old messages | The same return generated zero additional state requests. A response arriving while away can go unnoticed. | D05 |
| Header contradicts agent list | On first load two connected agents and one running job appeared with “Local connection · not loaded”. The header depends on Collaboration data. | D04 |
| Six old links lose their destinations | Open #/approvals, #/search, #/decisions, #/network, #/db or #/s/Alice at the new root. All landed on Agents. The old approvals route opened Waiting for you. | D03 |
| Job selection lost | Expand a task. The original controls link points to /classic/ without session or job information. The operator must locate the run again. | D06 |
| Drafts retained | Switching away from Alice and back restored her draft. Preserve this behavior when fixing routing. | D02 |
| Narrow layout | At 390 px the sampled Agents, Bridge and Tasks navigation and controls fit horizontally. This did not test every long label, keyboard or touch behavior. | D17 |

## Feature inventory and source review

“Classic” means the older UI is still served under /classic/ when the dashboard server is present. A missing primary entry does not imply a deleted API. Availability can depend on host support, permissions and configuration.

| Original workflow | Current experience and impact | Work |
|---|---|---|
| Overview combines alerts, sessions, runs, usage and messages | Agents opens first. Operational status is scattered across pages. | D07 |
| Waiting for you, owner and subagent questions, dismissal and tool decisions | No persistent queue or count in the new shell. A blocked agent may look healthy. | D01 |
| History across mail, runs, decisions and archived CLI conversations | Local filters cover only parts of the data. No equivalent global search or searchable decision log. | D08 |
| Database table browser, decoded/raw values and row filtering | Classic only. Diagnostics are hard to discover. | D13 |
| Usage left, model availability, slots, holders and queue | No combined capacity view. Models remain in embedded settings. Context tokens do not show provider quota. | D09 |
| Persistent searchable session tree and nested workers | Cards require Details before Message. Tasks flatten ownership. | D10 |
| Job transcript, steps, follow-ups and child conversations | Task expansion shows task, dates, owner and last output. Running history and intervention require Classic. | D06, D11 |
| Supervisor handoff, notes and coordinator availability | No corresponding primary session actions. | D11 |
| Owner chat, parent targeting and remote conversations | General composer targets eligible local peers and filters out job agents and remote hosts. An agent can appear in Agents without a message action. | D12 |
| Live event stream plus polling | Agents refreshes about every 15 seconds and Workspace periodically. Tasks loads on mount or refresh. Messages loads on mount, manual refresh or send. Context loads on entry or refresh. | D05 |
| Network and conditional phone pairing | Network moved to Environment → Connections. No primary Phones entry when pairing is supported. | D13 |
| Auto, Light and Dark | Primary presentation is dark. Classic’s injected monochrome styling also reduces the visual distinction between status colors. | D17 |
| Named destinations and persistent navigation | Bridge opens Communication, Development opens Tasks, Environment opens Config. Development and Collaboration share a component but expose different workspace controls. | D14 |
| Settings alongside Overview | Separate settings improve grouping. Environment embeds Classic and filters it using DOM selectors. Changes to Classic markup could hide controls. Nested scrolling remains a risk. | D15 |
| Full Classic navigation | Link below Tasks says “Open original job controls”. It hides the scope of the fallback and can be far below a long list. | D03 |

## Preserve during migration

Keep provider marks and filters, active projects, missing-project instructions, project groups, context evidence and metrics, session consent, optional settings, All/Inbox/Chat/System filtering, timestamps, copy, per-recipient drafts and the distinction between stored, queued and read. Keep remote restrictions explicit. See D16.

## Design baseline

The revised demo removes the global sidebar. Overview shows ABCDE labels with short destination names. Every page retains the Overview menu with identical icons, names and subtitles. The selected section is highlighted. Back to Overview and the logo both return home. Both routes and all five menu icons and subtitles were checked at the four prototype widths. Messages owns the searchable project and session picker. Decisions, attention and Overview stay in the header. History search stays above the content. Classic and demo controls sit in the footer. Agents owns sessions and workers. Bridge owns conversations and delivery. Collaboration owns projects, participation, context, handoffs and decisions. Development owns execution and run history. Environment owns settings, usage, diagnostics and connections.

## Evidence map

Paths are relative to the ABCDE root. Line references describe the audited working files.

- Original page at 4a0349b7, lines 1108–1210, 1265–1297 and 3743. Compare [Classic source](../../src/cli/ui-page.ts) and [server routing](../../src/cli/ui.ts#L430).
- [Shell and route fallback](../../apps/dashboard/App.tsx#L15), context loading at 95, messaging at 154 and header at 186.
- [Communication](../../apps/dashboard/src/Communication.tsx#L12), [filter model](../../apps/dashboard/src/communication-model.ts), [Tasks](../../apps/dashboard/src/Jobs.tsx#L49).
- [Agents and embedded settings](../../apps/dashboard/src/AgentConfig.tsx#L107), [Workspace](../../apps/dashboard/src/Workspace.tsx), [Classic styles](../../src/cli/dashboard-assets.ts#L21).
- Fallow 3.58.0 health analysis flagged Communication at cyclomatic complexity 21. Use that as a reason to test transitions. It does not prove an interaction defect. Workflow Forge and UI Super Skill guided the evidence and interface review.

## Limits and test page

The audit used isolated Chromium with synthetic API responses. No production approvals, sends, jobs, handoffs, remote hosts, phone pairing or live reconnects were exercised. Source-only findings still need end-to-end verification. The prototype is a separate design experiment. It does not fix the production issues or demonstrate backend parity.

Open index.html locally. Review the two pending items, inspect a run, switch between message recipients, search for “contrast”, and simulate losing connectivity. Reset restores the sample data. Classic destinations are shown as paths only. The ZIP includes the report and backlog. Source links require the original repository layout.


## Prototype validation

Chromium with a local file at 320, 390, 1024 and 1440 CSS pixels. Tested answering a sample question, allowing a simulated request, queue clearing, switching from Alice to Ben through Tasks, draft recovery, simulated send, decision search and disconnect/reconnect. Checked all nine page widths for horizontal overflow. No browser exceptions or HTTP requests were observed. The revised layouts are in overview.png and mobile.png. The four widths also passed the Overview to Bridge shortcut, session search and recipient selection checks. The page uses in-memory data and resets on reload. Settings and capacity are illustrative. No live event stream, full archive, real permission system or production deployment is included.


## Session assignment prototype

In Agents choose Assign on a session. Link adds membership to a group. Move makes the selected group the only membership. Both preserve the original conversation, draft and existing task association. Membership affects Projects and the Messages picker. Changes last until reload. The live dashboard groups folders, so this session-specific behavior needs separate implementation. The assignment screenshot shows the mobile dialog. The four tested browser widths passed linking, moving and draft recovery with simulated data.
