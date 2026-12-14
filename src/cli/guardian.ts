import { readFile, mkdir, rename, rm, open, lstat, unlink } from "node:fs/promises";
import { dirname } from "node:path";
import { randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import { BridgeClient } from "../core/client.js";
import { resolvePipePath } from "../core/paths.js";
import { PROTOCOL_VERSION } from "../core/constants.js";
import { nullLogger } from "../core/logger.js";
import { readProcessIdentity } from "../core/process-identity.js";
import { readSessionParticipation, type NativeSessionIdentity } from "../core/session-participation.js";
import { guardianConfigSchema, guardianHealth, startGuardian, type GuardianIO } from "../extensions/guardian.js";

async function boundedJson(path: string) {
  const file = await open(path, "r");
  try {
    if (!(await file.stat()).isFile()) throw new Error("Guardian needs a regular file");
    const data = Buffer.alloc(262145);
    let count = 0;
    while (count < data.length) { const { bytesRead } = await file.read(data, count, data.length - count, null); if (!bytesRead) break; count += bytesRead; }
    if (count > 262144) throw new Error("Guardian file too large");
    return JSON.parse(data.subarray(0, count).toString("utf8"));
  } finally { await file.close(); }
}
/** No stale-lock recovery. A leftover lock is an operator review boundary. */
export async function withGuardianStateLock<T>(statePath: string, work: () => Promise<T>): Promise<T> {
  await mkdir(dirname(statePath), { recursive: true, mode: 0o700 });
  const lockPath = `${statePath}.lock`, token = randomUUID();
  const file = await open(lockPath, "wx", 0o600);
  const owned = await file.stat();
  try { await file.writeFile(token); return await work(); }
  finally {
    await file.close();
    try {
      const current = await lstat(lockPath);
      if (current.isFile() && current.size === token.length && current.dev === owned.dev && current.ino === owned.ino && await readFile(lockPath, "utf8") === token) await unlink(lockPath);
    } catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
  }
}
/** Externally callable even when watcher/target are dead; never opens a broker or HTTP connection. */
export async function guardianHealthCommand(statePath: string, maxAgeMs = 15000, now = Date.now()) {
  try { return guardianHealth(await boundedJson(statePath), now, maxAgeMs); }
  catch { return { status: "unknown" as const }; }
}
export function guardianIO(home: string, native: NativeSessionIdentity): GuardianIO {
  return {
    now: Date.now,
    async identity(pid) {
      const identity = await readProcessIdentity(pid);
      if (identity) return identity;
      try { process.kill(pid, 0); return undefined; }
      catch (error) { return (error as NodeJS.ErrnoException).code === "ESRCH" ? null : undefined; }
    },
    async heartbeat(path) {
      try { const value = await boundedJson(path); return typeof value.heartbeatAt === "number" ? value.heartbeatAt : null; }
      catch { return null; }
    },
    async disconnected() { return !readSessionParticipation(home, native).connected; },
    async load(path) { try { return await boundedJson(path); } catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return null; throw error; } },
    async save(path, state) {
      await mkdir(dirname(path), { recursive: true, mode: 0o700 });
      const tmp = `${path}.${randomUUID()}.tmp`;
      const file = await open(tmp, "wx", 0o600);
      try {
        try { await file.writeFile(JSON.stringify(state)); await file.sync(); } finally { await file.close(); }
        await rename(tmp, path);
      } catch (error) {
        await rm(tmp, { force: true });
        throw error;
      }
    },
    async post(endpoint, body, timeoutMs) {
      const response = await fetch(endpoint, { method: "POST", redirect: "error", signal: AbortSignal.timeout(timeoutMs),
        headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      if (!response.ok || !response.body) { await response.body?.cancel(); throw new Error("Guardian endpoint failed"); }
      const reader = response.body.getReader(); let bytes = 0; const chunks: Buffer[] = [];
      try {
        for (;;) { const { done, value } = await reader.read(); if (done) break;
          bytes += value.byteLength; if (bytes > 65536) throw new Error("Guardian response too large"); chunks.push(Buffer.from(value)); }
        return Buffer.concat(chunks).toString("utf8");
      } finally { await reader.cancel(); }
    },
    async sleep(ms, signal) { try { await sleep(ms, undefined, { signal }); } catch (e) { if (!signal.aborted) throw e; } },
  };
}
/** Parent CLI wiring calls this foreground entry point. No spawn, listener, service or installation.
 * Authenticated broker access is admission-only; the independent loop uses OS/files and opt-in endpoints. */
export async function guardianRunCommand(home: string, configPath: string, signal: AbortSignal) {
  const config = guardianConfigSchema.parse(await boundedJson(configPath));
  if (!config.enabled) throw new Error("Guardian disabled");
  return withGuardianStateLock(config.statePath, async () => {
    let client: BridgeClient | undefined;
    let watcher: Awaited<ReturnType<typeof startGuardian>>;
    try {
      client = await BridgeClient.connect(resolvePipePath(home), nullLogger, 1000);
      const token = (await readFile(`${home}/token`, "utf8")).trim();
      await client.request("auth", { protocol: PROTOCOL_VERSION, token }, 1000);
      const peers = await client.request("dashboardPeers", {}, 1000);
      const peer = peers.find(p => p.id === config.sessionId && !p.host && !p.jobAgent && p.agent !== "other");
      if (!peer?.sessionId) throw new Error("Authenticated native owner unavailable");
      const native = { agent: peer.agent, nativeSessionId: peer.sessionId } as NativeSessionIdentity;
      watcher = await startGuardian(home, config, id => id === peer.id ? JSON.stringify([peer.id, peer.startedAt, peer.sessionId]) : null, guardianIO(home, native));
    } finally { client?.close(); }
    await watcher.run(signal);
    return watcher.state;
  });
}
