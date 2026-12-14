import { z } from "zod";
import { readExtensionSettings, saveExtensionSettings, type ExtensionFeature } from "./config.js";
import { artifactSchema, artifactHashes, budgetSchema, checkBudget, gradeSchema, recordGrade, inactivitySchema, checkInactivity } from "./evidence.js";
import { commandSchema, commandIdSchema, startLongCommand, readLongCommand } from "./commands.js";
import { hardwareStatus, reasonSchema, localAdvice, sealSchema, sealSecret, secretUseSchema, useSecret } from "./local.js";
import { recoverJobRecordAsync } from "../core/job-recovery.js";
import { sessionIdSchema, readSessionExtensions, saveSessionExtensions, sessionExtensionEnabled, type SessionResolver } from "./sessions.js";
import { saveBudgetObservation } from "./budget.js";

const recoverySchema = z.object({ id: z.string().regex(/^[a-zA-Z0-9_-]{1,100}$/) }).strict();
type Operation = { feature: ExtensionFeature; schema: z.ZodType; run: (home: string, input: any, sessionId: string, resolver?: SessionResolver) => unknown };
const operations: Record<string, Operation> = {
  "long-command.start": { feature: "longCommands", schema: commandSchema, run: startLongCommand },
  "long-command.read": { feature: "longCommands", schema: commandIdSchema, run: (h, p, s) => readLongCommand(h, p.id, s) },
  "artifact.hash": { feature: "artifactVerification", schema: artifactSchema, run: (_h, p) => artifactHashes(p) },
  "budget.check": { feature: "budgetGuards", schema: budgetSchema, run: (_h, p) => checkBudget(p) },
  "budget.observe": { feature: "budgetGuards", schema: budgetSchema, run: saveBudgetObservation },
  "grade.record": { feature: "workerGrading", schema: gradeSchema, run: recordGrade },
  "inactivity.check": { feature: "stalledJobAlerts", schema: inactivitySchema, run: (_h, p) => checkInactivity(p) },
  "recovery.inspect": { feature: "stalledJobAlerts", schema: recoverySchema, run: async (h, p, sessionId) => {
    const job = await recoverJobRecordAsync(h, p.id);
    // Recovery headers may contain prompts. Never return those through these routes.
    return job && (job.sessionId === sessionId || job.rootSession === sessionId) ? { id: job.id, status: job.status, recovered: true, automaticRecovery: false }
      : { recovered: false, state: "unknown", automaticRecovery: false };
  } },
  "reasoner.advise": { feature: "localReasoner", schema: reasonSchema, run: (_h, p) => localAdvice(p) },
  "secret.seal": { feature: "sealedSecrets", schema: sealSchema, run: sealSecret },
  "secret.use": { feature: "sealedSecrets", schema: secretUseSchema, run: useSecret },
  "hardware.read": { feature: "hardwareStatus", schema: z.object({}).strict(), run: () => hardwareStatus() },
};

export function extensionOperationContracts() {
  return Object.entries(operations).map(([operation, { feature, schema }]) => ({ operation, feature,
    inputSchema: { ...z.toJSONSchema(schema), properties: { ...z.toJSONSchema(schema).properties,
      operation: { const: operation }, sessionId: z.toJSONSchema(sessionIdSchema) },
      required: ["operation", "sessionId", ...(z.toJSONSchema(schema).required ?? [])] },
    method: "POST", path: "/api/extensions/action" }));
}

/** Call ONLY after the existing dashboard authentication, Origin and body-size checks.
 * No listener, timers, provider probes or profile writes are installed by importing this module. */
export async function handleExtensionRequest({ home, method, path, body, resolveSession }: {
  home: string; method: string; path: string; body?: unknown; resolveSession?: SessionResolver;
}): Promise<{ status: number; body: unknown } | null> {
  if (!path.startsWith("/api/extensions/")) return null;
  try {
    if (path.startsWith("/api/extensions/sessions/")) {
      const raw = path.slice("/api/extensions/sessions/".length);
      let sessionId: string;
      try { sessionId = sessionIdSchema.parse(decodeURIComponent(raw)); }
      catch { return { status: 400, body: { error: "invalid_session_id" } }; }
      if (!resolveSession?.(sessionId)) return { status: 403, body: { error: "unknown_session" } };
      if (method === "GET") return { status: 200, body: readSessionExtensions(home, sessionId, resolveSession) };
      if (method === "POST") return { status: 200, body: saveSessionExtensions(home, sessionId, body, resolveSession) };
      return { status: 405, body: { error: "method_not_allowed" } };
    }
    if (path === "/api/extensions/settings") {
      if (method === "GET") return { status: 200, body: readExtensionSettings(home) };
      if (method === "POST") return { status: 200, body: saveExtensionSettings(home, body) };
      return { status: 405, body: { error: "method_not_allowed" } };
    }
    if (path === "/api/extensions/status") {
      if (method !== "GET") return { status: 405, body: { error: "method_not_allowed" } };
      return { status: 200, body: { settings: readExtensionSettings(home), operations: extensionOperationContracts(),
        capabilities: { windowsContainment: process.platform === "win32", sealedSecrets: process.platform === "win32" },
        integration: { dispatchHook: "checkDispatchBudget at admission and every native launch; stock preflight retained",
          sessionResolver: "Required: live registered session ID -> unique registration incarnation, else null",
          sessionContract: { path: "/api/extensions/sessions/<encoded-sessionId>", methods: ["GET", "POST"],
            postBody: "{enabled: partial boolean feature map}; replaces grant, omitted false",
            lifetime: "Stored per exact registration; live resolution required; revoke on disconnect; new registrations disabled" },
          dispatchHookRequired: false, dsh: "Native adapter requires authenticated live originating-session consent",
          windowsContainment: "Gates ownership setup for new long commands only",
          completion: "Durable command receipts; no automatic session notification",
          inactivity: "On-demand deterministic observations; no background watcher",
          grades: "Pending review proposals with hashed evidence and failure category; supplied reviewer names cannot update competence",
          secrets: "DPAPI CurrentUser; local use supports sha256 only",
          reasoner: "Explicit per-action loopback Ollama-compatible endpoint; advice only" } } };
    }
    if (path === "/api/extensions/action") {
      if (method !== "POST") return { status: 405, body: { error: "method_not_allowed" } };
      const action = z.object({ operation: z.string(), sessionId: sessionIdSchema }).loose().parse(body);
      const op = Object.hasOwn(operations, action.operation) ? operations[action.operation] : undefined;
      if (!op) return { status: 400, body: { error: "unknown_operation", operations: Object.keys(operations) } };
      if (!readExtensionSettings(home).enabled[op.feature]) return { status: 403, body: { error: "feature_disabled", feature: op.feature } };
      if (!sessionExtensionEnabled(home, action.sessionId, op.feature, resolveSession)) return { status: 403, body: { error: "session_not_opted_in", feature: op.feature } };
      const { operation: _operation, sessionId, ...fields } = action;
      const input = op.schema.parse(fields);
      return { status: 200, body: await op.run(home, input, sessionId, resolveSession) };
    }
    return { status: 404, body: { error: "not_found" } };
  } catch (error) {
    // Validation paths are useful; messages and subprocess errors can contain secrets or private file paths.
    if (error instanceof z.ZodError) return { status: 400, body: { error: "invalid_input", fields: error.issues.map(i => i.path.join(".")) } };
    return { status: 422, body: { error: "operation_failed" } };
  }
}
