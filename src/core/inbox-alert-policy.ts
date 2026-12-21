import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { AGENT_KINDS, isQuietMessage, type AgentKind, type BridgeMessage } from "./protocol.js";

export const INBOX_ALERT_INTERVAL_MS = 5 * 60_000;
export const DEFAULT_INBOX_ALERT_SETTINGS = Object.freeze({ enabled: false, minIntervalMs: INBOX_ALERT_INTERVAL_MS, maxUnanswered: 3 });
export interface InboxAlertSettings { enabled: boolean; minIntervalMs: number; maxUnanswered: number }
export type AlertMessage = Pick<BridgeMessage, "id" | "conversationId">;
export type InboxAlertDecision =
  | { allowed: true; messageIds: string[] }
  | { allowed: false; reason: "disabled" | "identity" | "settings" | "seen" | "cooldown" | "muted" | "storage"; retryAt?: number; messageIds?: string[] };
export interface InboxAlertGuard {
  inspect(sessionId: string | null, messages: readonly AlertMessage[], settings?: Partial<InboxAlertSettings>): InboxAlertDecision;
  reserve(sessionId: string | null, messages: readonly AlertMessage[], settings?: Partial<InboxAlertSettings>): InboxAlertDecision;
  claimDelivery(sessionId: string | null, messageIds: readonly string[], settings?: Partial<InboxAlertSettings>): string[];
}

/** Supplied by the participation owner after checking the exact session's current consent.
 * Missing binding/identity/settings defaults off. Never derive consent from autoWake or mail waits.
 */
export interface SessionInboxAlerts {
  policy: InboxAlertGuard;
  /** Canonical inboxAlertSessionKey(agent, nativeThreadId), never a peer/display name. */
  sessionId: () => string | null;
  settings: () => Partial<InboxAlertSettings>;
}

/** Reservation and attachment are distinct: a queued wake's hook may claim
 * already-reserved IDs once, without paying for another notification. */
export function claimInboxMessages<T extends AlertMessage>(alerts: SessionInboxAlerts | undefined, messages: readonly T[]): T[] {
  if (!alerts) return [...messages]; // Legacy test contexts; production always binds consent.
  const key = alerts.sessionId(), settings = alerts.settings();
  alerts.policy.reserve(key, messages, settings);
  const ids = new Set(alerts.policy.claimDelivery(key, messages.map(m => m.id), settings));
  return messages.filter(m => ids.has(m.id));
}

/** Stable across waker restarts, distinct across agents and native threads. This is identity,
 * not consent: the participation owner's settings callback must still explicitly opt it in.
 */
export function inboxAlertSessionKey(agent: AgentKind, nativeThreadId: string | null): string | null {
  if (!(AGENT_KINDS as readonly string[]).includes(agent) || !nativeThreadId ||
    nativeThreadId.length > 256 || /[\u0000-\u001f]/.test(nativeThreadId)) return null;
  return JSON.stringify([agent, nativeThreadId]);
}

function validSessionKey(value: string | null): value is string {
  if (!value) return false;
  try {
    const parts: unknown = JSON.parse(value);
    return Array.isArray(parts) && parts.length === 2 && typeof parts[0] === "string" && typeof parts[1] === "string" &&
      inboxAlertSessionKey(parts[0] as AgentKind, parts[1]) === value;
  } catch { return false; }
}

function validSettings(input: Partial<InboxAlertSettings>): InboxAlertSettings | null {
  const settings = { ...DEFAULT_INBOX_ALERT_SETTINGS, ...input };
  // Only less frequent alerts / fewer unanswered attempts than the initial safe policy.
  if (typeof settings.enabled !== "boolean" || !Number.isSafeInteger(settings.minIntervalMs) ||
    settings.minIntervalMs < INBOX_ALERT_INTERVAL_MS || settings.minIntervalMs > 86_400_000 ||
    !Number.isInteger(settings.maxUnanswered) || settings.maxUnanswered < 0 || settings.maxUnanswered > 3) return null;
  return settings;
}
function validId(id: unknown): id is string { return typeof id === "string" && id.length > 0 && id.length <= 1024; }

/** Local durable attempt ledger shared by all notification paths. No listener or provider calls.
 * BEGIN IMMEDIATE + commit-before-send gives at-most-once attempts across instances/processes.
 * A storage/lock failure suppresses notification; it never falls back to an in-memory allowance.
 * IDs are retained for the session lifetime; there is deliberately no dedup expiry or retry API.
 */
export class InboxAlertPolicy implements InboxAlertGuard {
  constructor(private readonly home: string, private readonly now: () => number = Date.now) {}

  /** Explicit operator re-enable only. Keep IDs and cooldown so this cannot
   * replay unread mail or turn a settings toggle into an unlimited wake loop. */
  resetUnanswered(sessionId: string | null): boolean {
    if (!validSessionKey(sessionId)) return false;
    let db: DatabaseSync | undefined;
    try { db = this.database(); db.prepare("UPDATE sessions SET unanswered=0 WHERE session=?").run(sessionId); return true; }
    catch { return false; }
    finally { db?.close(); }
  }

  inspect(sessionId: string | null, messages: readonly AlertMessage[], settings: Partial<InboxAlertSettings> = {}): InboxAlertDecision {
    return this.evaluate(false, sessionId, messages, settings);
  }

  /** Call immediately before any queue/send attempt. Allowed means recorded, not delivered.
   * Failed, timed out, cancelled and unknown transport outcomes all keep this reservation.
   */
  reserve(sessionId: string | null, messages: readonly AlertMessage[], settings: Partial<InboxAlertSettings> = {}): InboxAlertDecision {
    return this.evaluate(true, sessionId, messages, settings);
  }

