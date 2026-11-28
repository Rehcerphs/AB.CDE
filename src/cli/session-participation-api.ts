import { z } from "zod";
import { isAbsolute } from "node:path";
import { loadConfig, saveConfigValue } from "../core/config.js";
import { nullLogger } from "../core/logger.js";
import { AGENT_KINDS, type PeerInfo, type RequestMap } from "../core/protocol.js";
import { DEFAULT_SESSION_PARTICIPATION, listSessionParticipationRecords, readSessionParticipation, reconnectNativeSession } from "../core/session-participation.js";

const options = z.object({ acceptingJobs: z.boolean().optional(), automaticHandling: z.boolean().optional(), inboxAlerts: z.boolean().optional(), wakeMode: z.enum(["notice", "direct"]).optional() }).strict();
const input = z.discriminatedUnion("action", [
  z.object({ action: z.literal("configure-antigravity-waker"), bin: z.string().max(4096).refine(value => !value || isAbsolute(value)).nullable() }).strict(),
  z.object({ action: z.literal("disconnect"), peerId: z.string().min(1) }).strict(),
  z.object({ action: z.literal("options"), peerId: z.string().min(1), options }).strict(),
  z.object({ action: z.literal("reconnect"), agent: z.enum(AGENT_KINDS), nativeSessionId: z.string().min(1).max(256) }).strict(),
]);

/** Caller owns cookie/Origin/body/loopback authentication. No listener or polling. */
export async function handleSessionParticipation(home: string, method: string, body: unknown, peers: PeerInfo[],
  control: (args: RequestMap["sessionParticipation"][0]) => Promise<RequestMap["sessionParticipation"][1]>) {
  try {
    const local = peers.filter(p => p.sessionId && !p.host && !p.jobAgent && !p.subagent && p.agent !== "other");
    if (method === "GET") {
      const sessions = local.map(p => ({ ...readSessionParticipation(home, { agent: p.agent, nativeSessionId: p.sessionId! }),
        peerId: p.id, name: p.name, agent: p.agent, nativeSessionId: p.sessionId! }));
      const remembered = listSessionParticipationRecords(home).filter(r => !local.some(p => p.agent === r.agent && p.sessionId === r.nativeSessionId));
      return { status: 200, body: { sessions: [...sessions, ...remembered.map(r => ({ ...r, connected: false,
        peerId: null, name: `${r.agent} · ${r.nativeSessionId}` }))], defaults: DEFAULT_SESSION_PARTICIPATION,
        antigravityWake: { bin: loadConfig(home, "other", nullLogger).antigravityWakeBin, transport: "App agentapi send-message", liveVerified: false } } };
    }
    if (method !== "POST") return { status: 405, body: { error: "method_not_allowed" } };
    const action = input.parse(body);
    if (action.action === "configure-antigravity-waker") {
      saveConfigValue(home, "antigravityWakeBin", action.bin || null);
      return { status: 200, body: { saved: true, liveVerified: false } };
    }
    if (action.action === "reconnect") {
      const known = listSessionParticipationRecords(home).some(r => r.agent === action.agent && r.nativeSessionId === action.nativeSessionId);
      if (!known) return { status: 403, body: { error: "unknown_native_session" } };
      reconnectNativeSession(home, { agent: action.agent, nativeSessionId: action.nativeSessionId });
      return { status: 200, body: { connected: true, requiresHostAction: true } };
    }
    if (local.filter(p => p.id === action.peerId).length !== 1) return { status: 403, body: { error: "unknown_session" } };
    return { status: 200, body: await control(action) };
  } catch (error) {
    return { status: error instanceof z.ZodError ? 400 : 409, body: { error: error instanceof z.ZodError ? "invalid_input" : "participation_change_unconfirmed" } };
  }
}
