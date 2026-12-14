import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { BridgeNode } from "../src/core/node.js";
import { DEFAULT_CONFIG } from "../src/core/config.js";
import { nullLogger } from "../src/core/logger.js";
import { loadOrCreateToken } from "../src/core/token.js";
import { disconnectNativeSession, readSessionParticipation, reconnectNativeSession, saveSessionParticipation,
  sessionParticipationAllows } from "../src/core/session-participation.js";
import { MessageWaitStore } from "../src/mcp/message-wait.js";
import { buildHookResponse } from "../src/mcp/hooks.js";
import { runSessionStartHook } from "../src/cli/session-start-hook.js";
import type { ServerContext } from "../src/mcp/server.js";
import { makeEnv, until, type TestEnv } from "./helpers.js";

// This worktree has director-owned UI imports whose companion modules are not integrated yet.
// Broker lifecycle remains real; no dashboard is started by these offline participation tests.
vi.mock("../src/cli/dashboard.js", () => ({ readDashboardInfo: () => null }));

let env: TestEnv;
const identity = { agent: "codex" as const, nativeSessionId: "native-session-A" };
beforeEach(() => { env = makeEnv(); });
afterEach(async () => { vi.restoreAllMocks(); vi.unstubAllEnvs(); await env.cleanup(); });
const context = (node: BridgeNode): ServerContext => ({ agent: "codex", cfg: { ...DEFAULT_CONFIG }, node,
  home: env.home, log: nullLogger, cwd: () => env.home, channelActive: () => false });

it("keeps connectivity separate, optional choices off, native namespaces isolated and opt-out durable", () => {
  expect(readSessionParticipation(env.home, identity)).toEqual({ connected: true, acceptingJobs: false, automaticHandling: false, inboxAlerts: false });
  saveSessionParticipation(env.home, identity, { inboxAlerts: true });
  expect(readSessionParticipation(env.home, identity)).toMatchObject({ acceptingJobs: false, automaticHandling: false, inboxAlerts: true });
  disconnectNativeSession(env.home, identity);
  expect(sessionParticipationAllows(env.home, identity)).toBe(false);
  saveSessionParticipation(env.home, identity, { automaticHandling: true });
  expect(sessionParticipationAllows(env.home, identity, "automaticHandling")).toBe(false);
  expect(sessionParticipationAllows(env.home, { ...identity, agent: "claude" })).toBe(true);
  expect(sessionParticipationAllows(env.home, { ...identity, nativeSessionId: "other-native" }, "inboxAlerts")).toBe(false);
  expect(sessionParticipationAllows(env.home, null)).toBe(false);
  expect(sessionParticipationAllows(env.home, identity, "constructor" as any)).toBe(false);
  expect(() => saveSessionParticipation(env.home, identity, { connected: true } as any)).toThrow();
  expect(() => saveSessionParticipation(env.home, identity, { acceptingJobs: "yes" } as any)).toThrow();
  reconnectNativeSession(env.home, identity);
  expect(readSessionParticipation(env.home, identity)).toEqual({ connected: true, acceptingJobs: false, automaticHandling: false, inboxAlerts: false });
});

it("fails closed on corrupt consent instead of recovering an older opt-in", () => {
  disconnectNativeSession(env.home, identity);
  const dir = join(env.home, "session-participation"), file = readdirSync(dir).find(f => f.endsWith(".json"))!;
  writeFileSync(join(dir, file), "broken");
  expect(sessionParticipationAllows(env.home, identity)).toBe(false);
  reconnectNativeSession(env.home, identity);
  expect(sessionParticipationAllows(env.home, identity)).toBe(true);
});

