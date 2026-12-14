import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "node:http";
import { once } from "node:events";
import { DEFAULT_EXTENSION_SETTINGS, readExtensionSettings, saveExtensionSettings } from "../src/extensions/config.js";
import { handleExtensionRequest } from "../src/extensions/http.js";
import { revokeSessionExtensions, saveSessionExtensions, sessionExtensionEnabled } from "../src/extensions/sessions.js";
import { extensionDispatchPreflight } from "../src/extensions/dispatch.js";
import type { UsageProbe } from "../src/core/usage.js";
import { startWindowsJobScope } from "../src/core/windows-job-scope.js";
vi.mock("../src/core/windows-job-scope.js", () => ({ startWindowsJobScope: vi.fn() }));

let home: string;
const live = new Map<string, string>();
const resolveSession = (id: string) => live.get(id) ?? null;
const request = (path: string, method = "GET", body?: unknown) => handleExtensionRequest({ home, path, method, body, resolveSession });
const action = (operation: string, fields: Record<string, unknown> = {}, sessionId = "session-1") =>
  request("/api/extensions/action", "POST", { operation, sessionId, ...fields });
function enable(...features: (keyof typeof DEFAULT_EXTENSION_SETTINGS.enabled)[]) {
  const enabled = Object.fromEntries(features.map(k => [k, true]));
  saveExtensionSettings(home, { enabled });
  saveSessionExtensions(home, "session-1", { enabled }, resolveSession);
}
beforeEach(() => { home = mkdtempSync(join(tmpdir(), "bridge-ext-")); live.clear(); live.set("session-1", "registration-1"); });
afterEach(() => { revokeSessionExtensions(home, "session-1"); rmSync(home, { recursive: true, force: true }); });

describe("extension settings and session authorization", () => {
  it("defaults all eleven flags off and preserves unrelated config and extension options", async () => {
    expect(Object.values(readExtensionSettings(home).enabled)).toEqual(Array(11).fill(false));
    writeFileSync(join(home, "config.json"), JSON.stringify({ name: "keep", extensions: { futureOption: 42 } }));
    const saved = await request("/api/extensions/settings", "POST", { enabled: { hardwareStatus: true } });
    expect(saved?.body).toEqual(readExtensionSettings(home));
    expect(JSON.parse(readFileSync(join(home, "config.json"), "utf8"))).toMatchObject({ name: "keep", extensions: { futureOption: 42 } });
    expect((await action("hardware.read"))?.status).toBe(403);
    expect((await request("/api/extensions/settings", "POST", { enabled: { hardwareStatus: "true" } }))?.status).toBe(400);
    expect((await request("/api/extensions/settings", "POST", { enabled: { invented: true } }))?.status).toBe(400);
  });
  it("requires explicit known session opt-in; replacement resets omitted flags and incarnation changes revoke", async () => {
    saveExtensionSettings(home, { enabled: { hardwareStatus: true } });
    expect((await request("/api/extensions/sessions/missing", "POST", { enabled: { hardwareStatus: true } }))?.status).toBe(403);
    expect((await request("/api/extensions/sessions/session-1", "POST", { enabled: { hardwareStatus: "true" } }))?.status).toBe(400);
    expect((await request("/api/extensions/sessions/session-1", "POST", { enabled: { hardwareStatus: true } }))?.status).toBe(200);
    expect((await action("hardware.read"))?.status).toBe(200);
    live.set("session-1", "registration-2");
    expect((await action("hardware.read"))?.status).toBe(403);
    enable("hardwareStatus");
    await request("/api/extensions/sessions/session-1", "POST", { enabled: {} });
    expect((await action("hardware.read"))?.status).toBe(403);
    expect((await request("/api/extensions/sessions/%2e%2e%2fother"))?.status).toBe(400);
    expect((await request("/api/extensions/action", "POST", { operation: "hardware.read" }))?.status).toBe(400);
    expect(await handleExtensionRequest({ home, method: "POST", path: "/api/extensions/sessions/session-1", body: { enabled: {} } })).toMatchObject({ status: 403 });
  });
  it("reports operation schemas with session requirements and gates every feature", async () => {
    const status = (await request("/api/extensions/status"))?.body as any;
    for (const op of status.operations) {
      expect(op.inputSchema.required).toContain("sessionId");
      expect((await action(op.operation))?.status).toBe(403);
    }
    expect(await request("/api/unrelated")).toBeNull();
    expect((await request("/api/extensions/settings", "DELETE"))?.status).toBe(405);
  });
});

