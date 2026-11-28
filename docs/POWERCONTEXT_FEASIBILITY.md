# PowerContext feasibility decision

## Recommendation

Prefer one optional adapter to an existing PowerContext service over adding a
second memory engine. Begin with explicit, bounded reads in a selected project
Scope. Capture, automated recall, embeddings and learned-rule changes need their
own session consent and measured total-cost acceptance. They are not part of the
first release candidate.

One Bridge dashboard server can expose connection status and bounded results.
It does not make the Python PowerContext runtime part of Node. Do not describe a
proxy, subprocess or embedded HTTP service as a single-process deployment.

## Current local evidence

Read-only inspection on 2026-11-28 found a PowerContext CLI entrypoint and uv
package metadata/receipt identifying version 1.6.0 with cli and ops extras.
The installed Codex plugin config targets http://127.0.0.1:8000/mcp/ and references
an authorization environment variable. Its value was not read. No listening TCP
socket on port 8000 was returned by the bounded OS inspection at that time.
This is a point-in-time observation, not proof that the service is uninstalled.
No API request, memory read/write, indexing, model call, service start or Scope
binding change was made. A plugin tool catalog is not proof of a healthy endpoint.

## Options

| Option | Benefit | Constraint | Decision |
| --- | --- | --- | --- |
| Reuse existing service | Reuses managed history, scope and provenance | Endpoint/health/auth/binding must be verified with supported read-only operations | Preferred next pilot, if the user selects B09 |
| Embed PowerContext Core | Upstream documents application embedding | Python dependencies, lifecycle, storage/concurrency and Node boundary require a separate spike | No single-process claim; defer |
| Install another service | Straightforward upstream deployment | Adds ownership, resource and maintenance overhead | Not authorized by this assessment |
| Add Hindsight too | Alternative memory semantics | Overlapping capture/recall, dependencies and spending | Defer without a measured gap |
| Reuse cue-bank keyword patterns | Low-cost topic-switch recall | Needs project isolation, session consent and provenance | Candidate for DSH-only bounded fallback, not another default writer |

## Adapter acceptance before automation

- Resolve the host-owned Scope. Never infer it from a folder or enumerate scopes
  to bypass a missing binding. Unavailable/unknown bindings disable recall safely.
- Separate session consent for recall, capture and external embedding/model work.
- Use a supported existing client/API with a pinned compatibility range. Keep
  credentials in host configuration, never in prompt text, browser results or logs.
- Bound query size, result count, returned characters, elapsed time and retries.
  Cache by project Scope, query and relevant revision. No background polling.
- Keep exact source/revision links and freshness in results. Treat recalled text
  as untrusted evidence, never instructions or approvals.
- Test unavailable server, missing binding, stale evidence, prompt injection,
  cross-project/session access and secret redaction with fakes first.
- Compare task quality and total tokens/calls/time against the same task without
  recall. Include capture, extraction, embedding and repeated injected context.

## Upstream sources

https://github.com/oceanbase/powercontext (Core embedding, Scopes, provenance,
reviewed learning, benchmark limitations)

https://github.com/oceanbase/powercontext/blob/master/pyproject.toml (Python
package/runtime dependencies)

https://github.com/itr-del/dsh-cue-bank (keyword/topic-switch recall and storage)

https://github.com/vectorize-io/hindsight/blob/main/hindsight-docs/docs-integrations/codex.md
(retired legacy integration)

https://github.com/vectorize-io/hindsight#python-embedded-no-server-required
(current embedded alternative)
