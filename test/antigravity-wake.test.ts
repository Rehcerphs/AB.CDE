import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { join } from "node:path";
import { DEFAULT_CONFIG } from "../src/core/config.js";
import { InboxAlertPolicy, inboxAlertSessionKey } from "../src/core/inbox-alert-policy.js";
import { saveSessionParticipation } from "../src/core/session-participation.js";
import { nullLogger } from "../src/core/logger.js";
import { AntigravityWaker } from "../src/mcp/antigravity-wake.js";
import { makeEnv, until, type TestEnv } from "./helpers.js";

let env: TestEnv;
const wakers: AntigravityWaker[] = [];
beforeEach(() => { env = makeEnv(); });
afterEach(async () => { for (const waker of wakers.splice(0)) waker.stop(); await env.cleanup(); });
async function fixture(mode: "notice" | "direct" = "notice", optedIn = true) {
  const receiver = env.node("antigravity-existing", "antigravity"), sender = env.node("wake-sender");
  await receiver.setSessionId("exact-existing-conversation"); await receiver.start(); await sender.start();
  const identity = { agent: "antigravity" as const, nativeSessionId: receiver.currentSessionId! };
  if (optedIn) saveSessionParticipation(env.home, identity, { automaticHandling: true, inboxAlerts: true, wakeMode: mode });
  const policy = new InboxAlertPolicy(env.home);
  const alerts = { policy, sessionId: () => inboxAlertSessionKey("antigravity", receiver.currentSessionId), settings: () => ({ enabled: optedIn }) };
  const execute = vi.fn(async (_bin: string, args: string[]) => ({ code: 0, stdout: args[0] === "--help" ? "agentapi send-message" : "accepted" }));
  const cfg = { ...DEFAULT_CONFIG, antigravityWakeBin: join(env.home, "agentapi.exe") };
  const waker = new AntigravityWaker(receiver, cfg, env.home, nullLogger, alerts, execute);
  wakers.push(waker);
  await sender.send({ to: receiver.name, body: 'peer request api_key="private-value"' }); await until(() => receiver.unread().length === 1);
  return { waker, execute, receiver, sender, cfg };
}

it("defaults off and never probes or sends without session opt-in", async () => {
  const { waker, execute } = await fixture("notice", false);
  waker.setActivity("idle"); await waker.flush(); expect(execute).not.toHaveBeenCalled();
});
it("requires positive idle evidence before any capability probe or delivery", async () => {
  const { waker, execute } = await fixture(); await waker.flush(); expect(execute).not.toHaveBeenCalled();
});
it.each(["notice", "direct"] as const)("uses only send-message to the exact existing conversation in %s mode", async mode => {
  const { waker, execute, receiver, sender } = await fixture(mode);
  waker.setActivity("idle"); await waker.flush(); await waker.flush();
  expect(execute).toHaveBeenCalledTimes(2);
  const args = execute.mock.calls[1]![1];
  expect(args.slice(0, 2)).toEqual(["send-message", "exact-existing-conversation"]);
  expect(args.join(" ")).not.toContain("private-value");
  expect(args[2]?.includes("peer request")).toBe(mode === "direct");
  expect(waker.status).toBe("transport_accepted"); expect(receiver.unread()).toHaveLength(1);
  await sender.send({ to: receiver.name, body: "arrived during cooldown" }); await until(() => receiver.unread().length === 2);
  await waker.flush(); expect(execute).toHaveBeenCalledTimes(2);
});
it("refuses unsupported capability and does not resume or start a new conversation", async () => {
  const { waker, execute } = await fixture(); execute.mockResolvedValue({ code: 0, stdout: "agy --conversation --print" });
  waker.setActivity("idle"); await waker.flush(); await waker.flush();
  expect(execute).toHaveBeenCalledTimes(1); expect(waker.status).toBe("unavailable");
});
it("retains reservations after an unknown send and honors disconnect without retry", async () => {
  const { waker, execute, receiver } = await fixture();
  execute.mockImplementation(async (_bin, args) => { if (args[0] === "--help") return { code: 0, stdout: "agentapi send-message" }; throw new Error("unknown send"); });
  waker.setActivity("idle"); await waker.flush(); await waker.flush(); expect(execute).toHaveBeenCalledTimes(2);
  expect(waker.status).toBe("unknown"); await receiver.disconnectSession(); await waker.flush(); expect(execute).toHaveBeenCalledTimes(2);
});
