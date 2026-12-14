import { randomUUID } from "node:crypto";
import { readExtensionSettings, isSessionExtensionEnabled } from "../extensions/config.js";
import { resolveHome } from "./paths.js";
import { checkDepth, childEnv, DelegateError, exitDescription, runProcess, type DelegateRequest, type DelegateResult } from "./delegate.js";

export type DshAccess = "read" | "ask" | "edit";

/** Session consent is supplied by the shared backend, never by spawn arguments or env. */
export async function assertDshEnabled(home: string, originSessionId?: string): Promise<void> {
  if (!(await readExtensionSettings(home)).enabled.dsh) throw new DelegateError("DSH delegation is globally disabled", "failed");
  if (!originSessionId || !(await isSessionExtensionEnabled(home, originSessionId, "dsh"))) {
    throw new DelegateError("DSH requires explicit originating-session opt-in. The host must provide its authenticated Bridge session id and isSessionExtensionEnabled(home, sessionId, 'dsh'); missing origin is denied.", "failed");
  }
}

export async function assertDshControlEnabled(home: string, originSessionId: string | undefined, senderSessionId: string): Promise<void> {
  if (!originSessionId || senderSessionId !== originSessionId) throw new DelegateError("DSH control requires the exact originating session", "failed");
  await assertDshEnabled(home, originSessionId);
}

/** Headless exposes no interactive approval transport. Never relax native policy. */
export async function delegateToDsh(req: DelegateRequest & { bin: string; access?: DshAccess; home?: string }): Promise<DelegateResult> {
  await assertDshEnabled(req.home ?? resolveHome({ ...process.env, ...req.extraEnv }), req.originSessionId);
  checkDepth(req.maxDelegateDepth);
  if (req.signal?.aborted) throw new DelegateError("DSH delegation aborted", "aborted");
  if (req.model || req.effort) throw new DelegateError("DSH headless does not expose model/effort overrides; configure the native profile.", "failed");
  if (req.writableRoots?.length) throw new DelegateError("DSH Bridge delegation is limited to its working directory; additional writable roots are unsupported.", "failed");
  const ceiling = process.env.DSH_PERMISSION_MODE ?? "read-only";
  if (ceiling !== "read-only" && ceiling !== "workspace-write") throw new DelegateError("Unsupported native DSH permission ceiling", "failed");
  const permission = req.access === "edit" ? "workspace-write" : "read-only";
  if (permission === "workspace-write" && ceiling !== "workspace-write") throw new DelegateError("DSH workspace-write exceeds the native permission ceiling", "failed");
  const id = randomUUID();
  const args = ["--profile", "headless", "--permission-mode", permission, "--approval-policy", "never"];
  if (req.sessionId) args.push("--session-id", req.sessionId);
  args.push("-");
  const prompt = `Complete the task within your current working directory and native permissions. Stop if approval is needed. Return exactly one JSON object with keys bridge_run_id, status, text. bridge_run_id must be ${JSON.stringify(id)}. status must be completed, failed, or waiting_for_user_approval. text is your final report. No Markdown fences. Task follows:\n${req.prompt}`;
  req.onInfo?.({ permission });
  const res = await runProcess({ bin: req.bin, args, stdin: prompt, cwd: req.cwd, timeoutMs: req.timeoutSec * 1000,
    env: childEnv({ ...req.extraEnv, DSH_PERMISSION_MODE: permission }), log: req.log, signal: req.signal });
  if (res.code !== 0) throw new DelegateError(`DSH headless ${exitDescription(res)}; stopped without retry`, "failed");
  return parseDshResult(res.stdout, id, req.sessionId ?? null);
}

/** Validates the final-answer envelope, as ARM's bridge does; reports are worker claims. */
export function parseDshResult(stdout: string, id: string, sessionId: string | null = null): DelegateResult {
  if (Buffer.byteLength(stdout) > 1024 * 1024) throw new DelegateError("DSH result exceeds size limit", "failed");
  let value: unknown;
  try { value = JSON.parse(stdout); } catch { throw new DelegateError("DSH returned an invalid JSON result", "failed"); }
  const r = value as Record<string, unknown> | null;
  if (!r || Array.isArray(r) || r.bridge_run_id !== id || typeof r.text !== "string" || !r.text.trim() ||
      !["completed", "failed", "waiting_for_user_approval"].includes(String(r.status)) ||
      Object.keys(r).some(key => !["bridge_run_id", "status", "text"].includes(key))) {
    throw new DelegateError("DSH returned an invalid or mismatched result envelope", "failed");
  }
  // No native event schema was assumed: a new session id is unknown, never invented from model output.
  return { sessionId, text: r.text, isError: r.status !== "completed", details: { status: r.status, approvalRelay: false, liveMessaging: false } };
}
