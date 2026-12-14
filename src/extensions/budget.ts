import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { budgetSchema, checkBudget } from "./evidence.js";
import { readExtensionSettings, resolveExtensionRegistration } from "./config.js";
import { readSessionExtensions, type SessionResolver } from "./sessions.js";
import type { z } from "zod";

function database(home: string) {
  const dir = join(home, "extensions"); mkdirSync(dir, { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(join(dir, "budgets.sqlite"), { timeout: 0 });
  try {
    db.exec(`PRAGMA synchronous=FULL; CREATE TABLE IF NOT EXISTS budgets
      (session TEXT PRIMARY KEY, incarnation TEXT NOT NULL, observation TEXT NOT NULL, reserved INTEGER NOT NULL DEFAULT 0);`);
    return db;
  } catch (error) { db.close(); throw error; }
}

/** Explicit operator-supplied policy observation, never an account balance read. */
export function saveBudgetObservation(home: string, input: z.infer<typeof budgetSchema>, sessionId: string, resolver?: SessionResolver) {
  const incarnation = resolver?.(sessionId);
  if (!incarnation) throw new Error("Unknown session");
  const parsed = budgetSchema.parse(input), db = database(home);
  try {
    db.prepare(`INSERT INTO budgets VALUES (?,?,?,0) ON CONFLICT(session)
      DO UPDATE SET incarnation=excluded.incarnation,observation=excluded.observation,reserved=0`)
      .run(sessionId, incarnation, JSON.stringify(parsed));
    return { saved: true, source: "operator_supplied_observation", ...checkBudget(parsed), automaticRetry: false };
  } finally { db.close(); }
}

/** Every native launch reserves an attempt atomically, after the stock quota
 * preflight. Admission checks do not spend attempts. Unknown outcomes never refund. */
export async function checkDispatchBudget(home: string, sessionId: string | undefined, reserve = false,
  resolveRegistration = resolveExtensionRegistration) {
  if (!readExtensionSettings(home).enabled.budgetGuards) return { allowed: true, reason: "extension_disabled" };
  if (!sessionId) return { allowed: false, reason: "origin_session_required" };
  const incarnation = await resolveRegistration(home, sessionId);
  if (!incarnation) return { allowed: false, reason: "live_registration_unavailable" };
  const choices = readSessionExtensions(home, sessionId, id => id === sessionId ? incarnation : null);
  if (!choices.enabled.budgetGuards) return { allowed: true, reason: "session_not_opted_in" };
  let db: DatabaseSync | undefined;
  try {
    db = database(home); db.exec("BEGIN IMMEDIATE");
    const row = db.prepare("SELECT incarnation,observation,reserved FROM budgets WHERE session=?").get(sessionId) as
      { incarnation: string; observation: string; reserved: number } | undefined;
    if (!row || row.incarnation !== incarnation) return { allowed: false, reason: "budget_observation_required" };
    if (!Number.isSafeInteger(row.reserved) || row.reserved < 0) return { allowed: false, reason: "invalid_attempt_state" };
    const observation = budgetSchema.parse(JSON.parse(row.observation));
    const decision = checkBudget({ ...observation, attempts: observation.attempts + row.reserved });
    if (decision.allowed && reserve) db.prepare("UPDATE budgets SET reserved=reserved+1 WHERE session=?").run(sessionId);
    db.exec("COMMIT");
    return { ...decision, reserved: decision.allowed && reserve, source: "operator_supplied_observation" };
  } catch { return { allowed: false, reason: "budget_state_unavailable" }; }
  finally { db?.close(); }
}
