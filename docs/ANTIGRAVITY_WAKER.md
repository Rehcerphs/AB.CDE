# Antigravity inbox waking

The fork includes an optional waker in the Antigravity MCP process and an
optional App-managed sidecars, each pinned to one explicitly selected conversation. Every native session starts with automatic handling and
inbox alerts off. Both must be explicitly enabled for automatic delivery.

## Transport boundary

The supported adapter is the Antigravity App's `agentapi send-message` command,
addressed to the exact current native conversation ID. The official sidecar
documentation describes this command and says the App supplies it in the
sidecar environment. Configure only the App-supplied executable and host context.
The normal plugin installer leaves sidecars and Antigravity profiles unchanged.

https://antigravity.google/docs/sidecars/#agentapi

The installed `agy` help documents conversation resume and streaming stdin, but
does not expose send-to-an-existing-live-process. Resume starts another process.
This adapter never uses `agy --conversation`, `--continue`, `--print`,
`new-conversation`, remote-control startup or a new provider task as fallback.
An ordinary CLI session without an App-supplied transport reports unavailable.

https://antigravity.google/docs/cli/headless/

## Configuration and operation

Set the host-only `antigravityWakeBin` setting to the absolute App-supplied
`agentapi` executable path. It defaults to null. A repository cannot select this
executable through project config. Clearing it disables the transport.

On Windows, the App may supply `agentapi.bat`. The waker accepts the App's
two-line launcher and invokes its absolute `language_server.exe` directly
with the `agentapi` subcommand. Message text is passed as an argument without
command-shell interpretation.

In Session participation, select the exact session and explicitly enable
automatic handling and inbox alerts. `wakeMode` is a per-native-session option:
`notice` sends an inbox notice, while `direct` attaches at most 8192 bytes of
redacted peer message text. Each wake considers up to 32 fresh messages after
excluding previously reserved IDs. Bodies that exceed the byte budget or the
encoded App frame limit stay in the inbox. Smaller messages can still fit.
Delivery history distinguishes an attached body from an inbox notice for
each message. Transport acceptance does not prove a read or a model turn.

The waker requires positive idle evidence, checks for send-message support, and
uses a read-only metadata request to verify the exact App conversation before
reserving a wake. It rechecks session identity and consent after these probes.
Unavailable transport checks back off for five minutes without consuming a
message's wake allowance.

The shared ledger reserves exact message IDs before the transport call. Limits
remain at most one alert per five minutes and three unanswered alerts before
mute. If fresh mail arrives during cooldown or an in-flight send, the idle
waker schedules a check at the end of cooldown. It rechecks native identity,
participation and unread mail before submission. No third message is needed.
Disconnect, quiet mail and repeated unread messages cannot trigger another
send. Unknown or failed send outcomes are not retried. Direct attachment claims
prevent a later hook from automatically injecting the same body again.

Exit code zero means transport accepted, not model consumption. Messages are not
marked read by a wake. Explicit manual inbox consumption or operator re-enable
can reset the unanswered count while retaining deduplication and cooldown.

## One-call App delivery

For an opted-in App chat, send once through the existing Bridge send tool to
`agy-<native-conversation-uuid>` when that receiver is listed. If a native
plugin already owns the chat, use its exact registered name or peer ID.
The separate App receiver requires both message options and
**Deliver bounded new messages**. Switching it to **Notice only** disables
that receiver’s automatic wake. The native MCP waker supports notice mode.
The App receiver accepts direct addresses only. Broadcasts and project aliases
cannot trigger user-mode submission. The sender needs no separate wake call.

The App supplies the environment for `agentapi send-message --as-user`.
This starts a user turn and can use model credits. AB.CDE labels delivery as
automated, treats peer content as untrusted and leaves approval decisions
with the operator. Only enable this mode for trusted local collaborators.

1. Build with `npm run build`. Keep the Antigravity dist directory and chunks together.
2. Add each exact native UUID to the host-only `antigravityUserWakeSessions` array.
   The original `antigravityUserWakeSession` setting remains valid.
   Set `antigravityWakeBin` to the App launcher. Enable automatic handling,
   alerts and direct delivery for that conversation only.
3. Configure a separate [App sidecar](https://antigravity.google/docs/sidecars/) for each chat with
   Node as its command. Pass four absolute or literal arguments in order,
   the bundled `antigravity-sidecar.mjs`, Bridge home, the selected native
   UUID, and the App launcher path. For a multi-root chat, append a fifth
   argument with the absolute local folder listed in that chat. Explicitly
   enable that sidecar in the App.
4. Start with a running broker and an idle top-level App conversation.
   The receiver checks the selected workspace against the chat. It skips registration if
   the native peer is present. Check the exact peer ID before a live test.
   After a failed startup check, reload just the sidecar when the chat is idle.
5. Disable that App sidecar and remove its UUID from the host settings to remove the route.
   Keep the default alert limits. A busy App or missing context can leave mail
   pending. A successful send alone cannot confirm a model response.

The sidecar uses a local, challenge-authenticated pipe with a fresh nonce
per connection. The App context stays inside the sidecar. The receiver checks
the exact target and idle state before reserving delivery and again before
submission. It never starts a replacement chat.

## Verification limits

Offline fake-executable tests cover opt-out, idle gating, exact native target,
notice/direct content, redaction, deduplication, cooldown, unsupported capability,
unknown outcomes and disconnect. Live App wake requires a disposable conversation
started in the App with its supplied transport.

An Antigravity CLI MCP smoke test and an App wake test exercise different
paths. For an isolated CLI smoke test of the installed AB.CDE plugin,
`agy --settings <temporary-file>` can grant just
`mcp(ab_cde_ab-cde/peers)` under `permissions.allow`. Headless mode cannot
prompt for that permission. A native Codex–Antigravity round trip can use
similarly scoped grants for `mcp(ab_cde_ab-cde/inbox)` and
`mcp(ab_cde_ab-cde/send)` in the temporary settings file:

1. In two disposable projects, use `peers` to confirm the registered names.
2. Send a quiet note from Codex to the exact Antigravity test peer, with a unique
   `message_id`. Resume the Antigravity test chat and read that ID through
   `inbox` with `include_quiet=true` and `mark_read=true`.
3. Send a quiet reply with its own ID and `reply_to` set to the original ID.
   Resume the Codex test chat and read the reply by its ID. Verify the message
   text, sender and reply reference in the native tool result.

For App wake acceptance, confirm the disposable App session can resolve its exact
native conversation through `agentapi`, then enable its handling and inbox
alerts in notice mode. Once the test session reports idle, send one ordinary
message to that exact peer and check for a notice in the same App conversation.
Record transport acceptance and the subsequent native inbox read separately.
