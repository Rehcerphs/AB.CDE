import { createHash } from "node:crypto";
import { readFileSync, readdirSync, mkdirSync, openSync, closeSync, unlinkSync } from "node:fs";
import { join, dirname } from "node:path";
import { z } from "zod";
import { AGENT_KINDS, type AgentKind } from "./protocol.js";
import { archiveFile, writeJsonStore, JSON_STORE_VERSION } from "./json-store.js";

/** This is a provider-native session/thread id, NOT PeerInfo.id, name or jobOwner. */
const identitySchema = z.object({ agent: z.enum(AGENT_KINDS), nativeSessionId: z.string().min(1).max(256)
  .refine(id => id.trim() === id && !/[\x00-\x1f\x7f]/.test(id)) }).strict();
export interface NativeSessionIdentity { agent: AgentKind; nativeSessionId: string }
const optionsSchema = z.object({ acceptingJobs: z.boolean(), automaticHandling: z.boolean(), inboxAlerts: z.boolean(), wakeMode: z.enum(["notice", "direct"]).optional() }).strict();
export type ParticipationOptions = z.infer<typeof optionsSchema>;
export interface SessionParticipation extends ParticipationOptions { connected: boolean }
// Basic Bridge connectivity is unchanged. These new capabilities never inherit wake/config preferences.
export const DEFAULT_SESSION_PARTICIPATION: Readonly<SessionParticipation> = Object.freeze({
  connected: true, acceptingJobs: false, automaticHandling: false, inboxAlerts: false,
});
const denied: SessionParticipation = { connected: false, acceptingJobs: false, automaticHandling: false, inboxAlerts: false };
const recordSchema = identitySchema.extend({ connected: z.boolean(), ...optionsSchema.shape, updatedAt: z.number().finite(), version: z.literal(JSON_STORE_VERSION) }).strict();
function pathFor(home: string, identity: NativeSessionIdentity) {
  const parsed = identitySchema.parse(identity);
  const digest = createHash("sha256").update(JSON.stringify([parsed.agent, parsed.nativeSessionId])).digest("hex");
  return join(home, "session-participation", `${digest}.json`);
}
export function readSessionParticipation(home: string, identity: NativeSessionIdentity): SessionParticipation {
  const path = pathFor(home, identity);
  try {
    const value = recordSchema.parse(JSON.parse(readFileSync(path, "utf8")));
    if (value.agent !== identity.agent || value.nativeSessionId !== identity.nativeSessionId) return { ...denied };
    const { connected, acceptingJobs, automaticHandling, inboxAlerts, wakeMode } = value;
    return { connected, acceptingJobs, automaticHandling, inboxAlerts, ...(wakeMode ? { wakeMode } : {}) };
  } catch (error) {
    // Only absence is the legacy connectivity default. Corrupt/unreadable consent fails closed.
    return (error as NodeJS.ErrnoException).code === "ENOENT" ? { ...DEFAULT_SESSION_PARTICIPATION } : { ...denied };
  }
}
function save(home: string, identity: NativeSessionIdentity, value: SessionParticipation) {
  const path = pathFor(home, identity);
  // Separate consent records use the existing atomic/fsynced store writer. Never recover an older opt-in backup.
  writeJsonStore(path, { ...identity, ...value, updatedAt: Date.now() }, null);
  return readSessionParticipation(home, identity);
}
function locked<T>(home: string, identity: NativeSessionIdentity, work: () => T): T {
  const path = `${pathFor(home, identity)}.lock`;
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  // No polling or stale-lock guessing. A concurrent/crashed writer requires reconciliation, never enrollment.
  const fd = openSync(path, "wx", 0o600);
  try { return work(); } finally { closeSync(fd); unlinkSync(path); }
}
/** Changes only independent options. It cannot reconnect a disconnected native session. */
export function saveSessionParticipation(home: string, identity: NativeSessionIdentity, patch: Partial<ParticipationOptions>) {
  const choices = optionsSchema.partial().parse(patch);
  return locked(home, identity, () => save(home, identity, { ...readSessionParticipation(home, identity), ...choices }));
}
export function disconnectNativeSession(home: string, identity: NativeSessionIdentity) {
  return locked(home, identity, () => save(home, identity, { ...denied }));
}
/** Explicit user action only. New connection starts with optional capabilities off unless explicitly selected. */
export function reconnectNativeSession(home: string, identity: NativeSessionIdentity, choices: Partial<ParticipationOptions> = {}) {
  const parsed = optionsSchema.partial().parse(choices);
  return locked(home, identity, () => save(home, identity, { ...DEFAULT_SESSION_PARTICIPATION, ...parsed }));
}
/** Wakers/channels/inbox must supply an attested native identity; unknown identity never authorizes delivery. */
export function sessionParticipationAllows(home: string, identity: NativeSessionIdentity | null | undefined,
  capability: keyof SessionParticipation = "connected"): boolean {
  if (!identity) return false;
  try { const state = readSessionParticipation(home, identity); return state.connected && state[capability] === true; }
  catch { return false; }
}
/** Wait records do not carry agent kind. Require both native identity and exact registration owner name.
 * Never cancel legacy name-only waits or another registration's waits by guessing ownership. */
export function cancelNativeSessionWaits(home: string, identity: NativeSessionIdentity, registrationName: string): number {
  identitySchema.parse(identity);
  const dir = join(home, "message-waits");
  let files: string[];
  try { files = readdirSync(dir); } catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return 0; throw error; }
  let cancelled = 0;
  for (const file of files.filter(f => /^[0-9a-f-]{36}\.json$/i.test(f))) {
    const path = join(dir, file);
    let record: any;
    try { record = JSON.parse(readFileSync(path, "utf8")); } catch { continue; }
    if (record?.sessionId === identity.nativeSessionId && record?.owner === registrationName) {
      if (archiveFile(path)) cancelled++;
    }
  }
  return cancelled;
}

/** Bounded dashboard inventory of explicit records, never inferred native IDs. */
export function listSessionParticipationRecords(home: string): (NativeSessionIdentity & SessionParticipation)[] {
  const dir = join(home, "session-participation");
  let names: string[];
  try { names = readdirSync(dir); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return []; throw error; }
  const files = names.filter(name => /^[0-9a-f]{64}\.json$/.test(name));
  if (files.length > 5000) throw new Error("Participation inventory limit reached");
  return files.flatMap(name => {
    try {
      const raw = readFileSync(join(dir, name), "utf8");
      if (raw.length > 4096) return [];
      const value = recordSchema.parse(JSON.parse(raw));
      const identity = { agent: value.agent, nativeSessionId: value.nativeSessionId };
      if (pathFor(home, identity) !== join(dir, name)) return [];
      return [{ ...identity, ...readSessionParticipation(home, identity) }];
    } catch { return []; }
  });
}
