# Reusable development tools

| Tool | When to use | Controls and isolation |
| --- | --- | --- |
| `./scripts/build-tray.ps1 -Bundle $zip -Tests` | Build Windows tray and local server lifecycle tests | Use the release ZIP with its SHA-256 file. See [Windows tray](../docs/WINDOWS_TRAY.md) for isolated checks and rollback. |
| `node scripts/fork-preview.mjs` | Render/check the fork dashboard with four fake local sessions (Codex, Claude, Antigravity, DSH) | Run `npm run build:dashboard` first. Disposable Bridge and transcript roots, fake account/model readers, builds its own workers, `--port=0` and `--lifetime-ms=600000` defaults. Stop with SIGINT; never points to installed profiles. |
| `npm run build:dashboard` | Export the Expo/NativeWind web app for the same-server dashboard | Builds to ignored node_modules/.cache/dashboard-web; no listener, provider, install or profile change. `npm run build` also copies these assets and licenses into the existing harness bundles. |
| `node scripts/test.mjs all <test files>` | Run focused verification | Repository runner supplies isolated test home and pipe. Prefer completion output over periodic polling. |
| `node scripts/verify-dashboard.mjs` | Rebuild and run the combined dashboard release checks before packaging | Uses the isolated test runner and Chromium. Set AB_BROWSER_BIN if needed. Set AB_ZOOM_BROWSER_BIN to a full Playwright Chromium executable to also check native 200% and 400% tab zoom in a disposable profile. Requires all selected suites to run without skips. JSON results stay under .agent-bridge-test/dashboard-checks. |
| `node scripts/verify-hosts.mjs <codex> <antigravity> <dsh>` | Smoke-test three packaged or installed MCP roots in that order | Creates a temporary Bridge home with a synthetic Codex thread and checks the reported versions, tools and peer/ping calls. No live host or provider turn. Set AB_PACKAGE_BROWSER=1 and AB_BROWSER_BIN to verify the candidate CLI and dashboard at phone and desktop widths against exactly three synthetic peers. The browser check sends fixture messages between isolated plugin processes only, including an Antigravity reply with reply_to. |
| `python scripts/package-hosts.py <new external directory>` | Package Codex, Antigravity and DSH after npm run build | Produces a versioned ZIP, SHA-256 and unpacked host files without installed profiles or private plugins. |
| `python scripts/package-migration.py --output <new external directory>` | Migrate committed source and filtered Git history with provenance | Python3.11+ and Git. Excludes generated bundles, test-run scratch state and token files; no stash or uncommitted files. Verifies bundle clone, ZIP CRC and content hashes. Never installs or starts services. |

Preview output includes an ephemeral local dashboard login URL. Do not publish it.
The preview retains its disposable home for inspection; it does not install or
activate the fork, guardian, providers or startup tasks.
