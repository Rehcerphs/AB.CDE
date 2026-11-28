import { createHash } from "node:crypto";
import { open, realpath } from "node:fs/promises";
import { isAbsolute, relative, resolve, sep } from "node:path";
import { z } from "zod";
import { join } from "node:path";
import { isRecord, readJsonStore, writeJsonStore } from "../core/json-store.js";

export const artifactSchema = z.object({ root: z.string().min(1), files: z.array(z.string().min(1)).min(1).max(64) }).strict();
/** Resolve links before reading and refuse directories, devices and oversized files. */
export async function artifactHashes(input: z.infer<typeof artifactSchema>) {
  const root = await realpath(input.root);
  const result = [];
  for (const file of input.files) {
    const path = await realpath(resolve(root, file));
    const rel = relative(root, path);
    if (!rel || isAbsolute(rel) || rel === ".." || rel.startsWith(`..${sep}`)) throw new Error("Artifact escapes scope");
    const handle = await open(path, "r");
    try {
      const before = await handle.stat();
      if (!before.isFile() || before.size > 16 * 1024 * 1024) throw new Error("Artifact must be a file up to 16 MiB");
      const sha256 = createHash("sha256").update(await handle.readFile()).digest("hex");
      const after = await handle.stat();
      if (before.size !== after.size || before.mtimeMs !== after.mtimeMs) throw new Error("Artifact changed during verification");
      result.push({ file: rel, bytes: after.size, sha256 });
    } finally { await handle.close(); }
  }
  return { root, artifacts: result, verifiedAt: Date.now() };
}

const amount = z.number().finite().nonnegative();
export const budgetSchema = z.object({ spent: amount, limit: amount, attempts: z.number().int().nonnegative(),
  maxAttempts: z.number().int().positive().max(1000), observedAt: amount, maxAgeMs: z.number().int().min(1).max(3600000) }).strict();
export function checkBudget(input: z.infer<typeof budgetSchema>, now = Date.now()) {
  if (input.observedAt > now || now - input.observedAt > input.maxAgeMs) return { allowed: false, reason: "observation_stale" };
  return { allowed: input.spent < input.limit && input.attempts < input.maxAttempts,
    reason: input.spent >= input.limit ? "budget_exhausted" : input.attempts >= input.maxAttempts ? "attempts_exhausted" : "within_limits",
    source: "supplied_observation" };
}

export const gradeSchema = z.object({ agent: z.string().min(1).max(100), domain: z.string().min(1).max(100),
  reviewId: z.string().min(1).max(200), reviewer: z.string().min(1).max(100),
  outcome: z.enum(["pass", "fail", "infrastructure"]),
  failureCategory: z.enum(["none", "implementation", "transport_profile_eperm", "provider", "permission", "supervisor", "task_specification", "unknown_outcome", "unknown"]).default("unknown"),
  evidence: artifactSchema }).strict();
export async function recordGrade(home: string, input: z.infer<typeof gradeSchema>) {
  const evidence = await artifactHashes(input.evidence);
  const path = join(home, "extensions", "grades.json");
  const previous = readJsonStore(path);
  const records: Record<string, unknown>[] = isRecord(previous) && Array.isArray(previous.records) ? previous.records : [];
  if (records.some(r => r.reviewId === input.reviewId)) throw new Error("Review already recorded");
  // An HTTP-supplied reviewer name is a claim, not proof of a matching approved
  // director review. Persist the proposal without changing worker competence.
  // A trusted review-authority integration is required before scoring is enabled.
  const record = { ...input, evidence, recordedAt: Date.now(), included: false,
    reviewState: "pending_authority_verification" };
  const next = [...records, record];
  if (next.length > 10000) throw new Error("Review store full");
  writeJsonStore(path, { records: next }, previous);
  const relevant = next.filter(r => r.agent === input.agent && r.domain === input.domain && r.included && r.reviewState === "approved_matching_review");
  return { record, grade: relevant.length ? relevant.filter(r => r.outcome === "pass").length / relevant.length : null,
    reviewedSamples: relevant.length, attribution: "unverified_review_proposal" };
}

export const inactivitySchema = z.object({ lastActivityAt: amount, now: amount,
  thresholdMs: z.number().int().min(1000).max(604800000), processAlive: z.boolean().nullable() }).strict();
export function checkInactivity(input: z.infer<typeof inactivitySchema>) {
  if (input.lastActivityAt > input.now) throw new Error("Activity cannot be in the future");
  return { state: input.processAlive === false ? "process_exited" : input.now - input.lastActivityAt >= input.thresholdMs
    ? "inactive" : "active", processAlive: input.processAlive, source: "supplied_observation", automaticRecovery: false };
}
