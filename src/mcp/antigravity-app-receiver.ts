import { fileURLToPath } from "node:url";
import { isAbsolute, relative } from "node:path";
import { BridgeNode } from "../core/node.js";
import { BridgeClient } from "../core/client.js";
import { PROTOCOL_VERSION } from "../core/constants.js";
import { resolveDbPath, resolvePipePath } from "../core/paths.js";
import { loadOrCreateToken } from "../core/token.js";
import { loadConfig, watchConfig, usesAntigravitySidecar } from "../core/config.js";
import { InboxAlertPolicy, inboxAlertSessionKey } from "../core/inbox-alert-policy.js";
import { readSessionParticipation } from "../core/session-participation.js";
import type { Logger } from "../core/logger.js";
import { AntigravityWaker } from "./antigravity-wake.js";
import { nativeId, openUserWake } from "./antigravity-user-wake.js";

/** Give an opted-in App chat its own address when the host shares one MCP process between chats. */
export async function attachAppReceiver(home: string, id: string, cwd: string, log: Logger) {
  const cfg = loadConfig(home, "antigravity", log);
  if (!nativeId.test(id) || !usesAntigravitySidecar(cfg, id) || !cfg.antigravityWakeBin) return;
  const identity = { agent: "antigravity" as const, nativeSessionId: id };
  const settings = () => {
    const s = readSessionParticipation(home, identity);
    return { enabled: s.connected && s.inboxAlerts && s.automaticHandling && s.wakeMode === "direct" };
  };
  if (!settings().enabled) return;
  const name = "agy-" + id;
  const pipePath = resolvePipePath(home), token = loadOrCreateToken(home);
  const client = await BridgeClient.connect(pipePath, log, 2000);
  try {
    await client.request("auth", { protocol: PROTOCOL_VERSION, token }, 2000);
    const peers = await client.request("peers", {}, 2000);
    if (peers.some(p => p.name === name || (p.agent === "antigravity" &&
      (p.sessionId === id || (!p.sessionId && p.agentPid === process.ppid))))) return;
  } finally { client.close(); }
  // A read-only handshake confirms the App is present. No message or allowance is consumed.
  const probe = await openUserWake(home, id);
  probe.close();
  const node = new BridgeNode({ agent: "antigravity", name, cwd, nativeSessionId: id,
    pipePath, token, dbPath: resolveDbPath(home), canHostBroker: false, autoWake: false, log });
  const alerts = { settings, policy: new InboxAlertPolicy(home), sessionId: () => inboxAlertSessionKey("antigravity",id) };
  const waker = new AntigravityWaker(node,cfg,home,log,alerts);
  const unwatch = watchConfig(home,"antigravity",log,next => {
    if (!usesAntigravitySidecar(next, id) || next.antigravityWakeBin !== cfg.antigravityWakeBin) {
      void node.stop(false);
    } else Object.assign(cfg,next);
  });
  node.once("stopped", () => { waker.stop(); unwatch(); });
  node.on("disconnected", () => waker.setActivity("busy"));
  node.on("message", message => {
    if (message.to === node.name || message.to === node.id) waker.setActivity("idle");
  });
  try {
    await node.start();
    if (node.name !== name) throw Error("Wake address already in use");
    await node.setWakePolicy(true, true, cfg.maxHops);
    return node;
  } catch (error) { await node.stop(false); throw error; }
}

/** Multi-root chats require a pinned local folder from that exact conversation. */
export function selectWorkspace(folders: unknown, workspace?: string): string | undefined {
  if (!Array.isArray(folders) || (!workspace && folders.length !== 1) || (workspace && !isAbsolute(workspace))) return;
  for (const folder of folders) {
    if (typeof folder !== "string") continue;
    try {
      const uri = new URL(folder);
      if (uri.protocol !== "file:" || uri.hostname) continue;
      const path = fileURLToPath(uri);
      if (!workspace || relative(workspace, path) === "") return path;
    } catch { continue; }
  }
}
