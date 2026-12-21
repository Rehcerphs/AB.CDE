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
async function fixture(mode: "notice" | "direct" = "notice", optedIn = true, id = "exact-existing-conversation", now=Date.now) {
  const receiver = env.node("antigravity-existing", "antigravity"), sender = env.node("wake-sender");
  await receiver.setSessionId(id); await receiver.start(); await sender.start();
  const identity = { agent: "antigravity" as const, nativeSessionId: receiver.currentSessionId! };
  if (optedIn) saveSessionParticipation(env.home, identity, { automaticHandling: true, inboxAlerts: true, wakeMode: mode });
  const policy = new InboxAlertPolicy(env.home,now);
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
  const { deliveryEvents } = await import("../src/core/delivery-events.js");
  const events = deliveryEvents(env.home, [receiver.unread()[0]!.id]);
  expect(events.map(e=>e.stage)).toEqual(["delivered","wake_requested","wake_accepted"]);
  expect(events[1]?.reason).toBe(mode === "direct" ? "agentapi_body" : "agentapi_notice");
  expect(events.every(e=>e.session === receiver.currentSessionId && e.recipient===receiver.name)).toBe(true);
  expect(JSON.stringify(events)).not.toContain("private-value");
  await sender.send({ to: receiver.name, body: "arrived during cooldown" }); await until(() => receiver.unread().length === 2);
  await waker.flush(); expect(execute).toHaveBeenCalledTimes(3);
});
it.each(['deliver','opt-out','busy','read','stop','switch'])('rechecks fresh mail when cooldown ends without a third message: %s',async action=>{
  const {receiver,waker,execute,alerts}=await fixture('direct',true,session,()=>Date.now());
  const first=receiver.unread()[0]!;
  const next={...first,id:'deferred',body:'waiting for cooldown'};
  const unread=vi.spyOn(receiver,'unread').mockReturnValue([first,next]);
  vi.useFakeTimers({toFake:['Date','setTimeout','clearTimeout']});
  try {
    expect(alerts.policy.reserve(alerts.sessionId(),[first],alerts.settings()).allowed).toBe(true);
    waker.setActivity('idle');
    await vi.advanceTimersByTimeAsync(299999);
    expect(execute).not.toHaveBeenCalled();
    if(action==='opt-out') saveSessionParticipation(env.home,{agent:'antigravity',nativeSessionId:session},{inboxAlerts:false});
    if(action==='read') unread.mockReturnValue([first]);
    if(action==='busy') waker.setActivity('busy');
    if(action==='stop') waker.stop();
    if(action==='switch') vi.spyOn(receiver,'currentSessionId','get').mockReturnValue('another-chat');
    await vi.advanceTimersByTimeAsync(600001);
    const sends=execute.mock.calls.filter(([,args])=>args[0]==='send-message');
    expect(sends).toHaveLength(action==='deliver'?1:0);
    if(action==='deliver'){
      expect(sends[0]![1][2]).toContain(next.body);
      expect(sends[0]![1][2]).not.toContain('peer request');
    }
  } finally {waker.stop();vi.useRealTimers();unread.mockRestore();}
});

it('keeps mail arriving during a send and excludes the attempted ID after cooldown',async()=>{
  const {receiver,waker,execute}=await fixture('direct',true,session,()=>Date.now());
  const first=receiver.unread()[0]!;
  const next={...first,id:'second',body:'second request'};
  const unread=vi.spyOn(receiver,'unread').mockReturnValue([first]);
  const prompts:string[]=[];
  execute.mockImplementation(async (_bin,args)=>{
    if(args[0]==='send-message'){
      prompts.push(args[2]!);
      if(prompts.length===1){
        unread.mockReturnValue([first,next]);
        receiver.emit('message',next);
      }
    }
    return {code:0,stdout:'agentapi send-message'};
  });
  vi.useFakeTimers({toFake:['Date','setTimeout','clearTimeout']});
  try{
    waker.setActivity('idle');
    await vi.advanceTimersByTimeAsync(301499);
    expect(prompts).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(600001);
    expect(prompts).toHaveLength(2);
    expect(prompts[1]).toContain(next.body);
    expect(prompts[1]).not.toContain('peer request');
  }finally{waker.stop();vi.useRealTimers();unread.mockRestore();}
});

