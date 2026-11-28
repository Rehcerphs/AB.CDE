# Experimental Windows containment for DSH workers

Applies only to new DSH background workers launched through this fork. It does
not contain the running DSH desktop app or its own native command tools. No ARM
supervision, new server, installed-profile changes or periodic polling is needed.

Enable Windows containment (experimental) globally and for the exact originating
session in the existing optional-tools settings, alongside DSH authorization.
Then use the normal single spawn call with an optional argument:

```json
{"agent":"dsh","prompt":"Inspect this project","title":"Inspect project","access":"read","wait":false,"experimental_windows_containment":true}
```

No extra agent checklist or status calls are required. Leaving that argument out
keeps experimental DSH containment off. Blocking `wait=true`, remote workers,
unbundled runners and `access=ask` are unsupported for this experiment. Normal
DSH permissions, budget and approval rules remain authoritative.

Completion uses Bridge's existing detached runner: save the result, send a stable
deduplicated completion/failure report to the owning session, then exit. The agent
does not need to stay active or poll. Delivery retries are bounded transport
handling, not reruns of DSH. Automatic host wake still requires that session's
existing handling/alert opt-in; otherwise the result is retained for the next
explicit inbox read. Broker storage acknowledgement is not proof of consumption.
Pink's existing launcher follows a comparable pattern using a verified native
return destination with ARM run-long. No Pink configuration, worker or watcher
was changed, and this fork does not require ARM to use its completion path.

The dedicated worker runner obtains a private Windows Job Object before DSH can
start. Assignment is attempted once. Failure stops the requested run rather than
silently launching it uncontained. Cleanup uses verified job membership, never
executable-name matching or attachment to an existing desktop/shared server.
Uncertain cleanup or remaining members fails the turn and prevents this runner
from automatically starting its queued follow-ups. Saved reports distinguish
remaining processes and cleanup errors; operator review owns any subsequent run.

Windows applications may reject nested ownership or behave differently when
background descendants are stopped. This is a cleanup boundary, not a sandbox,
backup, file rollback or guarantee against every form of process escape. Test
fixtures use disposable processes; no actual DSH provider execution is implied.

Focused development verification passed 30 tests across five files, typecheck
and all-plugin build. Two real Windows fixtures verified live-parent cleanup,
parent-loss final absence and an unrelated sibling surviving. After parent loss,
an empty stopped list means descendants were already gone, not that cleanup
actively killed them. The native DSH task/provider boundary remains untested.
