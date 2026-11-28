import { z } from "zod";
import { isAbsolute, resolve } from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { sessionExtensionEnabled, sessionIdSchema, type SessionResolver } from "./sessions.js";
import { parseAdvice, buildAdvicePrompt, adviceSchema } from "./reasoner-contract.js";

const ms = z.number().int().min(100).max(86_400_000);
const path = z.string().min(1).max(4096).refine(isAbsolute);
const pathKey = (p: string) => process.platform === "win32" ? resolve(p).toLowerCase() : resolve(p);
const loop = z.object({ enabled: z.boolean().default(false), endpoint: z.string().url().optional(),
  intervalMs: ms.default(60_000), timeoutMs: ms.default(5000), maxBackoffMs: ms.default(300_000),
  maxCalls: z.number().int().min(1).max(1000).default(10) }).strict();
const loopDefaults = { enabled: false, intervalMs: 60000, timeoutMs: 5000, maxBackoffMs: 300000, maxCalls: 10 };
const modelLoop = loop.extend({ modelId: z.string().trim().min(1).max(200).optional() });
const loopKeys = ["model", "dsh", "notification"] as const;
type LoopKey = typeof loopKeys[number];
export const guardianConfigSchema = z.object({ version: z.literal("bridge-guardian.v1"),
  enabled: z.boolean().default(false), sessionId: sessionIdSchema,
  target: z.object({ pid: z.number().int().positive(), creationIdentity: z.string().min(1).max(256),
    heartbeatPath: path, maxAgeMs: ms }).strict(),
  statePath: path, intervalMs: ms.default(5000), maxTicks: z.number().int().min(1).max(1_000_000).default(720),
  maxEvidence: z.number().int().min(1).max(256).default(64),
  modelConsent: z.boolean().default(false), model: modelLoop.default(loopDefaults),
  dsh: loop.default(loopDefaults), notification: loop.default(loopDefaults),
}).strict().superRefine((c, ctx) => {
  if ([c.statePath, `${c.statePath}.lock`].map(pathKey).includes(pathKey(c.target.heartbeatPath))) ctx.addIssue({ code: "custom", message: "Guardian state/lock must not overwrite target heartbeat", path: ["statePath"] });
  if (c.model.enabled && !c.model.modelId) ctx.addIssue({ code: "custom", message: "Explicit modelId required", path: ["model", "modelId"] });
  for (const key of loopKeys) {
    const l = c[key];
    if (l.enabled && (!l.endpoint || (key === "model" && !c.modelConsent))) ctx.addIssue({ code: "custom", message: "Explicit endpoint and model consent required", path: [key] });
    if (l.endpoint) {
      const u = new URL(l.endpoint);
      if (!["http:", "https:"].includes(u.protocol) || u.username || u.password || u.search || u.hash) ctx.addIssue({ code: "custom", message: "Endpoint must be HTTP(S) without credentials/query/fragment", path: [key] });
      // Numeric loopback only: no DNS resolution/discovery or localhost rebinding.
      if (key === "model" && !(u.hostname === "[::1]" || /^127(?:\.\d{1,3}){3}$/.test(u.hostname))) ctx.addIssue({ code: "custom", message: "Model endpoint requires a numeric loopback address", path: [key] });
    }
    if (l.maxBackoffMs < l.intervalMs) ctx.addIssue({ code: "custom", message: "Backoff must cover interval", path: [key] });
  }
});
export type GuardianConfig = z.infer<typeof guardianConfigSchema>;
const observationSchema = z.enum(["healthy", "identity_unknown", "target_missing", "pid_reused", "heartbeat_missing", "heartbeat_stale", "heartbeat_future"]);
const eventId = z.string().regex(/^guardian:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}:\d{1,7}$/);
const timestamp = z.number().finite().nonnegative();
const healthSchema = z.object({ calls: z.number().int().min(0).max(1000), failures: z.number().int().min(0).max(1000), nextAt: timestamp,
  status: z.enum(["disabled", "idle", "ok", "failed", "exhausted"]), lastEventId: eventId.optional() }).strict();
