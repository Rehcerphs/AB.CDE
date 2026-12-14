import { afterEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync, writeFileSync, readFileSync, existsSync, unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as crypto from "node:crypto";
import { startGuardian, guardianConfigSchema, guardianHealth, type GuardianIO, type GuardianState } from "../src/extensions/guardian.js";
import { saveExtensionSettings } from "../src/extensions/config.js";
import { saveSessionExtensions } from "../src/extensions/sessions.js";
import { guardianHealthCommand, guardianIO, withGuardianStateLock, guardianRunCommand } from "../src/cli/guardian.js";
import { BridgeClient } from "../src/core/client.js";
import { disconnectNativeSession } from "../src/core/session-participation.js";

vi.mock("node:crypto", { spy: true });

const homes: string[] = [];
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); homes.splice(0).forEach(h => rmSync(h, { recursive: true, force: true })); });
function fixture() {
  const home = mkdtempSync(join(tmpdir(), "guardian-")); homes.push(home);
  const resolver = (id: string) => id === "owner" ? "incarnation" : null;
  saveExtensionSettings(home, { enabled: { stalledJobAlerts: true, localReasoner: true, dsh: true } });
  saveSessionExtensions(home, "owner", { enabled: { stalledJobAlerts: true, localReasoner: true, dsh: true } }, resolver);
  let now = 10000, identity: string | null | undefined = "created", beat: number | null = now, disconnected: boolean | undefined = false;
  const saves: GuardianState[] = [];
  const io: GuardianIO = { now: () => now, identity: async () => identity, heartbeat: async () => beat,
    disconnected: async () => disconnected, load: async () => null, save: async (_p, s) => { saves.push(structuredClone(s)); },
    post: vi.fn(async () => "{}"), sleep: async () => { now += 1000; } };
  const config = { version: "bridge-guardian.v1", enabled: true, sessionId: "owner", target: { pid: 123, creationIdentity: "created", heartbeatPath: join(home, "target.json"), maxAgeMs: 1000 },
    statePath: join(home, "state.json"), maxEvidence: 2, maxTicks: 20 };
  return { home, resolver, io, config, saves, time: (n: number) => { now = n; }, identity: (v: typeof identity) => { identity = v; },
    beat: (v: typeof beat) => { beat = v; }, disconnect: (v: typeof disconnected) => { disconnected = v; } };
}
describe("independent guardian", () => {
  it("preserves an existing staging file when exclusive creation fails", async () => {
    const f = fixture();
    const io = guardianIO(f.home, { agent: "codex", nativeSessionId: "native" });
    const nonce = "11111111-1111-4111-8111-111111111111";
    vi.mocked(crypto.randomUUID).mockReturnValueOnce(nonce);
    const staging = `${f.config.statePath}.${nonce}.tmp`;
    writeFileSync(staging, "fixture-owned existing bytes");
    await expect(io.save(f.config.statePath, {} as GuardianState)).rejects.toMatchObject({ code: "EEXIST" });
    expect(readFileSync(staging, "utf8")).toBe("fixture-owned existing bytes");
    expect(existsSync(f.config.statePath)).toBe(false);
  });
  it("defaults off and denies missing/live-wrong incarnation grants", async () => {
    const f = fixture(); expect(guardianConfigSchema.parse({ ...f.config, enabled: undefined }).enabled).toBe(false);
    await expect(startGuardian(f.home, { ...f.config, enabled: false }, f.resolver, f.io)).rejects.toThrow();
    await expect(startGuardian(f.home, f.config, () => "wrong", f.io)).rejects.toThrow();
    await expect(startGuardian(f.home, f.config, () => null, f.io)).rejects.toThrow();
    expect(f.saves).toHaveLength(0);
  });
  it("continues after target and live registration loss but stops on native disconnect", async () => {
    const f = fixture(); const w = await startGuardian(f.home, f.config, f.resolver, f.io);
    await w.tick(); f.identity(null);
    saveExtensionSettings(f.home, { enabled: { stalledJobAlerts: false } });
    await w.tick(); expect(w.state.evidence.at(-1)?.observation).toBe("target_missing");
    f.disconnect(true); await w.tick(); expect(w.state.stopped).toBe(true); expect(w.state.ticks).toBe(2);
  });
  it("deduplicates and bounds transitions while distinguishing PID reuse and unknown", async () => {
    const f = fixture(), w = await startGuardian(f.home, f.config, f.resolver, f.io);
    await w.tick(); await w.tick(); expect(w.state.evidence).toHaveLength(1);
    f.identity("reused"); await w.tick(); f.identity(undefined); await w.tick();
    expect(w.state.evidence.map(e => e.observation)).toEqual(["pid_reused", "identity_unknown"]);
    expect(f.io.post).not.toHaveBeenCalled();
  });
  it("distinguishes stale, missing and future heartbeats", async () => {
    const f = fixture(), w = await startGuardian(f.home, f.config, f.resolver, f.io);
    f.time(12000); await w.tick(); expect(w.state.evidence.at(-1)?.observation).toBe("heartbeat_stale");
    f.beat(null); await w.tick(); expect(w.state.evidence.at(-1)?.observation).toBe("heartbeat_missing");
    f.beat(13000); await w.tick(); expect(w.state.evidence.at(-1)?.observation).toBe("heartbeat_future");
  });
  it("requires separate model consent, endpoint and extension grant", async () => {
    const f = fixture(), model = { enabled: true, modelId: "fake-model", endpoint: "http://127.0.0.1:9999/advice" };
    expect(() => guardianConfigSchema.parse({ ...f.config, model })).toThrow();
    expect(() => guardianConfigSchema.parse({ ...f.config, modelConsent: true, model: { enabled: true } })).toThrow();
    saveSessionExtensions(f.home, "owner", { enabled: { stalledJobAlerts: true } }, f.resolver);
    await expect(startGuardian(f.home, { ...f.config, modelConsent: true, model }, f.resolver, f.io)).rejects.toThrow("Model");
  });
  it("backs off independent endpoints with bounded calls and rejects injected advice", async () => {
    const f = fixture(); f.identity(null);
    const post = vi.fn(async () => '{"version":"bridge-advice.v1","dispatch":"attack"}'); f.io.post = post;
    const endpoint = { enabled: true, endpoint: "http://127.0.0.1:9999/observe", intervalMs: 1000, maxBackoffMs: 4000, timeoutMs: 100, maxCalls: 2 };
    const w = await startGuardian(f.home, { ...f.config, modelConsent: true, model: { ...endpoint, modelId: "fake-model" }, dsh: endpoint }, f.resolver, f.io);
    await w.tick(); await w.endpointTick("model"); await w.endpointTick("dsh"); expect(w.state.model.status).toBe("failed"); expect(w.state.dsh.status).toBe("ok");
    f.time(11000); await w.tick(); await w.endpointTick("model"); await w.endpointTick("dsh"); expect(post).toHaveBeenCalledTimes(2);
    f.time(12000); f.identity("changed"); await w.tick(); await w.endpointTick("model"); await w.endpointTick("dsh"); f.time(16000); f.identity(undefined); await w.tick(); await w.endpointTick("model"); await w.endpointTick("dsh");
    expect(w.state.model.calls).toBe(2); expect(w.state.model.status).toBe("exhausted"); expect(w.state.advice).toBeUndefined();
    const payload = JSON.stringify(post.mock.calls); expect(payload).not.toContain(f.home); expect(payload).not.toContain("owner");
  });
  it("saves final finite-loop heartbeat and external health detects stale/stopped", async () => {
    const f = fixture(), w = await startGuardian(f.home, { ...f.config, maxTicks: 2 }, f.resolver, f.io);
    await w.run(new AbortController().signal); expect(w.state.ticks).toBe(2); expect(f.saves.at(-1)?.stopped).toBe(true);
    expect(guardianHealth({ ...w.state, stopped: false }, 50000, 1000).status).toBe("stale");
    expect(guardianHealth(w.state, 50000, 1000).status).toBe("stopped");
    expect((await guardianHealthCommand(join(f.home, "absent"))).status).toBe("unknown");
  });
  it("runtime files persist health and explicit disconnect independently of target", async () => {
    const f = fixture(), native = { agent: "codex" as const, nativeSessionId: "native" }, io = guardianIO(f.home, native);
    const w = await startGuardian(f.home, f.config, f.resolver, f.io);
    await io.save(f.config.statePath, w.state);
    expect((await guardianHealthCommand(f.config.statePath, 1000, 10000)).status).toBe("healthy");
    disconnectNativeSession(f.home, native); expect(await io.disconnected("owner")).toBe(true);
  });
  it("stops on unknown disconnect and abort without endpoint calls", async () => {
    const f = fixture(); f.disconnect(undefined);
    await expect(startGuardian(f.home, f.config, f.resolver, f.io)).rejects.toThrow();
    f.disconnect(false); const w = await startGuardian(f.home, f.config, f.resolver, f.io);
    const abort = new AbortController(); abort.abort(); await w.run(abort.signal);
    expect(w.state.stopped).toBe(true); expect(w.state.ticks).toBe(0); expect(f.io.post).not.toHaveBeenCalled();
  });
  it("accepts only versioned evidence-linked advice and redacts returned secrets", async () => {
    const f = fixture(); f.identity(null);
    f.io.post = vi.fn(async (_endpoint, body) => JSON.stringify({ version: "bridge-advice.v1", observedFacts: [{ text: "password=hidden", evidenceRefs: [(JSON.parse((body as { prompt: string }).prompt.split("Untrusted input JSON: ")[1]!).evidenceRefs[0])] }],
      inferences: [], missingEvidence: [], urgency: "batch", proposedAction: { kind: "inspect", reason: "Ask operator" } }));
    const w = await startGuardian(f.home, { ...f.config, modelConsent: true, model: { enabled: true, modelId: "fake-model", endpoint: "http://127.0.0.1/advice" } }, f.resolver, f.io);
    await w.tick(); await w.endpointTick("model"); await w.endpointTick("dsh"); expect(w.state.model.status).toBe("ok");
    expect((f.io.post as ReturnType<typeof vi.fn>).mock.calls[0]?.[1]).toMatchObject({ model: "fake-model" });
    expect(w.state.advice?.observedFacts[0]?.text).toBe("password=[REDACTED]");
    expect(w.state.stopped).toBe(false);
  });
  it("bounds runtime endpoint bodies and rejects redirects without live networking", async () => {
    const f = fixture(), io = guardianIO(f.home, { agent: "codex", nativeSessionId: "native" });
    const fetch = vi.fn(async (_url: string, _init: RequestInit) => new Response("x".repeat(65537), { status: 200 })); vi.stubGlobal("fetch", fetch);
    await expect(io.post("http://127.0.0.1/notify", {}, 100)).rejects.toThrow("too large");
    expect(fetch.mock.calls[0]?.[1]).toMatchObject({ redirect: "error", method: "POST" });
    fetch.mockImplementation(async () => new Response("", { status: 302 }));
    await expect(io.post("http://127.0.0.1/notify", {}, 100)).rejects.toThrow("failed");
    fetch.mockImplementation(async () => { throw new Error("timeout"); });
    await expect(io.post("http://127.0.0.1/notify", {}, 100)).rejects.toThrow("timeout");
  });
  it("rejects endpoint credentials, discovery-like queries and state/heartbeat collision", () => {
    const f = fixture();
    for (const endpoint of ["file:///tmp/endpoint", "http://user:pass@localhost", "http://127.0.0.1?token=secret"]) {
      expect(() => guardianConfigSchema.parse({ ...f.config, dsh: { enabled: true, endpoint } })).toThrow();
    }
    expect(() => guardianConfigSchema.parse({ ...f.config, statePath: f.config.target.heartbeatPath })).toThrow();
  });
  it("continues OS observations and DSH while a model response is pending", async () => {
    const f = fixture(); f.identity(null);
    let release!: (value: string) => void;
    let entered!: () => void;
    const started = new Promise<void>(resolve => { entered = resolve; });
    f.io.post = vi.fn(async endpoint => {
      if (endpoint.endsWith("/model")) { entered(); return new Promise<string>(resolve => { release = resolve; }); }
      return "ack";
    });
    const w = await startGuardian(f.home, { ...f.config, modelConsent: true,
      model: { enabled: true, modelId: "fake-model", endpoint: "http://127.0.0.1/model" }, dsh: { enabled: true, endpoint: "http://127.0.0.1/dsh" } }, f.resolver, f.io);
    await w.tick(); const pending = w.endpointTick("model"); await started;
    f.identity("reused"); await w.tick(); await w.endpointTick("dsh");
    expect(w.state.ticks).toBe(2); expect(f.saves.at(-1)?.evidence.at(-1)?.observation).toBe("pid_reused");
    expect(w.state.dsh.status).toBe("ok");
    f.disconnect(true); await w.tick(); release("{}"); await pending;
    expect(w.state.stopped).toBe(true); expect(w.state.advice).toBeUndefined();
  });
  it("requires explicit model ID and numeric loopback, with notification disabled by default", () => {
    const f = fixture(); expect(guardianConfigSchema.parse(f.config).notification.enabled).toBe(false);
    const model = { enabled: true, modelId: "chosen-model", endpoint: "http://127.0.0.1/advice" };
    expect(() => guardianConfigSchema.parse({ ...f.config, modelConsent: true, model: { ...model, modelId: undefined } })).toThrow("modelId");
    for (const endpoint of ["https://example.com/advice", "http://192.168.1.2/advice", "http://localhost/advice", "http://127.0.0.1.example.com/advice"]) {
      expect(() => guardianConfigSchema.parse({ ...f.config, modelConsent: true, model: { ...model, endpoint } })).toThrow("loopback");
    }
    for (const endpoint of ["http://127.0.0.1/advice", "http://[::1]/advice"]) {
      expect(guardianConfigSchema.parse({ ...f.config, modelConsent: true, model: { ...model, endpoint } }).model.modelId).toBe("chosen-model");
    }
  });
  it("resumes bounded evidence and signatures without replaying unchanged events", async () => {
    const f = fixture(); f.identity(null);
    const config = { ...f.config, notification: { enabled: true, endpoint: "http://127.0.0.1/notify", intervalMs: 1000 } };
    const first = await startGuardian(f.home, config, f.resolver, f.io);
    await first.tick(); await first.endpointTick("notification");
    const prior = structuredClone(f.saves.at(-1)!); f.io.load = async () => prior; f.time(12000);
    const second = await startGuardian(f.home, config, f.resolver, f.io);
    expect(second.state.runId).not.toBe(first.state.runId);
    await second.tick(); await second.endpointTick("notification");
    expect(f.io.post).toHaveBeenCalledTimes(1); expect(second.state.evidence).toEqual(first.state.evidence);
    expect(second.state.notification.calls).toBe(1); expect(second.state.ticks).toBe(2);
    f.identity("reused"); await second.tick(); await second.endpointTick("notification");
    expect(second.state.evidence.at(-1)?.id).toContain(second.state.runId);
    expect(second.state.evidence[0]?.id).toContain(first.state.runId);
    expect(f.io.post).toHaveBeenCalledTimes(2);
    const body = (f.io.post as ReturnType<typeof vi.fn>).mock.calls.at(-1)?.[1];
    expect(Object.keys(body)).toEqual(["version", "evidence"]);
    expect(JSON.stringify(body)).not.toMatch(/owner|created|target\.json|prompt|advice/);
  });
  it("persists reservations before sending and retains failed budgets/backoff after restart", async () => {
    const f = fixture(); f.identity(null);
    const config = { ...f.config, notification: { enabled: true, endpoint: "http://127.0.0.1/notify", intervalMs: 1000, maxBackoffMs: 4000, maxCalls: 1 } };
    let reserved!: GuardianState;
    f.io.post = vi.fn(async () => { reserved = structuredClone(f.saves.at(-1)!); throw new Error("timeout"); });
    const first = await startGuardian(f.home, config, f.resolver, f.io); await first.tick(); await first.endpointTick("notification");
    expect(reserved.notification).toMatchObject({ calls: 1, failures: 1, nextAt: 12000, status: "failed" });
    expect(reserved.notification.lastEventId).toBe(first.state.evidence[0]?.id);
    // Simulate abrupt termination after the durable reservation, without a final shutdown save.
    f.io.load = async () => reserved;
    const second = await startGuardian(f.home, config, f.resolver, f.io);
    f.identity(undefined); f.time(11000); await second.tick(); await second.endpointTick("notification");
    expect(f.io.post).toHaveBeenCalledTimes(1); expect(second.state.notification.nextAt).toBe(12000);
    f.time(13000); await second.endpointTick("notification");
    expect(second.state.notification.status).toBe("exhausted"); expect(f.io.post).toHaveBeenCalledTimes(1);
  });
  it("fails closed on corrupt/legacy state and target, endpoint, owner or config mismatches without saving", async () => {
    const f = fixture(), first = await startGuardian(f.home, f.config, f.resolver, f.io); await first.tick();
    const prior = structuredClone(f.saves.at(-1)!); f.io.load = async () => prior;
    f.saves.length = 0;
    for (const config of [{ ...f.config, target: { ...f.config.target, creationIdentity: "different" } },
      { ...f.config, intervalMs: 1000 }, { ...f.config, notification: { enabled: true, endpoint: "http://127.0.0.1/other" } }]) {
      await expect(startGuardian(f.home, config, f.resolver, f.io)).rejects.toThrow("mismatch");
    }
    saveSessionExtensions(f.home, "owner", { enabled: { stalledJobAlerts: true } }, () => "new-owner");
    await expect(startGuardian(f.home, f.config, () => "new-owner", f.io)).rejects.toThrow("mismatch");
    saveSessionExtensions(f.home, "owner", { enabled: { stalledJobAlerts: true } }, f.resolver);
    for (const value of [{ version: "bridge-guardian.v1" }, { ...prior, notification: { ...prior.notification, calls: -1 } },
      { ...prior, lastObservation: "heartbeat_missing" }, { ...prior, extra: "unknown" }]) {
      f.io.load = async () => value; await expect(startGuardian(f.home, f.config, f.resolver, f.io)).rejects.toThrow();
    }
    f.io.load = async () => { throw new Error("unreadable"); };
    await expect(startGuardian(f.home, f.config, f.resolver, f.io)).rejects.toThrow("unreadable");
    expect(f.saves).toHaveLength(0);
  });
  it("locks one writer exclusively, preserves foreign/stale locks, and releases after errors", async () => {
    const f = fixture(), lock = `${f.config.statePath}.lock`, entered = vi.fn();
    await withGuardianStateLock(f.config.statePath, async () => {
      await expect(withGuardianStateLock(f.config.statePath, entered)).rejects.toMatchObject({ code: "EEXIST" });
    });
    expect(entered).not.toHaveBeenCalled(); expect(existsSync(lock)).toBe(false);
    await expect(withGuardianStateLock(f.config.statePath, async () => { throw new Error("failed"); })).rejects.toThrow("failed");
    expect(existsSync(lock)).toBe(false);
    writeFileSync(lock, "old-lock");
    await expect(withGuardianStateLock(f.config.statePath, entered)).rejects.toMatchObject({ code: "EEXIST" });
    expect(readFileSync(lock, "utf8")).toBe("old-lock"); unlinkSync(lock);
    await withGuardianStateLock(f.config.statePath, async () => { unlinkSync(lock); writeFileSync(lock, "foreign-replacement"); });
    expect(readFileSync(lock, "utf8")).toBe("foreign-replacement");
  });
  it("does not overwrite corrupt or oversized runtime state", async () => {
    const f = fixture(), io = guardianIO(f.home, { agent: "codex", nativeSessionId: "native" });
    expect(await io.load(f.config.statePath)).toBeNull();
    for (const raw of ["not-json", "x".repeat(262145)]) {
      writeFileSync(f.config.statePath, raw);
      await expect(startGuardian(f.home, f.config, f.resolver, { ...f.io, load: io.load })).rejects.toThrow();
      expect(readFileSync(f.config.statePath, "utf8")).toBe(raw);
    }
  });
  it("keeps run-loop heartbeat moving with all three endpoints held open", async () => {
    const f = fixture(); f.identity(null);
    let release!: () => void, allEntered!: () => void, tick2!: () => void;
    const blocked = new Promise<void>(r => { release = r; }), entered = new Promise<void>(r => { allEntered = r; });
    const heartbeat2 = new Promise<void>(r => { tick2 = r; });
    let count = 0; const wake: (() => void)[] = [];
    f.io.post = vi.fn(async () => { if (++count === 3) allEntered(); await blocked; return "{}"; });
    f.io.sleep = async (_ms, signal) => new Promise<void>(r => { wake.push(r); signal.addEventListener("abort", () => r(), { once: true }); if (signal.aborted) r(); });
    const save = f.io.save; f.io.save = async (path, state) => { await save(path, state); if (state.ticks === 2) tick2(); };
    const ep = { enabled: true, endpoint: "http://127.0.0.1/observe" };
    const w = await startGuardian(f.home, { ...f.config, maxTicks: 3, intervalMs: 1000, modelConsent: true,
      model: { ...ep, modelId: "chosen-model" }, dsh: ep, notification: ep }, f.resolver, f.io);
    const abort = new AbortController(), running = w.run(abort.signal); await entered;
    f.time(11000); wake.shift()!(); await heartbeat2;
    expect(f.saves.at(-1)?.heartbeatAt).toBe(11000); expect(f.saves.at(-1)?.ticks).toBe(2);
    expect(count).toBe(3); abort.abort(); release(); await running;
    expect(w.state.stopped).toBe(true);
  });
  it("does not send if durable reservation fails", async () => {
    const f = fixture(); f.identity(null);
    const w = await startGuardian(f.home, { ...f.config, notification: { enabled: true, endpoint: "http://127.0.0.1/notify" } }, f.resolver, f.io);
    await w.tick(); f.io.save = async () => { throw new Error("disk failure"); };
    await expect(w.endpointTick("notification")).rejects.toThrow("storage failed");
    expect(f.io.post).not.toHaveBeenCalled(); expect(w.state.stopped).toBe(true);
  });
  it("runtime transport enforces the configured deadline without a real endpoint", async () => {
    const f = fixture(), io = guardianIO(f.home, { agent: "codex", nativeSessionId: "native" });
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init: RequestInit) => new Promise<Response>((_resolve, reject) => {
      init.signal!.addEventListener("abort", () => reject(new Error("deadline")), { once: true });
    })));
    await expect(io.post("http://127.0.0.1/notify", {}, 100)).rejects.toThrow("deadline");
  });
  it("CLI locks before admission and preserves prior scope on admission failure", async () => {
    const f = fixture(), configPath = join(f.home, "guardian-config.json"), lock = `${f.config.statePath}.lock`;
    writeFileSync(configPath, JSON.stringify(f.config)); writeFileSync(f.config.statePath, "preserve-old-scope");
    const connect = vi.spyOn(BridgeClient, "connect").mockImplementation(async () => {
      expect(existsSync(lock)).toBe(true); throw new Error("fake broker offline");
    });
    await expect(guardianRunCommand(f.home, configPath, new AbortController().signal)).rejects.toThrow("fake broker offline");
    expect(existsSync(lock)).toBe(false); expect(readFileSync(f.config.statePath, "utf8")).toBe("preserve-old-scope");
    writeFileSync(lock, "existing-owner"); connect.mockClear();
    await expect(guardianRunCommand(f.home, configPath, new AbortController().signal)).rejects.toMatchObject({ code: "EEXIST" });
    expect(connect).not.toHaveBeenCalled(); expect(readFileSync(lock, "utf8")).toBe("existing-owner");
  });
});
