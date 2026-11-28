# Antigravity inbox waking

The fork includes an optional waker in the existing Antigravity MCP process. It
does not add a server. Every native session starts with automatic handling and
inbox alerts off. Both must be explicitly enabled for automatic delivery.

## Transport boundary

The supported adapter is the Antigravity App's `agentapi send-message` command,
addressed to the exact current native conversation ID. The official sidecar
documentation describes this command and says the App supplies it in the
sidecar environment. Configure only the App-supplied executable and host context.
The fork never installs/enables a sidecar or changes Antigravity profiles for you.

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

In Session participation, select the exact session and explicitly enable
automatic handling and inbox alerts. `wakeMode` is a per-native-session option:
`notice` sends an inbox notice, while `direct` attaches at most 8192 bytes of
redacted peer message text. Unattached messages remain in the inbox.

The waker requires positive idle evidence and checks the executable's help for
send-message support before sending. It rechecks session identity and consent
after that check. Capability failures back off for five minutes.

The shared ledger reserves exact message IDs before the transport call. Limits
remain at most one alert per five minutes and three unanswered alerts before
mute. Disconnect, quiet mail and repeated unread messages cannot trigger another
send. Unknown or failed send outcomes are not retried. Direct attachment claims
prevent a later hook from automatically injecting the same body again.

Exit code zero means transport accepted, not model consumption. Messages are not
marked read by a wake. Explicit manual inbox consumption or operator re-enable
can reset the unanswered count while retaining deduplication and cooldown.

## Verification limits

Offline fake-executable tests cover opt-out, idle gating, exact native target,
notice/direct content, redaction, deduplication, cooldown, unsupported capability,
unknown outcomes and disconnect. No live App/CLI message, model request, provider
task, account read, profile change or sidecar installation was performed.
The local standalone CLI does not have `agentapi` on its normal PATH; live App
transport availability remains a separately authorized operational proof.
