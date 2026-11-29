import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { startUi } from "../src/cli/ui.js";
import { nullLogger } from "../src/core/logger.js";
import { makeEnv, until, type TestEnv } from "./helpers.js";

let env: TestEnv;
let ui: Awaited<ReturnType<typeof startUi>>;
let base: string;
let cookie: string;

beforeEach(async () => {
  env = makeEnv();
  ui = await startUi({ home: env.home, pipe: env.pipe, port: 0, log: nullLogger, embeddedCompatibility: true });
  const first = await fetch(ui.url, { redirect: "manual" });
  cookie = String(first.headers.get("set-cookie")).split(";")[0]!;
  base = ui.url.replace(/\/\?t=.*$/, "");
});
afterEach(async () => { await ui.close(); await env.cleanup(); });

describe("optional local tools on the existing dashboard", () => {
  it("requires the dashboard session and defaults all features off", async () => {
    expect((await fetch(`${base}/api/extensions/settings`)).status).toBe(403);
    const response = await fetch(`${base}/api/extensions/settings`, { headers: { cookie } });
    expect(response.status).toBe(200);
    const settings = await response.json();
    expect(Object.keys(settings.enabled)).toHaveLength(11);
    expect(Object.values(settings.enabled).every(value => value === false)).toBe(true);
    expect(response.headers.get("cache-control")).toBe("no-store");
  });

  it("persists an explicit toggle and rejects foreign-origin changes", async () => {
    const headers = { cookie, "content-type": "application/json", "x-agent-bridge": "1" };
    const data = JSON.stringify({ enabled: { hardwareStatus: true } });
    const denied = await fetch(`${base}/api/extensions/settings`, {
      method: "POST", headers: { ...headers, origin: "https://example.com" }, body: data,
    });
    expect(denied.status).toBe(403);
    const saved = await fetch(`${base}/api/extensions/settings`, {
      method: "POST", headers: { ...headers, origin: base }, body: data,
    });
    expect(saved.status).toBe(200);
    expect((await saved.json()).enabled.hardwareStatus).toBe(true);
    const current = await fetch(`${base}/api/extensions/settings`, { headers: { cookie } });
    expect((await current.json()).enabled.hardwareStatus).toBe(true);
  });

  it("rejects writes without the dashboard request header", async () => {
    const response = await fetch(`${base}/api/extensions/settings`, {
      method: "POST", headers: { cookie, "content-type": "application/json" },
      body: JSON.stringify({ enabled: { dsh: true } }),
    });
    expect(response.status).toBe(403);
  });

  it("binds explicit grants to exact live peer registrations", async () => {
    const peer = env.node("extension-session");
    await peer.start();
    const headers = { cookie, "content-type": "application/json", "x-agent-bridge": "1" };
    const sessionUrl = `${base}/api/extensions/sessions/${encodeURIComponent(peer.id)}`;
    const initial = await fetch(sessionUrl, { headers });
    expect(initial.status).toBe(200);
    expect(Object.values((await initial.json()).enabled).every(value => value === false)).toBe(true);
    await fetch(`${base}/api/extensions/settings`, { method: "POST", headers,
      body: JSON.stringify({ enabled: { hardwareStatus: true } }) });
    const action = () => fetch(`${base}/api/extensions/action`, { method: "POST", headers,
      body: JSON.stringify({ operation: "hardware.read", sessionId: peer.id }) });
    expect((await action()).status).toBe(403);
    expect((await fetch(sessionUrl, { method: "POST", headers,
      body: JSON.stringify({ enabled: { hardwareStatus: true } }) })).status).toBe(200);
    expect((await action()).status).toBe(200);
    const other = env.node("other-extension-session"); await other.start();
    expect((await fetch(`${base}/api/extensions/action`, { method: "POST", headers,
      body: JSON.stringify({ operation: "hardware.read", sessionId: other.id }) })).status).toBe(403);
    await peer.stop();
    expect((await action()).status).toBe(403);
  });

  it("disconnects one native session, preserves the shared broker, and reconnects only explicitly", async () => {
    const owner = env.node("disconnect-owner", "codex"), sibling = env.node("disconnect-sibling", "codex");
    await owner.setSessionId("native-owner"); await sibling.setSessionId("native-sibling");
    await owner.start(); await sibling.start();
    const headers = { cookie, "content-type": "application/json", "x-agent-bridge": "1" };
    const path = `${base}/api/extensions/participation`;
    const post = (body: unknown) => fetch(path, { method: "POST", headers, body: JSON.stringify(body) });
    const initial = await (await fetch(path, { headers })).json();
    expect(initial.sessions.find((s: any) => s.peerId === owner.id)).toMatchObject({ acceptingJobs: false, automaticHandling: false, inboxAlerts: false });
    expect((await post({ peerId: owner.id, action: "options", options: { inboxAlerts: true } })).status).toBe(200);
    expect((await post({ peerId: owner.id, action: "disconnect" })).status).toBe(200);
    await until(() => !owner.isConnected);
    expect(sibling.isConnected).toBe(true);
    expect((await sibling.peers()).some(p => p.id === owner.id)).toBe(false);
    await expect(owner.start()).rejects.toThrow("disconnected");
    const remembered = await (await fetch(path, { headers })).json();
    expect(remembered.sessions.find((s: any) => s.nativeSessionId === "native-owner")).toMatchObject({ peerId: null, connected: false, inboxAlerts: false });
    expect((await post({ action: "reconnect", agent: "codex", nativeSessionId: "invented" })).status).toBe(403);
    const reconnect = await post({ action: "reconnect", agent: "codex", nativeSessionId: "native-owner" });
    expect(await reconnect.json()).toMatchObject({ connected: true, requiresHostAction: true });
    expect(owner.isConnected).toBe(false);
    await owner.start();
    expect(owner.isConnected).toBe(true); expect(sibling.isConnected).toBe(true);
  });

  it("stores an explicit Antigravity transport without claiming live verification or executing it", async () => {
    const headers = { cookie, "content-type": "application/json", "x-agent-bridge": "1" };
    const path = `${base}/api/extensions/participation`;
    const invalid = await fetch(path, { method: "POST", headers,
      body: JSON.stringify({ action: "configure-antigravity-waker", bin: "agy" }) });
    expect(invalid.status).toBe(400);
    const bin = `${env.home}/agentapi.exe`;
    const saved = await fetch(path, { method: "POST", headers,
      body: JSON.stringify({ action: "configure-antigravity-waker", bin }) });
    expect(await saved.json()).toMatchObject({ saved: true, liveVerified: false });
    const current = await (await fetch(path, { headers })).json();
    expect(current.antigravityWake).toMatchObject({ bin, liveVerified: false });
  });
});
