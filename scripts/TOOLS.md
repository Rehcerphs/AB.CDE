# Reusable development tools

| Tool | When to use | Controls and isolation |
| --- | --- | --- |
| `node scripts/fork-preview.mjs` | Render/check the fork dashboard with three fake local sessions (Codex, Claude, Antigravity) | Disposable Bridge and transcript roots, fake account/model readers, builds its own workers, `--port=0` and `--lifetime-ms=600000` defaults. Stop with SIGINT; never points to installed profiles. |
| `node scripts/test.mjs all <test files>` | Run focused verification | Repository runner supplies isolated test home and pipe. Prefer completion output over periodic polling. |

Preview output includes an ephemeral local dashboard login URL. Do not publish it.
The preview retains its disposable home for inspection; it does not install or
activate the fork, guardian, providers or startup tasks.