export const guardianStateSchema = z.object({ version: z.literal("bridge-guardian-state.v2"), binding: z.string().regex(/^[0-9a-f]{64}$/), runId: z.string().uuid(),
  sessionId: sessionIdSchema, startedAt: timestamp, heartbeatAt: timestamp, ticks: z.number().int().min(0).max(1_000_000), stopped: z.boolean(),
  evidence: z.array(z.object({ id: eventId, at: timestamp, observation: observationSchema }).strict()).max(256),
  lastObservation: observationSchema.optional(), model: healthSchema, dsh: healthSchema, notification: healthSchema, advice: adviceSchema.optional(),
}).strict();
export type Observation = z.infer<typeof observationSchema>;
export type GuardianState = z.infer<typeof guardianStateSchema>;
export type Evidence = GuardianState["evidence"][number];
type LoopHealth = GuardianState["model"];
export interface GuardianIO {
  now(): number;
  /** null means proved absent; undefined means probe failed/unknown. */
  identity(pid: number): Promise<string | null | undefined>;
  heartbeat(path: string): Promise<number | null>;
  /** Must read explicit native disconnect state, never infer disconnect from target absence. Unknown stops. */
  disconnected(sessionId: string): Promise<boolean | undefined>;
  /** Only a genuinely absent file returns null. Corrupt/unreadable state must throw. */
  load(path: string): Promise<unknown>;
  save(path: string, state: GuardianState): Promise<void>;
  post(endpoint: string, body: unknown, timeoutMs: number): Promise<string>;
  sleep(ms: number, signal: AbortSignal): Promise<void>;
}
/** Admission resolver MUST come from authenticated live-owner enumeration, not stored/display identity.
 * Captures the grant once; monitoring remains authorized after a target crash. */
