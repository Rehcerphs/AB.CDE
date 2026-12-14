import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const roots = process.argv.slice(2).map(p => resolve(p));
if (roots.length !== 3) throw Error("Supply Codex, Antigravity and DSH package directories");
const version = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).version;
const home = mkdtempSync(join(tmpdir(), "abcde-stdio-"));
const session = "fixture-release-check";
const dir = join(home, "codex", "sessions", "2026", "10", "11");
mkdirSync(dir, { recursive: true });
writeFileSync(join(dir, "rollout-fixture-" + session + ".jsonl"),
  JSON.stringify({ type: "session_meta", payload: { id: session, source: "cli" } }) + "\n");
const clients = [];
try {
  for (const [index, agent] of ["codex", "antigravity", "dsh"].entries()) {
    const name = agent + "-release-check";
    const args = agent === "dsh" ? ["server.mjs", "--home", home, "--name", name, "--session-id", name] :
      ["dist/server.mjs", "--agent=" + agent];
    const transport = new StdioClientTransport({ cwd: home, command: process.execPath, args: [join(roots[index], args[0]), ...args.slice(1)], stderr: "pipe",
      env: { AGENT_BRIDGE_HOME: home, AGENT_BRIDGE_DAEMON: "0", AGENT_BRIDGE_DASHBOARD: "false",
        AGENT_BRIDGE_NAME: name, CODEX_HOME: join(home, "codex") } });
    const client = new Client({ name: "release-smoke", version });
    clients.push(client);
    await client.connect(transport);
    const tools = (await client.listTools()).tools.map(t => t.name);
    const tool = agent === "dsh" ? "bridge_ping" : "peers";
    if (client.getServerVersion()?.version !== version || !tools.includes(tool)) throw Error(agent + " version or tool mismatch");
    const reply = await client.callTool({ name: tool, arguments: {}, ...(agent === "codex" ? { _meta: { threadId: session } } : {}) });
    if (reply.isError) throw Error(agent + " failed " + tool + " in isolated home " + JSON.stringify(reply.content).slice(0,240));
    console.log(agent, version, tools.length, tool, "passed");
  }
} finally {
  for (const client of clients.reverse()) await client.close();
}
