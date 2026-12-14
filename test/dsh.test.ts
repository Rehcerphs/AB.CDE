import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { chmodSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { assertDshControlEnabled, assertDshEnabled, delegateToDsh, parseDshResult } from "../src/core/dsh.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { registerTools, type ServerContext } from "../src/mcp/server.js";
import { createLogger } from "../src/core/logger.js";
import { DEFAULT_CONFIG } from "../src/core/config.js";
import { AGENT_KINDS, CODING_AGENTS } from "../src/core/protocol.js";
import { DELEGATION_TARGETS, supportsAsk } from "../src/mcp/targets.js";
import { parseInstallerArgs, planFor, runInstaller } from "../src/cli/installer.js";
import { describeModels } from "../src/core/models.js";
import { readUsage } from "../src/core/usage.js";
import { makeEnv, type TestEnv } from "./helpers.js";
import { saveExtensionSettings } from "../src/extensions/config.js";
import { saveSessionExtensions } from "../src/extensions/sessions.js";
import { assertDshContainmentConsent, holdDshContainmentFollowUps } from "../src/extensions/dsh-containment.js";

describe("DSH isolated headless adapter", () => {
  let home: string, bin: string, record: string;
  let session: string, incarnation: string, env: TestEnv;
  beforeEach(async () => {
    env = makeEnv(); home = env.home;
    const owner = env.node("dsh-origin"); await owner.start();
    session = owner.id;
    const peer = (await owner.peers()).find(p => p.id === session)!;
    incarnation = JSON.stringify([peer.id, peer.startedAt, peer.sessionId]);
    record = join(home, "calls.jsonl");
    const script = join(home, "fake-dsh.mjs");
    writeFileSync(script, `#!/usr/bin/env node
import fs from 'node:fs';
let prompt = ''; for await (const chunk of process.stdin) prompt += chunk;
fs.appendFileSync(process.env.FAKE_DSH_RECORD, JSON.stringify({args:process.argv.slice(2),cwd:process.cwd(),permission:process.env.DSH_PERMISSION_MODE,prompt})+'\\n');
const id = /bridge_run_id must be "([^"]+)"/.exec(prompt)[1];
if (process.env.FAKE_DSH_EXIT) process.exit(7);
if (process.env.FAKE_DSH_BAD) process.stdout.write('invalid');
else process.stdout.write(JSON.stringify({bridge_run_id:id,status:process.env.FAKE_DSH_STATUS||'completed',text:'fake task result'}));
`);
    if (process.platform === "win32") {
      bin = join(home, "dsh.cmd");
      writeFileSync(bin, '@echo off\r\n"%~dp0%\\fake-dsh.mjs" %*\r\n');
    } else { bin = script; chmodSync(script, 0o700); }
    vi.stubEnv("AGENT_BRIDGE_HOME", home);
    vi.stubEnv("DSH_HOME", join(home, "dsh-home"));
    vi.stubEnv("DSH_PERMISSION_MODE", "read-only");
    vi.stubEnv("AGENT_BRIDGE_DELEGATE_DEPTH", "0");
    for (const name of ["FAKE_DSH_BAD", "FAKE_DSH_EXIT", "FAKE_DSH_STATUS"]) vi.stubEnv(name, "");
  });
  afterEach(async () => { vi.unstubAllEnvs(); await env.cleanup(); });
  function enable(sessions: Record<string, boolean> = { [session]: true }, global = true) {
    saveExtensionSettings(home, { enabled: { dsh: global } });
    saveSessionExtensions(home, session, { enabled: { dsh: sessions[session] === true } }, id => id === session ? incarnation : null);
  }
  function request() { return { home, originSessionId: session, bin, prompt: "inspect this workspace", cwd: home, timeoutSec: 5,
    extraEnv: { FAKE_DSH_RECORD: record }, log: createLogger({home,component:"dsh-test",consoleLevel:"silent",fileLevel:"silent"}) }; }
  function calls() { return readFileSync(record, "utf8").trim().split("\n").map(s => JSON.parse(s)); }

  it("defaults disabled and never starts the CLI", async () => {
    await expect(delegateToDsh(request())).rejects.toThrow("globally disabled");
    expect(existsSync(record)).toBe(false);
  });
  it("requires separate live containment consent and never treats availability as a run request", async () => {
    enable();
    await assertDshContainmentConsent(home, undefined, false, "win32");
    await expect(assertDshContainmentConsent(home, session, true, "linux")).rejects.toThrow("requires Windows");
    await expect(assertDshContainmentConsent(home, session, true, "win32")).rejects.toThrow("exact live session");
    saveExtensionSettings(home, { enabled: { windowsContainment: true } });
    await expect(assertDshContainmentConsent(home, session, true, "win32")).rejects.toThrow("exact live session");
    saveSessionExtensions(home, session, { enabled: { dsh: true, windowsContainment: true } }, id => id === session ? incarnation : null);
    await assertDshContainmentConsent(home, session, true, "win32");
    await expect(assertDshContainmentConsent(home, "different-session", true, "win32")).rejects.toThrow("exact live session");
    expect(() => DELEGATION_TARGETS.dsh.run(DEFAULT_CONFIG, request(), { experimental_windows_containment: true })).toThrow("owned background runner");
    expect(existsSync(record)).toBe(false);
    expect(holdDshContainmentFollowUps("dsh", true, false)).toBe(true);
    expect(holdDshContainmentFollowUps("dsh", true, true)).toBe(false);
    expect(holdDshContainmentFollowUps("codex", true, false)).toBe(false);
  });
  it("requires both global availability and exact session consent", async () => {
    enable({}, true);
    await expect(delegateToDsh(request())).rejects.toThrow("originating-session");
    enable({other:true});
    await expect(delegateToDsh(request())).rejects.toThrow("originating-session");
    enable();
    await expect(delegateToDsh({...request(), originSessionId: undefined})).rejects.toThrow("missing origin");
    enable({[session]:true}, false);
    await expect(delegateToDsh(request())).rejects.toThrow("globally disabled");
    expect(existsSync(record)).toBe(false);
  });
  it("rechecks revocation and does not inherit opt-in in a new session", async () => {
    enable(); await assertDshEnabled(home,session);
    await expect(assertDshEnabled(home,"new-session")).rejects.toThrow("originating-session");
    enable({}); await expect(assertDshEnabled(home,session)).rejects.toThrow("originating-session");
  });
  it("refuses cross-session control even when both sessions opted in", async () => {
    enable({[session]:true,other:true});
    await expect(assertDshControlEnabled(home,session,"other")).rejects.toThrow("exact originating");
    await assertDshControlEnabled(home,session,session);
    enable({}); await expect(assertDshControlEnabled(home,session,session)).rejects.toThrow("opt-in");
  });
  it("MCP refuses disabled or unknown-origin delegation before job admission", async () => {
    const server = new McpServer({name:"dsh-test",version:"0"});
    const start = vi.fn(), track = vi.fn();
    registerTools(server, {agent:"codex",cfg:DEFAULT_CONFIG,log:request().log,node:null,home,
      cwd:()=>home,channelActive:()=>false,jobs:{restore(){},start,track} as unknown as ServerContext["jobs"]},["dsh"]);
    const client = new Client({name:"dsh-test-client",version:"0"});
    const [a,b] = InMemoryTransport.createLinkedPair();
    try {
      await Promise.all([server.connect(a),client.connect(b)]);
      for (const enabled of [false,true]) {
        enable({[session]:true},enabled);
        for (const wait of [false,true]) {
          const result = await client.callTool({name:"spawn",arguments:{agent:"dsh",prompt:"do not run",title:"DSH refusal",wait}});
          expect(result.isError).toBe(true);
          expect(JSON.stringify(result)).toContain(enabled ? "originating-session" : "globally disabled");
        }
      }
      expect(start).not.toHaveBeenCalled(); expect(track).not.toHaveBeenCalled(); expect(existsSync(record)).toBe(false);
    } finally { await client.close(); await server.close(); }
  });
  it("runs stdin in the workspace with native read-only/never and parses final report", async () => {
    enable(); const result = await delegateToDsh({...request(), access:"ask"});
    expect(result).toMatchObject({text:"fake task result",isError:false,sessionId:null});
    expect(calls()).toHaveLength(1);
    expect(calls()[0]).toMatchObject({cwd:home,permission:"read-only",args:["--profile","headless","--permission-mode","read-only","--approval-policy","never","-"]});
  });
  it("gates the target adapter too using the originating home/session", async () => {
    const cfg = {...DEFAULT_CONFIG,dshBin:bin};
    await expect(DELEGATION_TARGETS.dsh.run(cfg,request(),{})).rejects.toThrow("disabled");
    enable(); expect((await DELEGATION_TARGETS.dsh.run(cfg,request(),{})).isError).toBe(false);
    expect(supportsAsk("dsh",undefined)).toBe(false);
    expect(CODING_AGENTS).toContain("dsh"); expect(AGENT_KINDS).toContain("dsh");
  });
  it("enforces native ceiling, rejects profile overrides and extra roots before spawning", async () => {
    enable();
    await expect(delegateToDsh({...request(), access:"edit"})).rejects.toThrow("ceiling");
    await expect(delegateToDsh({...request(), model:"anything"})).rejects.toThrow("overrides");
    await expect(delegateToDsh({...request(), effort:"high"})).rejects.toThrow("overrides");
    await expect(delegateToDsh({...request(), writableRoots:[tmpdir()]})).rejects.toThrow("working directory");
    vi.stubEnv("DSH_PERMISSION_MODE","danger-full-access");
    await expect(delegateToDsh(request())).rejects.toThrow("ceiling");
    expect(existsSync(record)).toBe(false);
  });
  it("keeps explicitly authorized edits within native workspace-write and resumes only a supplied id", async () => {
    enable(); vi.stubEnv("DSH_PERMISSION_MODE","workspace-write");
    const result = await delegateToDsh({...request(),access:"edit",sessionId:"native-session"});
    expect(result.sessionId).toBe("native-session");
    expect(calls()[0].args).toEqual(["--profile","headless","--permission-mode","workspace-write","--approval-policy","never","--session-id","native-session","-"]);
  });
  it.each(["failed","waiting_for_user_approval"])("stops on %s without retry or approval", async status => {
    enable(); vi.stubEnv("FAKE_DSH_STATUS",status);
    const approve = vi.fn(); const result = await delegateToDsh({...request(),approve});
    expect(result.isError).toBe(true); expect(result.details.status).toBe(status);
    expect(approve).not.toHaveBeenCalled(); expect(calls()).toHaveLength(1);
  });
  it("rejects CLI errors and malformed results without retry", async () => {
    enable(); vi.stubEnv("FAKE_DSH_EXIT","1");
    await expect(delegateToDsh(request())).rejects.toThrow("stopped without retry");
    expect(calls()).toHaveLength(1);
    vi.stubEnv("FAKE_DSH_EXIT",""); vi.stubEnv("FAKE_DSH_BAD","1");
    await expect(delegateToDsh(request())).rejects.toThrow("invalid JSON");
    expect(calls()).toHaveLength(2);
  });
  it("rejects mismatched, extra-field and oversized envelopes", () => {
    for (const value of [null,{}, {bridge_run_id:"wrong",status:"completed",text:"ok"}, {bridge_run_id:"id",status:"completed",text:"ok",approved:true}]) {
      expect(() => parseDshResult(JSON.stringify(value),"id")).toThrow("invalid or mismatched");
    }
    expect(() => parseDshResult("x".repeat(1024*1024+1),"id")).toThrow("size limit");
  });
  it("does not query accounts/models or install native profiles", async () => {
    const req = request();
    expect((await describeModels("dsh",DEFAULT_CONFIG,home,req.log))[0]).toContain("unsupported");
    expect((await readUsage("dsh",bin,home,req.log)).maxUsedPercent).toBeNull();
    expect(parseInstallerArgs("install",[])).not.toContain("dsh");
    expect(parseInstallerArgs("install",["dsh"])).toEqual(["dsh"]);
    expect(planFor("dsh","install")).toEqual([{kind:"dsh",action:"install"}]);
    const lines: string[] = [];
    await runInstaller({action:"install",tools:["dsh"],yes:true,out:line=>lines.push(line)});
    expect(lines.join("\n")).toContain("unsupported"); expect(existsSync(record)).toBe(false);
  });
});