describe("local evidence and guards", () => {
  it("hashes scoped evidence, rejects escapes, excludes infrastructure grades, refuses duplicate reviews", async () => {
    enable("artifactVerification", "workerGrading");
    writeFileSync(join(home, "evidence.txt"), "verified");
    const evidence = { root: home, files: ["evidence.txt"] };
    expect((await action("artifact.hash", evidence))?.body).toMatchObject({ artifacts: [{ sha256: expect.stringMatching(/^[0-9a-f]{64}$/) }] });
    const outside = join(tmpdir(), `outside-${Date.now()}.txt`); writeFileSync(outside, "outside");
    try { expect((await action("artifact.hash", { root: home, files: [outside] }))?.status).toBe(422); }
    finally { rmSync(outside); }
    const review = { agent: "codex", domain: "typescript", reviewer: "reviewer", evidence };
    expect((await action("grade.record", { ...review, reviewId: "infra", outcome: "infrastructure" }))?.body).toMatchObject({ grade: null, reviewedSamples: 0 });
    expect((await action("grade.record", { ...review, reviewer: "Codex", reviewId: "pass", outcome: "pass" }))?.body).toMatchObject({ grade: null, reviewedSamples: 0, record: { included: false, reviewState: "pending_authority_verification" } });
    expect((await action("grade.record", { ...review, reviewId: "pass", outcome: "pass" }))?.status).toBe(422);
  });
  it("blocks stale/exhausted supplied observations and classifies inactivity deterministically", async () => {
    enable("budgetGuards", "stalledJobAlerts");
    const observation = { spent: 1, limit: 2, attempts: 1, maxAttempts: 2, observedAt: Date.now(), maxAgeMs: 10000 };
    expect((await action("budget.check", observation))?.body).toMatchObject({ allowed: true });
    expect((await action("budget.check", { ...observation, attempts: 2 }))?.body).toMatchObject({ allowed: false, reason: "attempts_exhausted" });
    expect((await action("budget.check", { ...observation, observedAt: 0 }))?.body).toMatchObject({ allowed: false, reason: "observation_stale" });
    expect((await action("inactivity.check", { lastActivityAt: 0, now: 10000, thresholdMs: 1000, processAlive: null }))?.body).toMatchObject({ state: "inactive", automaticRecovery: false });
    expect((await action("inactivity.check", { lastActivityAt: 0, now: 10, thresholdMs: 1000, processAlive: false }))?.body).toMatchObject({ state: "process_exited" });
  });
  it("retains stock preflight and enables additive budget enforcement only for opted-in sessions", async () => {
    const stock = vi.fn(async () => ({ type: "block" as const, reason: "read_failed" as const }));
    const probe = {} as UsageProbe;
    expect(await extensionDispatchPreflight(home, "session-1", resolveSession, probe, undefined, stock)).toMatchObject({ allowed: false });
    expect(stock).toHaveBeenCalledOnce();
    const allow = async () => ({ type: "allow" as const, reason: "read_failed" as const });
    saveExtensionSettings(home, { enabled: { budgetGuards: true } });
    expect(await extensionDispatchPreflight(home, "session-1", resolveSession, probe, undefined, allow)).toMatchObject({ allowed: true, reason: "session_not_opted_in" });
    enable("budgetGuards");
    expect(await extensionDispatchPreflight(home, "session-1", resolveSession, probe, undefined, allow)).toMatchObject({ allowed: false, reason: "budget_observation_required" });
  });
});

