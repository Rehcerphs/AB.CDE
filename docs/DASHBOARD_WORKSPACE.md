# AB:CDE workspace

Agent Bridge: Collaborative Development Environment is an Expo SDK57 web app
using React Native Web and NativeWind4. It is part of this fork, not a separate
service. Stable NativeWind4 is retained; the supplied NativeWind5 dark-mode page
identifies v5 as pre-release. The requested black/grey/white design uses a fixed
dark web palette. No native iOS or Android application is claimed here.

## Build and package

Run root `npm ci`, `npm run typecheck`, `npm run typecheck:dashboard`, and
`npm run build`. The normal build exports Metro web assets and copies them into
each existing harness bundle alongside its MCP server/CLI. Runtime requires only
the existing Bridge dashboard server; Expo/Metro do not run as servers.
No model, provider or account endpoint is needed to build or view the page.

The authenticated root opens the workspace when built assets are present.
`/workspace/` is its fixed asset/page prefix. `/classic/` preserves the original
Bridge dashboard and controls with a neutral theme. Development/Tasks now uses a
React run list with manual refresh and a link to the original job controls.
Environment/Config reuses scoped original settings controls in same-origin panels;
those controls have not been independently rewritten as React components.

The original dashboard key cookie, Host and Origin checks remain authoritative.
Static assets require authentication and are read only from the fixed build root;
path escapes, unknown extensions and source maps are refused. Assets and Context
do not introduce another listener or port. No running installation was changed.

## Context and communication

Context is explicitly enabled for a selected registered native session. See
CONTEXT_PAGE.md for bounded saved evidence and missing-metric limits. Copy session
ID and redacted handoff buttons never copy dashboard authentication tokens.
The access-recovery page has copy buttons for the existing dashboard commands.

Communication combines chat and system messages as speech bubbles, with
All/Chat/System and session filters, message copying and a recipient-specific
composer. Refresh is manual; filtering is local and does not acknowledge mail,
mute alerts, alter policy or dispatch tasks. Sender metadata supplies display
classification; message text cannot approve anything. Send timeout/failure keeps
the draft and reports unknown outcome without automatically retrying.

Chat bubble geometry is adapted from GFean/react-native-chat-bubble under MIT;
the original license is retained in apps/dashboard/LICENSE.chat-bubble and the
exported notices. Its legacy React18/RN0.71 package is not installed. The local
adaptation uses the workspace versions and Expo-compatible react-native-svg.
Upstream Agent Bridge attribution remains linked in the workspace footer.

## Verification boundaries

The preview uses a disposable Bridge home with fake registrations and a labelled
synthetic handoff. It never accesses installed profiles or starts native agents.
Backend fixtures verify consent, redaction and bounds; HTTP fixtures verify shared
authentication and fixed asset containment. Native model context meters, live DSH
session integration and live host waking remain distinct from preview evidence.

Focused verification: 36 tests across six files passed, including Context
consent/redaction, same-server authentication/assets, settings and communication
filter behavior. Root and dashboard typechecks passed. Complete builds exported
the Expo web app and all five existing plugin bundles with third-party notices.
The chat classification regression for Bridge's `you` sender passed after the
rendered send check identified it. Test counts overlap and are not summed.

The in-app browser rendered the desktop and390px-wide mobile web views. Context
access enabled only the selected preview session and displayed its real synthetic
saved Bridge message; other sessions stayed off and unknown metrics stayed blank.
All/System filters, an explicit send to a disposable preview peer, session-ID copy
feedback and both access-recovery copy confirmations were exercised. A mobile
overflow was corrected; document scrollWidth and clientWidth both measured390px.
The browser tool's virtual clipboard could not independently read/paste web API
clipboard contents; successful write feedback was observed, not a cross-tool
clipboard-content assertion. No native phone app or installed-profile run was made.

Agents and Config are separate navigation tabs. Agents reads connected harness peers and recent running-job counts from the existing state endpoint; the dashboard sender is excluded. Activity stays unknown if unreported. Config reuses existing controls in three scoped panels: Agent settings, Optional features, and Connections. No new save or permission APIs are introduced.

Primary navigation follows AB:CDE: Agents, Bridge (Communication), Collaboration (Context), Development (Tasks), Environment (Workspace and Config). Submenus carry icons. Existing route keys remain compatible; a bare root opens Agents. Environment's project-linking view and agent action drawers remain separate unfinished work; renaming does not implement them.
