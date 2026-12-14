import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { once } from "node:events";
import { serveUserWake, openUserWake, userWakePrefix } from "../src/mcp/antigravity-user-wake.js";
import { join } from "node:path";
import { DEFAULT_CONFIG } from "../src/core/config.js";
import { InboxAlertPolicy, inboxAlertSessionKey } from "../src/core/inbox-alert-policy.js";
import { saveSessionParticipation } from "../src/core/session-participation.js";
import { nullLogger } from "../src/core/logger.js";
import { AntigravityWaker, antigravityWakeCommand } from "../src/mcp/antigravity-wake.js";
import { makeEnv, until, type TestEnv } from "./helpers.js";

let env: TestEnv;
const wakers: AntigravityWaker[] = [];
beforeEach(() => { env = makeEnv(); });
afterEach(async () => { for (const waker of wakers.splice(0)) waker.stop(); await env.cleanup(); });
it("invokes the Windows App transport directly and rejects shell wrappers with extra commands", () => {
  const launcher = String.raw`C:\App\bin\agentapi.bat`;
  const executable = String.raw`C:\App Resources\bin\language_server.exe`;
  const args = ["send-message", "existing-conversation", "multi-line\nmail & text"];
  const contents = `@echo off\r\n"${executable}" agentapi %*\r\n`;
  expect(antigravityWakeCommand(launcher, args, "win32", () => contents)).toEqual({ bin: executable, args: ["agentapi", ...args] });
  expect(() => antigravityWakeCommand(launcher, args, "win32", () => contents + "echo extra")).toThrow("Unsupported");
});
async function fixture(mode: "notice" | "direct" = "notice", optedIn = true, id = "exact-existing-conversation") {
  const receiver = env.node("antigravity-existing", "antigravity"), sender = env.node("wake-sender");
  await receiver.setSessionId(id); await receiver.start(); await sender.start();
  const identity = { agent: "antigravity" as const, nativeSessionId: receiver.currentSessionId! };
  if (optedIn) saveSessionParticipation(env.home, identity, { automaticHandling: true, inboxAlerts: true, wakeMode: mode });
  const policy = new InboxAlertPolicy(env.home);
  const alerts = { policy, sessionId: () => inboxAlertSessionKey("antigravity", receiver.currentSessionId), settings: () => ({ enabled: optedIn }) };
  const execute = vi.fn(async (_bin: string, args: string[]) => ({ code: 0, stdout: args[0] === "--help" ? "agentapi send-message" : "accepted" }));
  const cfg = { ...DEFAULT_CONFIG, antigravityWakeBin: join(env.home, "agentapi.exe") };
  const waker = new AntigravityWaker(receiver, cfg, env.home, nullLogger, alerts, execute);
  wakers.push(waker);
  await sender.send({ to: receiver.name, body: 'peer request api_key="private-value"' }); await until(() => receiver.unread().length === 1);
  return { waker, execute, receiver, sender, cfg, alerts };
}