describe("bounded local execution", () => {
  it.skipIf(process.platform !== "win32")("establishes fake Windows ownership before command launch and cleans it up", async () => {
    enable("longCommands", "windowsContainment");
    const cleanup = vi.fn(async () => ({ stopped: [], remaining: [] })), detach = vi.fn();
    vi.mocked(startWindowsJobScope).mockResolvedValue({ cleanup, detach, guardian: {} as any });
    const start = await action("long-command.start", { executable: process.execPath, args: ["-e", "console.log('contained')"], cwd: home, timeoutMs: 5000 });
    expect(start?.body).toMatchObject({ containment: "windows_job_object" });
    const id = (start?.body as any).id;
    await vi.waitFor(async () => expect((await action("long-command.read", { id }))?.body).toMatchObject({ state: "completed" }), { timeout: 7000 });
    expect(cleanup).toHaveBeenCalledOnce(); expect(detach).toHaveBeenCalledOnce();
  });
  it("saves fake-command output and completion without inheriting secret environment", async () => {
    enable("longCommands"); process.env.BRIDGE_TEST_SECRET = "must-not-inherit";
    try {
      const start = await action("long-command.start", { executable: process.execPath, args: ["-e", "console.log(process.env.BRIDGE_TEST_SECRET || 'clean');console.error('stderr');"], cwd: home, timeoutMs: 5000 });
      expect(start?.status).toBe(200); const id = (start?.body as any).id;
      await vi.waitFor(async () => expect((await action("long-command.read", { id }))?.body).toMatchObject({ state: "completed", exitCode: 0 }), { timeout: 7000 });
      expect((await action("long-command.read", { id }))?.body).toMatchObject({ stdout: { text: "clean\n" }, stderr: { text: "stderr\n" } });
      live.set("session-2", "registration-2"); saveSessionExtensions(home, "session-2", { enabled: { longCommands: true } }, resolveSession);
      expect((await action("long-command.read", { id }, "session-2"))?.status).toBe(422);
    } finally { delete process.env.BRIDGE_TEST_SECRET; }
  });
  it("times out a fake command and persists a terminal receipt", async () => {
    enable("longCommands");
    const start = await action("long-command.start", { executable: process.execPath, args: ["-e", "setInterval(()=>{},1000)"], cwd: home, timeoutMs: 50 });
    const id = (start?.body as any).id;
    await vi.waitFor(async () => expect((await action("long-command.read", { id }))?.body).toMatchObject({ state: "timed_out" }), { timeout: 5000 });
  });
  it("uses only a fake loopback endpoint, bounds input, returns advice without authority", async () => {
    enable("localReasoner");
    const advice = { version: "bridge-advice.v1", observedFacts: [], inferences: [], missingEvidence: ["No process evidence"], urgency: "none", proposedAction: { kind: "inspect", reason: "Inspect output" } };
    const server = createServer((req, res) => { expect(req.url).toBe("/api/generate"); req.resume(); res.end(JSON.stringify({ response: JSON.stringify(advice) })); });
    server.listen(0, "127.0.0.1"); await once(server, "listening");
    try {
      const port = (server.address() as { port: number }).port;
      expect((await action("reasoner.advise", { port, model: "fake", prompt: "test" }))?.body).toEqual({ advisory: advice, grantsPermissions: false, executesActions: false });
      expect((await action("reasoner.advise", { port, model: "fake", prompt: "x".repeat(8193) }))?.status).toBe(400);
    } finally { await new Promise<void>((yes, no) => server.close(e => e ? no(e) : yes())); }
  });
  it("rejects secret input without reflecting plaintext", async () => {
    enable("sealedSecrets");
    const response = await action("secret.seal", { name: "../escape", value: "secret-do-not-echo" });
    expect(response?.status).toBe(400); expect(JSON.stringify(response)).not.toContain("secret-do-not-echo");
    expect(sessionExtensionEnabled(home, "session-1", "windowsContainment", resolveSession)).toBe(false);
  });
  it("fails closed without retry when a fake reasoner returns invalid advice or disappears", async () => {
    enable("localReasoner"); let calls = 0;
    const server = createServer((req, res) => { calls++; req.resume(); res.end(JSON.stringify({ response: '{"approved":true}' })); });
    server.listen(0, "127.0.0.1"); await once(server, "listening");
    const port = (server.address() as { port: number }).port;
    try {
      expect((await action("reasoner.advise", { port, model: "fake", prompt: "unknown outcome" }))?.status).toBe(422);
      expect(calls).toBe(1);
    } finally { await new Promise<void>((yes, no) => server.close(e => e ? no(e) : yes())); }
    expect((await action("reasoner.advise", { port, model: "fake", prompt: "missing endpoint" }))?.status).toBe(422);
    expect(calls).toBe(1);
  });
});