export async function startGuardian(home: string, input: unknown, resolveLiveOwner: SessionResolver, io: GuardianIO) {
  const config = guardianConfigSchema.parse(input);
  if (!config.enabled || !sessionExtensionEnabled(home, config.sessionId, "stalledJobAlerts", resolveLiveOwner)) throw new Error("Guardian session not opted in");
  if (config.model.enabled && !sessionExtensionEnabled(home, config.sessionId, "localReasoner", resolveLiveOwner)) throw new Error("Model session not opted in");
  if (config.dsh.enabled && !sessionExtensionEnabled(home, config.sessionId, "dsh", resolveLiveOwner)) throw new Error("DSH session not opted in");
  if (await io.disconnected(config.sessionId) !== false) throw new Error("Native session disconnected or unknown");
  const binding = createHash("sha256").update(JSON.stringify([home, config, resolveLiveOwner(config.sessionId)])).digest("hex");
  const health = (enabled: boolean): LoopHealth => ({ calls: 0, failures: 0, nextAt: 0, status: enabled ? "idle" : "disabled" });
  const prior = await io.load(config.statePath);
  const state: GuardianState = prior === null ? { version: "bridge-guardian-state.v2", binding, runId: randomUUID(), sessionId: config.sessionId, startedAt: io.now(), heartbeatAt: io.now(), ticks: 0,
    stopped: false, evidence: [], model: health(config.model.enabled), dsh: health(config.dsh.enabled), notification: health(config.notification.enabled) } : guardianStateSchema.parse(prior);
  if (state.binding !== binding || state.sessionId !== config.sessionId || state.evidence.length > config.maxEvidence || state.ticks > config.maxTicks ||
    state.evidence.length > state.ticks || state.heartbeatAt > io.now() || state.startedAt > state.heartbeatAt ||
    state.evidence.some(e => Number(e.id.split(":").at(-1)) > state.ticks || e.at > io.now()) ||
    state.lastObservation !== state.evidence.at(-1)?.observation || new Set(state.evidence.map(e => e.id)).size !== state.evidence.length ||
    loopKeys.some(k => state[k].calls > config[k].maxCalls || state[k].failures > state[k].calls ||
      state[k].nextAt > io.now() + config[k].maxBackoffMs + config[k].timeoutMs ||
      (!config[k].enabled && (state[k].status !== "disabled" || state[k].calls !== 0)))) throw new Error("Guardian stored scope/state mismatch");
  state.runId = randomUUID(); state.stopped = false;
  // Serialize snapshots, never network calls. Reserve endpoint budgets on disk BEFORE sending.
  let writes = Promise.resolve(), storageFailed = false;
  function persist() {
    const snapshot = structuredClone(state);
    const write = writes.then(() => { if (storageFailed) throw new Error("Guardian storage failed"); return io.save(config.statePath, snapshot); });
    writes = write.catch(() => { storageFailed = true; state.stopped = true; });
    return write;
  }
  let last = state.lastObservation, busy = false;
  async function tick() {
    if (busy) throw new Error("Guardian tick already running");
    if (state.stopped) return;
    busy = true;
    try {
      const now = io.now();
      if (await io.disconnected(config.sessionId) !== false || state.ticks >= config.maxTicks) { state.stopped = true; }
      else {
        state.ticks++;
        let identity: string | null | undefined;
        try { identity = await io.identity(config.target.pid); } catch { identity = undefined; }
        let beat: number | null;
        try { beat = await io.heartbeat(config.target.heartbeatPath); } catch { beat = null; }
        const observation: Observation = identity === undefined ? "identity_unknown" : identity === null ? "target_missing" :
          identity !== config.target.creationIdentity ? "pid_reused" : beat === null || !Number.isFinite(beat) ? "heartbeat_missing" :
          beat > now ? "heartbeat_future" : now - beat > config.target.maxAgeMs ? "heartbeat_stale" : "healthy";
        if (observation !== last) {
          state.evidence.push({ id: `guardian:${state.runId}:${state.ticks}`, at: now, observation });
          state.evidence = state.evidence.slice(-config.maxEvidence); last = observation; state.lastObservation = last; delete state.advice;
        }
        if (state.ticks >= config.maxTicks) state.stopped = true;
      }
      state.heartbeatAt = io.now();
      await persist();
    } finally { busy = false; }
  }
  const pending = new Set<string>();
  async function endpointTick(key: LoopKey) {
    const l = config[key], h = state[key], now = io.now();
    const latest = state.evidence.at(-1);
    const evidence = state.evidence.slice(-8), refs = evidence.map(e => e.id);
    if (pending.has(key) || state.stopped || !l.enabled || !latest || last === "healthy" || now < h.nextAt || h.lastEventId === latest.id) return;
    if (h.calls >= l.maxCalls) { h.status = "exhausted"; return; }
    pending.add(key);
    try {
      if (await io.disconnected(config.sessionId) !== false) { state.stopped = true; return; }
      if (state.stopped) return;
      h.calls++; h.failures++; h.lastEventId = latest.id; h.status = "failed";
      h.nextAt = now + Math.min(l.maxBackoffMs, l.intervalMs * 2 ** Math.min(h.failures, 20));
      await persist();
      if (state.stopped || await io.disconnected(config.sessionId) !== false) { state.stopped = true; return; }
      // Content-free evidence only: no paths, logs, PIDs or session IDs.
      const body = key === "model" ? { version: "bridge-guardian.v1", model: config.model.modelId!, prompt: buildAdvicePrompt(JSON.stringify(evidence), refs) }
        : { version: "bridge-guardian.v1", evidence };
      const response = await io.post(l.endpoint!, body, l.timeoutMs);
      if (state.stopped || await io.disconnected(config.sessionId) !== false) { state.stopped = true; return; }
      if (key === "model") state.advice = parseAdvice(response, refs);
      h.failures = 0; h.status = "ok"; h.nextAt = io.now() + l.intervalMs;
    } catch { /* Reservation already charged and pessimistic backoff persisted; never replay ambiguous sends. */ }
    finally { try { await persist(); } finally { pending.delete(key); } }
  }
  return { config, state, tick, endpointTick, async run(signal: AbortSignal) {
    const controller = new AbortController(), stop = () => controller.abort();
    signal.addEventListener("abort", stop, { once: true });
    if (signal.aborted) stop();
    const workers: Promise<void>[] = [];
    try {
      if (!controller.signal.aborted) await tick();
      for (const key of loopKeys) if (config[key].enabled) workers.push((async () => {
        while (!controller.signal.aborted && !state.stopped) {
          await endpointTick(key);
          if (!state.stopped) await io.sleep(Math.max(100, state[key].nextAt - io.now(), config[key].intervalMs), controller.signal);
        }
      })().catch(() => { state.stopped = true; }));
      while (!controller.signal.aborted && !state.stopped) {
        await io.sleep(config.intervalMs, controller.signal);
        if (!controller.signal.aborted) await tick();
      }
    } finally {
      state.stopped = true; stop(); signal.removeEventListener("abort", stop);
      await Promise.allSettled(workers);
      state.heartbeatAt = io.now(); await persist();
    }
  } };
}

export function guardianHealth(value: unknown, now: number, maxAgeMs: number) {
  const parsed = guardianStateSchema.safeParse(value);
  if (!parsed.success || !Number.isFinite(now) || !Number.isFinite(maxAgeMs) || maxAgeMs <= 0) return { status: "unknown" as const };
  const { heartbeatAt, stopped } = parsed.data;
  return { status: stopped ? "stopped" as const : heartbeatAt > now || now - heartbeatAt > maxAgeMs ? "stale" as const : "healthy" as const, heartbeatAt };
}