it("defaults off and never probes or sends without session opt-in", async () => {
  const { waker, execute } = await fixture("notice", false);
  waker.setActivity("idle"); await waker.flush(); expect(execute).not.toHaveBeenCalled();
});
it("requires positive idle evidence before any capability probe or delivery", async () => {
  const { waker, execute } = await fixture(); await waker.flush(); expect(execute).not.toHaveBeenCalled();
});
it.each(["notice", "direct"] as const)("checks and sends to the exact existing conversation in %s mode", async mode => {
  const { waker, execute, receiver, sender } = await fixture(mode);
  waker.setActivity("idle"); await waker.flush(); await waker.flush();
  expect(execute).toHaveBeenCalledTimes(3);
  expect(execute.mock.calls[1]![1]).toEqual(["get-conversation-metadata", "exact-existing-conversation"]);
  const args = execute.mock.calls[2]![1];
  expect(args.slice(0, 2)).toEqual(["send-message", "exact-existing-conversation"]);
  expect(args.join(" ")).not.toContain("private-value");
  expect(args[2]?.includes("peer request")).toBe(mode === "direct");
  expect(waker.status).toBe("transport_accepted"); expect(receiver.unread()).toHaveLength(1);
  await sender.send({ to: receiver.name, body: "arrived during cooldown" }); await until(() => receiver.unread().length === 2);
  await waker.flush(); expect(execute).toHaveBeenCalledTimes(3);
});
it("refuses unsupported capability and does not resume or start a new conversation", async () => {
  const { waker, execute } = await fixture(); execute.mockResolvedValue({ code: 0, stdout: "agy --conversation --print" });
  waker.setActivity("idle"); await waker.flush(); await waker.flush();
  expect(execute).toHaveBeenCalledTimes(1); expect(waker.status).toBe("unavailable");
});
it("retains reservations after an unknown send and honors disconnect without retry", async () => {
  const { waker, execute, receiver } = await fixture();
  execute.mockImplementation(async (_bin, args) => {
    if (args[0] === "send-message") throw new Error("unknown send");
    return { code: 0, stdout: "agentapi send-message" };
  });
  waker.setActivity("idle"); await waker.flush(); await waker.flush(); expect(execute).toHaveBeenCalledTimes(3);
  expect(waker.status).toBe("unknown"); await receiver.disconnectSession(); await waker.flush(); expect(execute).toHaveBeenCalledTimes(3);
});
it("does not reserve mail when the App context cannot reach the conversation", async () => {
  const { waker, execute, receiver, alerts } = await fixture();
  execute.mockResolvedValueOnce({ code: 0, stdout: "agentapi send-message" });
  execute.mockResolvedValueOnce({ code: 1, stdout: "ANTIGRAVITY_LS_ADDRESS is not set" });
  waker.setActivity("idle"); await waker.flush(); await waker.flush();
  expect(execute).toHaveBeenCalledTimes(2);
  expect(waker.status).toBe("unavailable");
  expect(alerts.policy.inspect(alerts.sessionId(), receiver.unread(), alerts.settings()).allowed).toBe(true);
});
it("does not send when stopped during the read-only target probe", async () => {
  const { waker, execute, receiver, alerts } = await fixture();
  execute.mockImplementation(async (_bin, args) => {
    if (args[0] === "get-conversation-metadata") waker.stop();
    return { code: 0, stdout: "agentapi send-message" };
  });
  waker.setActivity("idle"); await waker.flush();
  expect(execute).toHaveBeenCalledTimes(2);
  expect(alerts.policy.inspect(alerts.sessionId(), receiver.unread(), alerts.settings()).allowed).toBe(true);
});
it("does not wake for mail read during the App conversation probe", async () => {
  const { waker, execute, receiver, sender } = await fixture();
  execute.mockImplementationOnce(async () => ({ code: 0, stdout: "agentapi send-message" }));
  execute.mockImplementationOnce(async () => {
    receiver.markRead(receiver.unread().map(message => message.id));
    return { code: 0, stdout: "accepted" };
  });
  waker.setActivity("idle"); await waker.flush();
  expect(execute).toHaveBeenCalledTimes(2);
  await sender.send({ to: receiver.name, body: "Still unread" });
  await until(() => receiver.unread().length === 1);
  await waker.flush();
  expect(execute.mock.calls.map(([, args]) => args[0])).toEqual([
    "--help", "get-conversation-metadata", "get-conversation-metadata", "send-message",
  ]);
});

