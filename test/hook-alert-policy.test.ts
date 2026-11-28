import { afterEach, beforeEach, expect, it } from "vitest";
import { DEFAULT_CONFIG } from "../src/core/config.js";
import { InboxAlertPolicy, inboxAlertSessionKey } from "../src/core/inbox-alert-policy.js";
import { nullLogger } from "../src/core/logger.js";
import { WAKE_PROMPT } from "../src/mcp/codex-wake.js";
import { buildHookResponse } from "../src/mcp/hooks.js";
import type { ServerContext } from "../src/mcp/server.js";
import { makeEnv, until, type TestEnv } from "./helpers.js";

let env: TestEnv;
beforeEach(() => { env = makeEnv(); });
afterEach(async () => { await env.cleanup(); });

async function fixture(enabled: boolean) {
  const reader = env.node("hook-alert-reader", "codex", true), sender = env.node("hook-alert-sender");
  await reader.setSessionId("native-hook-alert"); await reader.start(); await sender.start();
  const policy = new InboxAlertPolicy(env.home);
  const alerts = { policy, sessionId: () => inboxAlertSessionKey("codex", reader.currentSessionId), settings: () => ({ enabled }) };
  const ctx: ServerContext = { agent: "codex", node: reader, cfg: { ...DEFAULT_CONFIG, lingerSec: 0 },
    home: env.home, log: nullLogger, cwd: () => env.home, channelActive: () => false, inboxAlerts: alerts };
  await sender.send({ to: reader.name, body: "bounded peer evidence" }); await until(() => reader.unread().length === 1);
  const call = (event: "UserPromptSubmit" | "PostToolUse" | "Stop" | "SessionStart", prompt?: string) =>
    buildHookResponse(ctx, { event, sessionId: "native-hook-alert", stopHookActive: false, prompt });
  return { reader, policy, alerts, ctx, call };
}

it("suppresses all hook inbox alerts when the session has not opted in", async () => {
  const { reader, call } = await fixture(false);
  const start = JSON.stringify(await call("SessionStart"));
  expect(start).not.toContain("unread peer"); expect(start).not.toContain("bounded peer evidence");
  for (const event of ["UserPromptSubmit", "PostToolUse", "Stop"] as const) expect(await call(event)).toEqual({});
  expect(reader.unread()).toHaveLength(1);
});

it("attaches a queued wake's reserved messages once without another alert reservation", async () => {
  const { reader, policy, alerts, ctx, call } = await fixture(true);
  expect(policy.reserve(alerts.sessionId(), reader.unread(), alerts.settings()).allowed).toBe(true);
  expect(JSON.stringify(await call("UserPromptSubmit", WAKE_PROMPT))).toContain("bounded peer evidence");
  expect(ctx.userTurn).toBe(false);
  expect(JSON.stringify(await call("PostToolUse"))).not.toContain("bounded peer evidence");
  expect(JSON.stringify(await call("Stop"))).not.toContain("bounded peer evidence");
  expect(policy.reserve(alerts.sessionId(), [{ id: "another", conversationId: "normal" }], alerts.settings())).toMatchObject({ allowed: false, reason: "cooldown" });
});
