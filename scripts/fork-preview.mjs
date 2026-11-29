// Isolated rendered verification. Never starts a provider, reads accounts or
// uses the installed Bridge home. SIGINT/expiry stop only this preview's nodes.
import { build } from "esbuild";
import { mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { dashboardOutput } from "./build-dashboard.mjs";

const port = Number(process.argv.find(a => a.startsWith("--port="))?.split("=")[1] ?? 0);
const lifetimeMs = Number(process.argv.find(a => a.startsWith("--lifetime-ms="))?.split("=")[1] ?? 600000);
if (!Number.isInteger(port) || port < 0 || port > 65535 || !Number.isInteger(lifetimeMs) || lifetimeMs < 1000 || lifetimeMs > 3600000) throw new Error("Invalid preview bounds");
const home = mkdtempSync(join(tmpdir(), "bridge-session-preview-"));
Object.assign(process.env, { AGENT_BRIDGE_HOME: home, CODEX_HOME: join(home, "codex"),
  CLAUDE_CONFIG_DIR: join(home, "claude"), DSH_HOME: join(home, "dsh"), XDG_DATA_HOME: join(home, "xdg"),
  XDG_CONFIG_HOME: join(home, "config"), ANTIGRAVITY_HOME: join(home, "antigravity"), MUSE_HOME: join(home, "muse") });
delete process.env.AGENT_BRIDGE_PIPE;
const outdir = resolve("node_modules/.cache/fork-preview"); mkdirSync(outdir, { recursive: true });
await build({ entryPoints: ["src/core/history-worker.ts", "src/core/job-archive-worker.ts", "src/core/outcome-worker.ts", "src/core/backup-worker.ts"],
  outdir, outExtension: { ".js": ".mjs" }, bundle: true, platform: "node", format: "esm", packages: "external" });
const entry = join(outdir, "preview.mjs");
await build({ stdin: { contents: 'export {startUi} from "./src/cli/ui.ts"; export {BridgeNode} from "./src/core/node.ts"; export {resolvePipePath,resolveDbPath} from "./src/core/paths.ts"; export {loadOrCreateToken} from "./src/core/token.ts";',
  resolveDir: process.cwd(), loader: "ts" }, outfile: entry, bundle: true, platform: "node", format: "esm", packages: "external" });
const { startUi, BridgeNode, resolvePipePath, resolveDbPath, loadOrCreateToken } = await import(pathToFileURL(entry).href);
const pipe = resolvePipePath(home, {});
const log = { debug() {}, info() {}, warn(message) { console.error(message); }, error(message) { console.error(message); }, child() { return this; } };
const nodes = [];
let ui, closing;
const close = () => closing ??= (async () => { await ui?.close(); for (const node of nodes.reverse()) await node.stop(); })();
try {
  for (const [agent, name] of [["codex", "preview-owner"], ["claude", "preview-sibling"], ["antigravity", "preview-antigravity"], ["dsh", "preview-dsh"]]) {
    const node = new BridgeNode({ pipePath: pipe, dbPath: resolveDbPath(home), token: loadOrCreateToken(home), agent,
      name, cwd: home, autoWake: false, log }); nodes.push(node);
    await node.setSessionId(`native-${name}`); await node.start();
  }
  await nodes[3].send({ to: "preview-owner", body: "Synthetic preview handoff: Context page wiring is ready for review. No provider task was run." });
  ui = await startUi({ home, pipe, port, log, models: async () => [], usage: async () => [], dashboardAssets: dashboardOutput, embeddedCompatibility: true });
  console.log(JSON.stringify({ url: ui.url, home, purpose: "disposable preview", lifetimeMs }));
  const finish = () => { clearTimeout(timer); void close().then(() => process.exit(0), () => process.exit(1)); };
  const timer = setTimeout(finish, lifetimeMs);
  process.once("SIGINT", finish); process.once("SIGTERM", finish);
} catch (error) { await close(); throw error; }
