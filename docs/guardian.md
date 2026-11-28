# Independent observer (B06)

This foreground, deterministic observer is disabled by default. It never listens,
dispatches, approves, retries jobs, restarts processes, installs software or changes
profiles. Parent integration must wire `guardianRunCommand(home, configPath, signal)`
and `guardianHealthCommand(statePath, maxAgeMs)`. No CLI main wiring or report API
is supplied by this package.

Admission authenticates the existing broker pipe and resolves the exact live peer
registration. Both global and incarnation-bound session `stalledJobAlerts` grants
are required. Native identity is captured from that peer, never from configuration.
The captured monitoring scope survives target death and broker loss. Each tick reads
native participation from disk: explicit disconnect or corrupt consent stops it.
Changing the extension grant after admission does not terminate the captured scope;
disconnect the native session or abort the foreground command to stop monitoring.
There is no HTTP dependency in the deterministic loop.

Example configuration (replace all placeholders; this does not activate anything):

```json
{
  "version": "bridge-guardian.v1",
  "enabled": false,
  "sessionId": "exact-live-peer-id",
  "target": {
    "pid": 1234,
    "creationIdentity": "OS-creation-identity-from-process-identity-helper",
    "heartbeatPath": "C:/operator-selected/target-heartbeat.json",
    "maxAgeMs": 30000
  },
  "statePath": "C:/operator-selected/guardian-state.json",
  "intervalMs": 5000,
  "maxTicks": 720,
  "maxEvidence": 64,
  "modelConsent": false,
  "model": { "enabled": false },
  "dsh": { "enabled": false },
  "notification": { "enabled": false }
}
```

Target heartbeat format is `{ "heartbeatAt": 1790000000000 }` (UTC epoch ms).
Missing, stale, future, unknown identity, proven absence and PID reuse are distinct.
The target must produce its own heartbeat; this package does not manufacture one.
State includes the guardian heartbeat, bounded transition evidence and endpoint
health. Identical consecutive observations are deduplicated across restarts.
Evidence IDs contain a random run UUID and cumulative tick number. State has the
strict `bridge-guardian-state.v2` schema and is bound by SHA-256 to the complete
parsed config, home and authenticated owner incarnation (including target PID and
creation identity). Only a genuinely absent file starts a new scope. Corrupt,
oversized, unsupported-version, unreadable or mismatched state fails closed without
overwriting it. Legacy v1 state is not automatically migrated. Bounded evidence,
last observation, endpoint event signatures, calls, failures, backoff deadlines and
tick budget are loaded on restart. Restart does not renew any budget. Changing
target, owner incarnation, endpoint, model or config requires operator review and
a separately selected state path; the old scope is preserved.

Before broker admission or state loading, CLI acquires `<statePath>.lock` with
exclusive `wx` creation. Existing locks always deny startup. There is no liveness
guess, stale-lock removal or automatic replacement. Normal cleanup removes only
the lock whose file identity and random owner token still match this invocation.
A crash can leave a lock behind: the operator must verify no writer remains before
manually resolving it. Direct embedders of `startGuardian` must provide the same
exclusive-writer boundary; the CLI helper `withGuardianStateLock` is exported.
External health reports healthy/stale/stopped/unknown without contacting the watcher.
It describes heartbeat freshness, not proof that the target is healthy.

Model observation, DSH observation delivery and generic notification each have
separate disabled-by-default enabled flags, explicit HTTP(S)
endpoints, intervals, timeouts, maximum backoff and maximum call counts. Defaults:
60s interval, 5s timeout, 300s backoff cap, 10 calls. None discovers endpoints.
Model also requires an explicit `modelId`, `modelConsent: true` and live `localReasoner` grants; DSH requires
live `dsh` grants. DSH endpoints must be notification-only operator-selected adapters,
not command/dispatch endpoints. Payload is versioned, content-free transition
evidence: no paths, target IDs, native identities, credentials or log contents.
Model requests carry the existing strict `bridge-advice.v1` prompt and accept only
that JSON response with supplied evidence references. Advice is redacted and inert.
No returned instruction changes watcher state, consent or permissions.

### Explicit custom adapter contracts

The model endpoint must use a numeric loopback host (`127.0.0.0/8` or `[::1]`);
DNS names including `localhost`, LAN and remote hosts are rejected. No redirects
are followed. Enabled example (only after separate consent and adapter setup):
`"model": { "enabled": true, "modelId": "operator-chosen-model", "endpoint": "http://127.0.0.1:12345/advice" }`.

This is a **custom raw advice adapter**, not a Jan UI, OpenAI-compatible chat,
Ollama, or other provider API. The watcher POSTs JSON
`{ "version": "bridge-guardian.v1", "model": "operator-chosen-model", "prompt": "..." }`.
The adapter selects exactly that configured model and returns a successful HTTP
response whose body is the raw `bridge-advice.v1` object defined by
`src/extensions/reasoner-contract.ts`. There is no `response`, `choices`, streaming
or provider envelope. Unknown fields, invalid actions and invented evidence
references are rejected. No adapter, Jan endpoint or provider integration is
installed, discovered or exercised by this package.

DSH and generic notification are independent observation-only custom adapters.
Each receives `{ "version": "bridge-guardian.v1", "evidence": [...] }` with only
bounded `{ "id", "at", "observation" }` entries. Notification never receives model
prompts, advice, paths, PIDs, session IDs, logs or free-text task content. HTTP success
acknowledges transport only; the bounded response is discarded and cannot trigger
state changes or dispatch. The selected endpoint must itself be notification-only.
Each loop records the latest attempted event ID; unchanged observations are not
resent even after failure or restart. Transitions during a backoff are coalesced
to the latest observed event. Healthy observations are saved locally, not sent.

Endpoint checks run in separate asynchronous loops with independent schedules and
failure counters. Slow endpoints do not delay deterministic ticks or other loops.
Failures postpone the next scheduled observation/notification with bounded backoff;
there is no immediate transport retry. Deterministic observation and saving continue
after endpoint failure. Before any send, the call count, event signature and
pessimistic failure/backoff are durably saved through a serialized snapshot writer.
An ambiguous or interrupted send stays charged and is never automatically replayed.
Storage failure stops observation and prevents further sends. Filesystem writes
remain a local dependency; network waits never hold the snapshot writer.
Abort/disconnect is observed between calls/ticks, so stop
latency includes the current OS probe and in-flight configured endpoint timeout. No live endpoint
acceptance is claimed. Shutdown waits for bounded in-flight transport timeouts;
responses arriving after disconnect are discarded.

## Windows opt-in startup procedure (documentation only)

After parent CLI integration and operator review, select an isolated state path,
verify the target PID **and creation identity**, target heartbeat writer and native
session grants. Run the foreground command first and inspect external health and
evidence. An operator may then manually create a Windows Task Scheduler task that
runs that reviewed command under their own account, only at their explicitly chosen
trigger. Leave automatic restart-on-failure off; set a finite execution limit. Do
not register a service, store credentials in arguments or auto-enable endpoints.
No startup task is installed by this package. Startup admission still needs a live,
authenticated, explicitly opted-in owner; it fails closed if unavailable.

On stale guardian heartbeat, stop and inspect the recorded evidence, process identity,
native disconnect state, heartbeat writer and filesystem access. Recovery is an
operator decision: no automatic restart of watcher, target, broker or session.
