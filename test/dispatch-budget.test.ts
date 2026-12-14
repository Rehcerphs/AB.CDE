import { afterEach, beforeEach, expect, it } from "vitest";
import { checkDispatchBudget, saveBudgetObservation } from "../src/extensions/budget.js";
import { saveExtensionSettings } from "../src/extensions/config.js";
import { saveSessionExtensions } from "../src/extensions/sessions.js";
import { makeEnv, type TestEnv } from "./helpers.js";

let env: TestEnv;
beforeEach(() => { env = makeEnv(); });
afterEach(async () => { await env.cleanup(); });
const observation = () => ({ spent: 1, limit: 5, attempts: 0, maxAttempts: 1, observedAt: Date.now(), maxAgeMs: 60000 });

it("defaults off, holds unknown authorization, and counts only opted-in launch attempts", async () => {
  const resolver = async () => "incarnation";
  expect((await checkDispatchBudget(env.home, undefined)).allowed).toBe(true);
  saveExtensionSettings(env.home, { enabled: { budgetGuards: true } });
  expect((await checkDispatchBudget(env.home, undefined)).allowed).toBe(false);
  expect((await checkDispatchBudget(env.home, "owner", false, resolver)).reason).toBe("session_not_opted_in");
  saveSessionExtensions(env.home, "owner", { enabled: { budgetGuards: true } }, () => "incarnation");
  expect((await checkDispatchBudget(env.home, "owner", false, resolver)).reason).toBe("budget_observation_required");
  saveBudgetObservation(env.home, observation(), "owner", () => "incarnation");
  expect((await checkDispatchBudget(env.home, "owner", false, resolver)).allowed).toBe(true);
  const decisions = await Promise.all([checkDispatchBudget(env.home, "owner", true, resolver), checkDispatchBudget(env.home, "owner", true, resolver)]);
  expect(decisions.filter(d => d.allowed)).toHaveLength(1);
  expect((await checkDispatchBudget(env.home, "owner", true, resolver)).reason).toBe("attempts_exhausted");
});

it("holds expired observations, changed registrations and unavailable broker evidence", async () => {
  saveExtensionSettings(env.home, { enabled: { budgetGuards: true } });
  saveSessionExtensions(env.home, "owner", { enabled: { budgetGuards: true } }, () => "old");
  saveBudgetObservation(env.home, { ...observation(), observedAt: Date.now() - 120000 }, "owner", () => "old");
  expect((await checkDispatchBudget(env.home, "owner", true, async () => "old")).reason).toBe("observation_stale");
  saveSessionExtensions(env.home, "owner", { enabled: { budgetGuards: true } }, () => "new");
  expect((await checkDispatchBudget(env.home, "owner", true, async () => "new")).reason).toBe("budget_observation_required");
  expect((await checkDispatchBudget(env.home, "owner", true, async () => null)).reason).toBe("live_registration_unavailable");
});
