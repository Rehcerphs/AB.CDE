import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { DEFAULT_CONFIG } from "../src/core/config.js";
import { InboxAlertPolicy, inboxAlertSessionKey } from "../src/core/inbox-alert-policy.js";
import { nullLogger } from "../src/core/logger.js";
import { channelPusher, type ServerContext } from "../src/mcp/server.js";
import { makeEnv, until, type TestEnv } from "./helpers.js";

let env: TestEnv;
beforeEach(() => { env = makeEnv(); });
afterEach(async () => { await env.cleanup(); });

it("requires session opt-in and does not retry failed channel notifications or bypass cooldown", async () => {
  const reader = env.node("alert-reader", "claude", true), sender = env.node("alert-sender");
  await reader.setSessionId("native-alert-reader"); await reader.start(); await sender.start();
  let enabled = false, now = 1_000_000;
  const policy = new InboxAlertPolicy(env.home, () => now);
  const alerts = { policy, sessionId: () => inboxAlertSessionKey("claude", reader.currentSessionId), settings: () => ({ enabled }) };
  const ctx: ServerContext = { agent: "claude", node: reader, home: env.home, cfg: DEFAULT_CONFIG,
    log: nullLogger, cwd: () => env.home, channelActive: () => true, inboxAlerts: alerts };
  const notify = vi.fn(async () => { throw new Error("unknown channel outcome"); });
  const push = channelPusher(ctx, () => true, notify);
  await sender.send({ to: reader.name, body: "first" }); await until(() => reader.unread().length === 1);
  const first = reader.unread()[0]!;
  await push(first); expect(notify).not.toHaveBeenCalled();
  enabled = true;
  await push(first); await push(first); expect(notify).toHaveBeenCalledTimes(1);
  expect(reader.unread()).toHaveLength(1);
  await sender.send({ to: reader.name, body: "second" }); await until(() => reader.unread().length === 2);
  const second = reader.unread().find(m => m.id !== first.id)!;
  await push(second); expect(notify).toHaveBeenCalledTimes(1);
  now += 300_000;
  await push(second); expect(notify).toHaveBeenCalledTimes(2);
  enabled = false;
  expect(policy.claimDelivery(alerts.sessionId(), [first.id], alerts.settings())).toEqual([]);
});