it("disconnects only its registration, cancels exact waits, preserves the elected broker and explicitly reconnects", async () => {
  const me = env.node("owner", "codex"), other = env.node("other", "codex");
  await me.setSessionId(identity.nativeSessionId); await me.start();
  await other.setSessionId("native-session-B"); await other.start();
  const waits = new MessageWaitStore(env.home);
  waits.attach(me);
  const mine = waits.save(me, {}, "notify"), theirs = waits.save(other, {}, "notify");
  const blocking = me.waitForMessage(60000);
  await me.disconnectSession();
  expect(await blocking).toBeNull();
  expect(me.isBroker).toBe(true); expect(other.isConnected).toBe(true);
  await expect.poll(async () => (await other.peers()).some(p => p.id === me.id)).toBe(false);
  expect(waits.pending(other).map(w => w.id)).toEqual([theirs.id]);
  expect(() => waits.get(me, mine.id)).toThrow();
  await expect(me.ensureConnected()).rejects.toThrow(/explicit.*disconnect/i);
  await expect(me.reclaim()).rejects.toThrow(/explicit.*disconnect/i);
  await expect(me.setSessionId("not-the-native-session")).rejects.toThrow(/disconnected/i);
  expect(me.unread()).toEqual([]);
  const delivery = vi.fn(); me.on("message", delivery);
  me.deliverLocal({ id: "local-while-disconnected" } as any);
  expect(delivery).not.toHaveBeenCalled(); expect(me.get("local-while-disconnected")).toBeUndefined();
  await me.reconnectSession({ acceptingJobs: true });
  expect(readSessionParticipation(env.home, identity)).toEqual({ connected: true, acceptingJobs: true, automaticHandling: false, inboxAlerts: false });
  expect(me.isConnected).toBe(true);
  waits.save(me, {}, "notify");
  await other.send({ to: me.name, body: "after explicit reconnect" });
  await expect.poll(() => me.unread().map(m => m.body)).toContain("after explicit reconnect");
  expect(me.isNotificationAwaited(me.unread().find(m => m.body === "after explicit reconnect")!)).toBe(true);
});

it("blocks startup of a fresh node with the same attested native identity after disconnect", async () => {
  disconnectNativeSession(env.home, identity);
  const node = new BridgeNode({ nativeSessionId: identity.nativeSessionId, agent: "codex", name: "new-process", cwd: env.home,
    pipePath: env.pipe, dbPath: env.db, token: loadOrCreateToken(env.home), autoWake: true, log: nullLogger });
  try { await expect(node.start()).rejects.toThrow(/disconnected/i); expect(node.isConnected).toBe(false); }
  finally { await node.stop(); }
});

it("offline hooks neither prepare nor enroll an opted-out session, and retire its anonymous bootstrap", async () => {
  const me = env.node("bootstrap", "codex"), peer = env.node("other", "codex");
  await me.start(); await peer.start();
  disconnectNativeSession(env.home, identity);
  const prepare = vi.fn(async () => {}), ensure = vi.spyOn(me, "ensureConnected");
  expect(await buildHookResponse(context(me), { event: "UserPromptSubmit", sessionId: identity.nativeSessionId, stopHookActive: false, prepare })).toEqual({});
  expect(prepare).not.toHaveBeenCalled(); expect(ensure).not.toHaveBeenCalled();
  expect(me.currentSessionId).toBe(identity.nativeSessionId); expect(me.isConnected).toBe(false);
  await expect.poll(async () => (await peer.peers()).some(p => p.id === me.id)).toBe(false);
  expect(await buildHookResponse(context(me), { event: "Stop", sessionId: identity.nativeSessionId, stopHookActive: false })).toEqual({});
});

it("a stale opted-out hook cannot disconnect a different known native session", async () => {
  const me = env.node("current", "codex");
  await me.setSessionId("native-current"); await me.start();
  disconnectNativeSession(env.home, identity);
  expect(await buildHookResponse(context(me), { event: "UserPromptSubmit", sessionId: identity.nativeSessionId, stopHookActive: false })).toEqual({});
  expect(me.isConnected).toBe(true); expect(me.currentSessionId).toBe("native-current");
});

it("suppresses delivery if disconnect arrives while a hook is preparing", async () => {
  const me = env.node("hooking", "codex"), peer = env.node("sender", "claude");
  await me.setSessionId(identity.nativeSessionId); await me.start(); await peer.start();
  await peer.send({ to: me.name, body: "must not inject" }); await until(() => me.unread().length === 1);
  expect(await buildHookResponse(context(me), { event: "UserPromptSubmit", sessionId: identity.nativeSessionId, stopHookActive: false,
    prepare: async () => { await me.disconnectSession(); } })).toEqual({});
  expect(me.unread()).toEqual([]);
});

it("SessionStart command hook exits silently before credentials or broker discovery for opt-out", async () => {
  vi.stubEnv("AGENT_BRIDGE_HOME", env.home);
  disconnectNativeSession(env.home, { agent: "claude", nativeSessionId: "claude-opt-out" });
  const out = vi.fn();
  expect(await runSessionStartHook(nullLogger, out, async () => JSON.stringify({ session_id: "claude-opt-out", cwd: env.home }))).toBe(0);
  expect(out).not.toHaveBeenCalled();
});