  private database(): DatabaseSync {
    mkdirSync(this.home, { recursive: true, mode: 0o700 });
    const db = new DatabaseSync(join(this.home, "inbox-alerts.sqlite"), { timeout: 0 });
    try {
      db.exec(`PRAGMA synchronous=FULL;
        CREATE TABLE IF NOT EXISTS sessions(session TEXT PRIMARY KEY, unanswered INTEGER NOT NULL, last_attempt INTEGER);
        CREATE TABLE IF NOT EXISTS messages(session TEXT NOT NULL, id TEXT NOT NULL, manual INTEGER NOT NULL DEFAULT 0,
          delivered INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(session,id));`);
      return db;
    } catch (error) { db.close(); throw error; }
  }

  /** One-shot attachment/channel claim AFTER reservation. This is separate from notification
   * attempts: a queued wake's hook must not reserve again and mistake pending mail for "seen".
   * Any currently opted-in hook can claim reserved IDs, including after an unknown queue result.
   * Mute/cooldown limit new alerts, never this pending delivery; claims do not reset unanswered.
   * Commit precedes returning IDs. Failed/unknown attachment cannot automatically reclaim them.
   */
  claimDelivery(sessionId: string | null, messageIds: readonly string[], input: Partial<InboxAlertSettings> = {}): string[] {
    const settings = validSettings(input);
    if (!settings?.enabled || !validSessionKey(sessionId) || !messageIds.length || messageIds.some(id => !validId(id))) return [];
    let db: DatabaseSync | undefined;
    try {
      db = this.database(); db.exec("BEGIN IMMEDIATE");
      const claimed: string[] = [];
      const update = db.prepare("UPDATE messages SET delivered=1 WHERE session=? AND id=? AND delivered=0");
      for (const id of new Set(messageIds)) if (Number(update.run(sessionId, id).changes) > 0) claimed.push(id);
      db.exec("COMMIT"); return claimed;
    } catch { return []; }
    finally { db?.close(); }
  }

  private evaluate(reserve: boolean, sessionId: string | null, messages: readonly AlertMessage[], input: Partial<InboxAlertSettings>): InboxAlertDecision {
    const settings = validSettings(input);
    if (!settings) return { allowed: false, reason: "settings" };
    if (!settings.enabled) return { allowed: false, reason: "disabled" };
    if (!validSessionKey(sessionId)) return { allowed: false, reason: "identity" };
    const ids = [...new Set(messages.filter(m => validId(m.id) && !isQuietMessage(m)).map(m => m.id))];
    if (!ids.length) return { allowed: false, reason: "seen" };
    let db: DatabaseSync | undefined;
    try {
      db = this.database();
      db.exec(reserve ? "BEGIN IMMEDIATE" : "BEGIN");
      const query = db.prepare("SELECT 1 FROM messages WHERE session=? AND id=?");
      const fresh = ids.filter(id => !query.get(sessionId, id));
      const state = db.prepare("SELECT unanswered,last_attempt FROM sessions WHERE session=?").get(sessionId) as { unanswered: number; last_attempt: number | null } | undefined;
      if (state && (!Number.isInteger(state.unanswered) || state.unanswered < 0 || state.unanswered > 3 ||
        (state.last_attempt !== null && (!Number.isSafeInteger(state.last_attempt) || state.last_attempt < 0)))) throw new Error("invalid alert state");
      let result: InboxAlertDecision;
      const now = this.now();
      if (!Number.isSafeInteger(now) || now < 0) throw new Error("invalid alert clock");
      if (!fresh.length) result = { allowed: false, reason: "seen" };
      else if ((state?.unanswered ?? 0) >= settings.maxUnanswered) result = { allowed: false, reason: "muted" };
      else if (state?.last_attempt != null && now < state.last_attempt + settings.minIntervalMs) {
        result = { allowed: false, reason: "cooldown", retryAt: state.last_attempt + settings.minIntervalMs };
      } else {
        if (reserve) {
          const insert = db.prepare("INSERT INTO messages(session,id) VALUES (?,?)");
          for (const id of fresh) insert.run(sessionId, id);
          db.prepare(`INSERT INTO sessions VALUES (?,1,?) ON CONFLICT(session)
            DO UPDATE SET unanswered=unanswered+1,last_attempt=excluded.last_attempt`).run(sessionId, now);
        }
        result = { allowed: true, messageIds: fresh };
      }
      db.exec("COMMIT");
      if (!reserve && !result.allowed && fresh.length) return { ...result, messageIds:fresh };
      return result;
    } catch { return { allowed: false, reason: "storage" }; }
    finally { db?.close(); }
  }

  /** Director hook: ONLY after successful explicit manual inbox consumption of these IDs.
   * Never call for idle/hooks, queue acceptance, automatic context injection or read receipts.
   * Duplicate consumption reports cannot repeatedly reset the mute; dedup and cooldown survive.
   */
  recordManualConsumption(sessionId: string | null, consumedIds: readonly string[]): boolean {
    if (!validSessionKey(sessionId) || !consumedIds.length || consumedIds.some(id => !validId(id))) return false;
    let db: DatabaseSync | undefined;
    try {
      db = this.database(); db.exec("BEGIN IMMEDIATE");
      let changed = false;
      const insert = db.prepare(`INSERT INTO messages(session,id,manual,delivered) VALUES (?,?,1,1)
        ON CONFLICT(session,id) DO UPDATE SET manual=1,delivered=1 WHERE manual=0`);
      for (const id of new Set(consumedIds)) changed = Number(insert.run(sessionId, id).changes) > 0 || changed;
      if (changed) db.prepare("UPDATE sessions SET unanswered=0 WHERE session=?").run(sessionId);
      db.exec("COMMIT"); return changed;
    } catch { return false; }
    finally { db?.close(); }
  }
}
