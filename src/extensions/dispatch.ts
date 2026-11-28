import { checkUsagePreflight, type UsageProbe, type UsageAdmission } from "../core/usage.js";
import { readExtensionSettings } from "./config.js";
import { budgetSchema, checkBudget } from "./evidence.js";
import { sessionExtensionEnabled, type SessionResolver } from "./sessions.js";

/** Parent calls at the existing dispatch boundary, in addition to stock ownership/permission/hop checks.
 * Never accept a UsageProbe or provider decision from HTTP. No provider calls are made by HTTP actions.
 * Stock preflight remains mandatory even when the extension is disabled. */
export async function extensionDispatchPreflight(home: string, sessionId: string, resolveSession: SessionResolver, probe: UsageProbe, observation?: unknown,
  stockPreflight: (probe: UsageProbe) => Promise<UsageAdmission> = checkUsagePreflight) {
  const stock = await stockPreflight(probe);
  if (stock.type === "block") return { allowed: false, stock, reason: "stock_preflight_blocked" };
  if (!readExtensionSettings(home).enabled.budgetGuards) return { allowed: true, stock, reason: "extension_disabled" };
  if (!sessionExtensionEnabled(home, sessionId, "budgetGuards", resolveSession)) return { allowed: true, stock, reason: "session_not_opted_in" };
  const parsed = budgetSchema.safeParse(observation);
  if (!parsed.success) return { allowed: false, stock, reason: "budget_observation_required" };
  return { ...checkBudget(parsed.data), stock };
}
