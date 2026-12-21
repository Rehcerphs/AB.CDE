import { z } from "zod";
import { access, stat } from "node:fs/promises";
import { constants } from "node:fs";
import { antigravityWakeCommand } from "../core/antigravity-command.js";
import { basename, isAbsolute } from "node:path";
import { loadConfig, saveConfigValue, usesAntigravitySidecar } from "../core/config.js";
import { nullLogger } from "../core/logger.js";
import { AGENT_KINDS, type PeerInfo, type RequestMap } from "../core/protocol.js";
import { DEFAULT_SESSION_PARTICIPATION, listSessionParticipationRecords, readSessionParticipation, reconnectNativeSession } from "../core/session-participation.js";

// Inspect local files only. Never run the command or probe a network share.
async function checkTransport(bin: string | null) {
  if (!bin) return "unset";
  const local = (path: string) => isAbsolute(path) && !/^[\\/]{2}|[\x00-\x1f\x7f]/.test(path)
    && (process.platform !== "win32" || /^[a-z]:[\\/]/i.test(path));
  if (!local(bin)) return "invalid";
  try {
    const file = await stat(bin);
    if (file.isDirectory()) return "folder";
    if (!file.isFile() || !/^agentapi(?:\.(?:exe|bat|cmd))?$/i.test(basename(bin))) return "invalid";
    if (process.platform === "win32" && !/\.(exe|bat|cmd)$/i.test(bin)) return "invalid";
    if (/\.(bat|cmd)$/i.test(bin) && file.size > 16384) return "invalid";
    const command = antigravityWakeCommand(bin, []);
    if (!local(command.bin) || !(await stat(command.bin)).isFile()) return "invalid";
    await access(command.bin, constants.X_OK);
    return "found";
  } catch { return "unavailable"; }
}

const options = z.object({ acceptingJobs: z.boolean().optional(), automaticHandling: z.boolean().optional(), inboxAlerts: z.boolean().optional(), wakeMode: z.enum(["notice", "direct"]).optional() }).strict();
const input = z.discriminatedUnion("action", [
  z.object({ action: z.literal("configure-antigravity-waker"), bin: z.string().max(4096).refine(value => !value || isAbsolute(value)).nullable() }).strict(),
  z.object({ action: z.literal("disconnect"), nativeSessionId: z.string().min(1).max(256), peerId: z.string().min(1) }).strict(),
  z.object({ action: z.literal("options"), nativeSessionId: z.string().min(1).max(256), peerId: z.string().min(1), options }).strict(),
  z.object({ action: z.literal("reconnect"), agent: z.enum(AGENT_KINDS), nativeSessionId: z.string().min(1).max(256) }).strict(),
]);

/** Caller owns cookie/Origin/body/loopback authentication. No listener or polling. */
export async function handleSessionParticipation(home: string, method: string, body: unknown, peers: PeerInfo[],
  control: (args: RequestMap["sessionParticipation"][0]) => Promise<RequestMap["sessionParticipation"][1]>, rosterConfirmed = true) {
  try {
    const local = peers.filter(p => p.sessionId && !p.host && !p.jobAgent && !p.subagent && p.agent !== "other");
    if (method === "GET") {
      const config = loadConfig(home, "antigravity", nullLogger);
      const bin = config.antigravityWakeBin;
      const fileStatus = await checkTransport(bin);
      const sessions = local.map(p => ({ ...readSessionParticipation(home, { agent: p.agent, nativeSessionId: p.sessionId! }),
        peerId: p.id, name: p.name, agent: p.agent, nativeSessionId: p.sessionId!,
        version: p.version, wakeAvailable: p.wakeAvailable, wakeOnDirect: p.wakeOnDirect, autoWake: p.autoWake,
        ...(p.agent === "antigravity" ? { appOptIn: usesAntigravitySidecar(config, p.sessionId),
          appReceiver: p.name === "agy-" + p.sessionId, fileStatus } : {}) }));
      const remembered = !rosterConfirmed ? [] : listSessionParticipationRecords(home).filter(r => !local.some(p => p.agent === r.agent && p.sessionId === r.nativeSessionId));
      return { status: 200, body: { rosterConfirmed, sessions: [...sessions, ...remembered.map(r => ({ ...r, connected: false,
        peerId: null, name: `${r.agent} · ${r.nativeSessionId}` }))], defaults: DEFAULT_SESSION_PARTICIPATION,
        antigravityWake: { bin, fileStatus, transport: "App agentapi send-message", liveVerified: false } } };
    }
    if (method !== "POST") return { status: 405, body: { error: "method_not_allowed" } };
    const action = input.parse(body);
    if (action.action === "configure-antigravity-waker") {
      const fileStatus = await checkTransport(action.bin);
      if (fileStatus !== "found" && fileStatus !== "unset") return { status: 400, body: { error: "invalid_transport", fileStatus } };
      saveConfigValue(home, "antigravityWakeBin", action.bin || null);
      return { status: 200, body: { saved: true, liveVerified: false } };
    }
    if (!rosterConfirmed) return { status: 503, body: { error: "roster_unavailable" } };
    if (action.action === "reconnect") {
      const known = listSessionParticipationRecords(home).some(r => r.agent === action.agent && r.nativeSessionId === action.nativeSessionId);
      if (!known) return { status: 403, body: { error: "unknown_native_session" } };
      reconnectNativeSession(home, { agent: action.agent, nativeSessionId: action.nativeSessionId });
      return { status: 200, body: { connected: true, requiresHostAction: true } };
    }
    if (local.filter(p => p.id === action.peerId && p.sessionId === action.nativeSessionId).length !== 1) return { status: 403, body: { error: "unknown_session" } };
    return { status: 200, body: await control(action) };
  } catch (error) {
    return { status: error instanceof z.ZodError ? 400 : 409, body: { error: error instanceof z.ZodError ? "invalid_input" : "participation_change_unconfirmed" } };
  }
}