const session = "fa890000-1111-4000-8000-aabbccddeeff";
it("one Bridge send wakes only the selected App chat once and redacts direct mail", async () => {
  const { waker, cfg, execute, receiver } = await fixture("direct", true, session);
  cfg.antigravityUserWakeSession = session;
  const invoke = vi.fn(async (_args: string[]) => true);
  const server = serveUserWake(env.home, session, invoke);
  try {
    await once(server, "listening");
    waker.setActivity("idle");
    await waker.flush();
    await waker.flush();
    expect(execute).not.toHaveBeenCalled();
    expect(invoke.mock.calls.map(([args]) => args.slice(0,3))).toEqual([
      ["get-conversation-metadata", session], ["send-message", "--as-user", session],
    ]);
    const text = invoke.mock.calls[1]![0][3]!;
    expect(text.startsWith(userWakePrefix)).toBe(true);
    expect(text).toContain("peer request");
    expect(text).not.toContain("private-value");
    expect(waker.status).toBe("transport_accepted");
    expect(receiver.unread()).toHaveLength(1);
  } finally { server.close(); }
});
it("does not fall back, spend an alert or reach a different chat when the sidecar is missing", async () => {
  const { waker, cfg, execute, receiver, alerts } = await fixture("direct", true, session);
  cfg.antigravityUserWakeSession = session;
  const invoke = vi.fn(async (_args: string[]) => true);
  const server = serveUserWake(env.home, session.replace("fa89","1234"), invoke);
  try {
    await once(server,"listening");
    waker.setActivity("idle"); await waker.flush();
    expect(waker.status).toBe("unavailable");
    expect(invoke).not.toHaveBeenCalled();
    expect(execute).not.toHaveBeenCalled();
    expect(alerts.policy.inspect(alerts.sessionId(),receiver.unread(),alerts.settings()).allowed).toBe(true);
  } finally { server.close(); }
});
it("rechecks session consent at the App boundary", async () => {
  await fixture("direct",true,session);
  const invoke = vi.fn(async (_args: string[]) => true);
  const server = serveUserWake(env.home,session,invoke);
  try {
    await once(server,"listening");
    const relay = await openUserWake(env.home,session);
    saveSessionParticipation(env.home,{agent:"antigravity",nativeSessionId:session},{automaticHandling:false});
    await expect(relay.send("[agent-bridge] test")).rejects.toThrow();
    expect(invoke).toHaveBeenCalledTimes(1);
    relay.close();
  } finally { server.close(); }
});
import { pathToFileURL } from "node:url";
import { attachAppReceiver, selectWorkspace } from "../src/mcp/antigravity-app-receiver.js";
import { saveConfigValue } from "../src/core/config.js";

it("registers one exact App receiver and delivers one ordinary send without taking over a live chat", async () => {
  const sender = env.node("codex-fixture","codex");
  await sender.start();
  saveConfigValue(env.home, "antigravityWakeBin", join(env.home,"agentapi.exe"));
  saveConfigValue(env.home, "antigravityUserWakeSession", session.replace("fa89","1234"));
  saveConfigValue(env.home, "antigravityUserWakeSessions", [session]);
  const invoke = vi.fn(async (_args: string[]) => true);
  const server = serveUserWake(env.home,session,invoke);
  await once(server,"listening");
  const attach = () => attachAppReceiver(env.home,session,env.home,nullLogger);
  expect(await attach()).toBeUndefined();
  saveSessionParticipation(env.home,{agent:"antigravity",nativeSessionId:session},
    {automaticHandling:true,inboxAlerts:true,wakeMode:"direct"});
  const receiver = await attach();
  try {
    expect(receiver?.currentSessionId).toBe(session);
    expect(await attach()).toBeUndefined();
    expect(receiver?.isConnected).toBe(true);
    await sender.send({to:"*",body:"broadcast-never-inject"});
    await sender.send({to:"agy-"+session,body:"one-call-test"});
    await until(()=>invoke.mock.calls.some(([args])=>args[0]==="send-message"),6500);
    const sends = invoke.mock.calls.filter(([args])=>args[0]==="send-message");
    expect(sends).toHaveLength(1);
    expect(sends[0]![0][2]).toBe(session);
    expect(sends[0]![0][3]).toContain("one-call-test");
    expect(sends[0]![0][3]).not.toContain("broadcast-never-inject");
  } finally { await receiver?.stop(false); server.close(); }
});

it("requires an exact workspace pin for a multi-root conversation", () => {
  const one = join(env.home, "one"), two = join(env.home, "two");
  const folders = [pathToFileURL(one).href, pathToFileURL(two).href];
  expect(selectWorkspace(folders)).toBeUndefined();
  expect(selectWorkspace(folders, two)).toBe(two);
  expect(selectWorkspace(folders, env.home)).toBeUndefined();
  expect(selectWorkspace(folders, "one")).toBeUndefined();
  expect(selectWorkspace([folders[0]])).toBe(one);
});
