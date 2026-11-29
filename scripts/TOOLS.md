# Reusable development tools

| Tool | When to use | Controls and isolation |
| --- | --- | --- |
| `node scripts/fork-preview.mjs` | Render/check the fork dashboard with four fake local sessions (Codex, Claude, Antigravity, DSH) | Run `npm run build:dashboard` first. Disposable Bridge and transcript roots, fake account/model readers, builds its own workers, `--port=0` and `--lifetime-ms=600000` defaults. Stop with SIGINT; never points to installed profiles. |
| `npm run build:dashboard` | Export the Expo/NativeWind web app for the same-server dashboard | Builds to ignored node_modules/.cache/dashboard-web; no listener, provider, install or profile change. `npm run build` also copies these assets and licenses into the existing harness bundles. |
| `node scripts/test.mjs all <test files>` | Run focused verification | Repository runner supplies isolated test home and pipe. Prefer completion output over periodic polling. |

Preview output includes an ephemeral local dashboard login URL. Do not publish it.
The preview retains its disposable home for inspection; it does not install or
activate the fork, guardian, providers or startup tasks.