it("refuses unsupported capability and does not resume or start a new conversation", async () => {
  const { waker, execute, receiver } = await fixture(); execute.mockResolvedValue({ code: 0, stdout: "agy --conversation --print" });
  waker.setActivity("idle"); await waker.flush(); await waker.flush();
  expect(execute).toHaveBeenCalledTimes(1); expect(waker.status).toBe("unavailable");
  const { deliveryEvents } = await import("../src/core/delivery-events.js");
  const events = deliveryEvents(env.home, ["unrelated"]);
  expect(events).toEqual([]);
  expect(deliveryEvents(env.home,[receiver.unread()[0]!.id]).at(-1)?.stage).toBe("wake_failed");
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

it('finds new AGY mail beyond the 32 oldest reserved unread rows without replaying them',async()=>{
  let now=Date.now();
  const {receiver,waker,alerts,execute}=await fixture('direct',true,session,()=>now);
  const fresh=receiver.unread()[0]!;
  const previous=Array.from({length:32},(_,i)=>({...fresh,id:'old-'+i,body:'already reserved'}));
  expect(alerts.policy.reserve(alerts.sessionId(),previous,alerts.settings()).allowed).toBe(true);
  now+=300001;
  const unread=vi.spyOn(receiver,'unread').mockReturnValue([...previous,fresh]);
  try{
    waker.setActivity('idle');await waker.flush();await waker.flush();
    const sends=execute.mock.calls.filter(([,args])=>args[0]==='send-message');
    expect(sends).toHaveLength(1);
    expect(sends[0]![1][2]).toContain('peer request');
    expect(sends[0]![1][2]).not.toContain('already reserved');
  }finally{unread.mockRestore();}
});

it('reserves at most 32 fresh rows per wake',async()=>{
  const {receiver,waker,alerts}=await fixture('direct',true,session);
  const fresh=receiver.unread()[0]!;
  const mail=Array.from({length:33},(_,i)=>({...fresh,id:'fresh-'+i,body:'short'}));
  const unread=vi.spyOn(receiver,'unread').mockReturnValue(mail);
  try{
    waker.setActivity('idle');await waker.flush();
    expect(alerts.policy.inspect(alerts.sessionId(),mail,alerts.settings()).messageIds).toEqual(['fresh-32']);
  }finally{unread.mockRestore();}
});

it('keeps escaped payloads within the App frame and attributes notice-only rows accurately',async()=>{
  const {receiver,waker,cfg,alerts}=await fixture('direct',true,session);
  cfg.antigravityUserWakeSession=session;
  const fresh=receiver.unread()[0]!;
  const oversized={...fresh,id:'escaped-mail',body:String.fromCharCode(92).repeat(8120)};
  const unread=vi.spyOn(receiver,'unread').mockReturnValue([oversized,fresh]);
  const invoke=vi.fn(async (_args:string[])=>true);
  const server=serveUserWake(env.home,session,invoke);
  try{
    await once(server,'listening');
    waker.setActivity('idle');await waker.flush();await waker.flush();
    const sends=invoke.mock.calls.filter(([args])=>args[0]==='send-message');
    expect(sends).toHaveLength(1);
    expect(sends[0]![0][3]).toContain('peer request');
    expect(sends[0]![0][3]).not.toContain('escaped-mail');
    const {deliveryEvents}=await import('../src/core/delivery-events.js');
    const events=deliveryEvents(env.home,[oversized.id,fresh.id]);
    const request=(id:string)=>events.find(e=>e.id===id&&e.stage==='wake_requested');
    expect(request(oversized.id)?.reason).toBe('app_notice');
    expect(request(fresh.id)?.reason).toBe('app_body');
    expect(alerts.policy.claimDelivery(alerts.sessionId(),[oversized.id,fresh.id],alerts.settings())).toEqual([oversized.id]);
  }finally{unread.mockRestore();server.close();}
});
