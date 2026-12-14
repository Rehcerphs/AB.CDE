import { EventEmitter } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_CONFIG } from "../src/core/config.js";
import { InboxAlertPolicy, inboxAlertSessionKey, INBOX_ALERT_INTERVAL_MS as WINDOW } from "../src/core/inbox-alert-policy.js";
import { nullLogger } from "../src/core/logger.js";
import type { BridgeNode } from "../src/core/node.js";
import type { BridgeMessage } from "../src/core/protocol.js";
import { CodexWaker } from "../src/mcp/codex-wake.js";

const queue=vi.hoisted(()=>vi.fn());
vi.mock("../src/core/delegate.js",()=>({runProcess:queue}));
const mail=(id:string):BridgeMessage=>({id,recipient:"codex-app",from:{id:"peer",name:"claude-app",agent:"claude"},
  to:"codex-app",conversationId:id,replyTo:null,hop:0,body:id,createdAt:Date.now(),readAt:null});
function fakeNode(cwd:string) {
  return Object.assign(new EventEmitter(),{name:"codex-app",id:"peer-incarnation",cwd,autoWakeEnabled:true,
    inbox:[] as BridgeMessage[],unread(){return this.inbox;},isNotificationAwaited:(_m:BridgeMessage):boolean=>false});
}
describe("CodexWaker bounded session alerts",()=>{
  let home:string,node:ReturnType<typeof fakeNode>,policy:InboxAlertPolicy,enabled:boolean,session:string|null;
  let wakers:CodexWaker[];
  beforeEach(()=>{
    vi.useFakeTimers();vi.setSystemTime(0);queue.mockReset().mockResolvedValue({code:0,stdout:"",stderr:""});
    home=mkdtempSync(join(tmpdir(),"ab-wake-"));node=fakeNode(home);policy=new InboxAlertPolicy(home);
    enabled=true;session=inboxAlertSessionKey("codex","native-thread");wakers=[];
  });
  afterEach(()=>{for(const w of wakers)w.stop();vi.useRealTimers();rmSync(home,{recursive:true,force:true});});
  function make(settings={},binding=true){
    const w=new CodexWaker(node as unknown as BridgeNode,{...DEFAULT_CONFIG,...settings},nullLogger,{debounceMs:20,queueTimeoutMs:100},
      binding?{policy,sessionId:()=>session,settings:()=>({enabled})}:undefined);
    wakers.push(w);w.setThreadId("native-thread");return w;
  }
  function arrive(m:BridgeMessage){node.inbox.push(m);node.emit("message",m);}
  async function tick(ms=20){await vi.advanceTimersByTimeAsync(ms);}

  it("defaults off without participation binding/grant or exact identity",async()=>{
    const w=make({wakeOnDirect:true},false);arrive(mail("one"));w.setActivity("idle");await tick(WINDOW*10);
    expect(queue).not.toHaveBeenCalled();w.stop();enabled=false;
    const next=make();arrive(mail("two"));await tick();expect(queue).not.toHaveBeenCalled();
    enabled=true;session=null;next.refreshAlerts();await tick();expect(queue).not.toHaveBeenCalled();
    session=inboxAlertSessionKey("codex","native-thread");next.refreshAlerts();await tick();expect(queue).toHaveBeenCalledOnce();
  });
  it("batches arrivals and never re-alerts unchanged unread IDs on repeated idle/hooks/waits",async()=>{
    const w=make();arrive(mail("one"));arrive(mail("two"));arrive(mail("one"));await tick();
    for(let i=0;i<100;i++){w.setActivity("busy");w.setActivity("idle");node.emit("notification_waits_changed");node.emit("message",node.inbox[0]);}
    await tick(WINDOW*20);expect(queue).toHaveBeenCalledOnce();expect(node.inbox).toHaveLength(3);
    expect(queue.mock.calls[0]![0].args).toEqual(expect.arrayContaining(["queue","--thread","native-thread"]));
  });
  it("deduplicates the exact in-flight idle-hook loop after queue acceptance",async()=>{
    let finish!:(value:unknown)=>void;queue.mockImplementationOnce(()=>new Promise(resolve=>{finish=resolve;}));
    const w=make();arrive(mail("one"));await tick();w.setActivity("busy");w.setActivity("idle");node.emit("notification_waits_changed");
    finish({code:0,stdout:"",stderr:""});await tick(WINDOW*20);expect(queue).toHaveBeenCalledOnce();
  });
  it("queued wake reserves only; a subsequent hook can claim attachment once after restart",async()=>{
    const w=make();arrive(mail("one"));await tick();w.stop();
    policy=new InboxAlertPolicy(home);
    expect(policy.claimDelivery(session,["one"],{enabled:true})).toEqual(["one"]);
    expect(new InboxAlertPolicy(home).claimDelivery(session,["one"],{enabled:true})).toEqual([]);
    const restarted=make();restarted.setActivity("idle");await tick(WINDOW*3);expect(queue).toHaveBeenCalledOnce();
  });
  it("rejects a display name, other agent or different native-thread binding before reservation",async()=>{
    const w=make();arrive(mail("one"));
    for(const key of [node.name,inboxAlertSessionKey("claude","native-thread"),inboxAlertSessionKey("codex","different-thread")]){
      session=key;w.refreshAlerts();await tick(WINDOW);expect(queue).not.toHaveBeenCalled();
    }
    session=inboxAlertSessionKey("codex","native-thread");w.refreshAlerts();await tick();expect(queue).toHaveBeenCalledOnce();
  });
  it("overlapping wakers and another notification path cannot double-charge/double-queue a batch",async()=>{
    const first=make(),second=make();arrive(mail("one"));await tick();
    expect(queue).toHaveBeenCalledOnce();
    expect(new InboxAlertPolicy(home).reserve(session,node.inbox,{enabled:true})).toEqual({allowed:false,reason:"seen"});
    first.setActivity("idle");second.setActivity("idle");await tick(WINDOW*2);expect(queue).toHaveBeenCalledOnce();
  });
  it("new incarnations do not inherit opt-in and revocation without refresh still suppresses cooldown delivery",async()=>{
    const w=make();arrive(mail("one"));await tick();arrive(mail("two"));
    enabled=false;session=inboxAlertSessionKey("codex","new-native-thread");w.setThreadId("new-native-thread");await tick(WINDOW);expect(queue).toHaveBeenCalledOnce();
    w.refreshAlerts();await tick();expect(queue).toHaveBeenCalledOnce();
    enabled=true;w.refreshAlerts();await tick();expect(queue).toHaveBeenCalledTimes(2);
  });
  it("learning the native thread after arrival schedules exactly once",async()=>{
    const w=make();w.setThreadId(null);arrive(mail("one"));await tick();expect(queue).not.toHaveBeenCalled();
    w.setThreadId("native-thread");await tick();expect(queue).toHaveBeenCalledOnce();
  });
  it("caps a rollback deadline within Node's timer range instead of overflowing to a polling loop",async()=>{
    vi.setSystemTime(10_000_000_000);const w=make();arrive(mail("one"));await tick();
    vi.setSystemTime(0);const timers=vi.spyOn(globalThis,"setTimeout");
    try {
      arrive(mail("two"));expect(timers.mock.calls.at(-1)![1]).toBe(2_147_483_647);
      await tick(WINDOW);expect(queue).toHaveBeenCalledOnce();
    } finally {timers.mockRestore();w.stop();}
  });
  it.each(["failure","unknown"])("charges %s queue attempts durably without retry",async outcome=>{
    if(outcome==="failure")queue.mockResolvedValue({code:1,stdout:"",stderr:"fake failure"});
    else queue.mockRejectedValue(new Error("unknown timeout outcome"));
    const w=make();arrive(mail("one"));await tick();w.stop();policy=new InboxAlertPolicy(home);
    const restarted=make();restarted.setActivity("idle");
    for(let i=0;i<10;i++)node.emit("message",node.inbox[0]);await tick(WINDOW*20);expect(queue).toHaveBeenCalledOnce();
  });
  it("defers concurrent arrivals to a five-minute batch across restart",async()=>{
    let finish!:(value:unknown)=>void;queue.mockImplementationOnce(()=>new Promise(resolve=>{finish=resolve;}));
    const w=make();arrive(mail("one"));await tick();arrive(mail("two"));arrive(mail("three"));
    w.setActivity("idle");finish({code:0,stdout:"",stderr:""});await tick(1);
    w.stop();policy=new InboxAlertPolicy(home);const restarted=make();restarted.setActivity("idle");
    await tick(WINDOW-2);expect(queue).toHaveBeenCalledOnce();await tick(1);expect(queue).toHaveBeenCalledTimes(2);
    restarted.setActivity("idle");await tick(WINDOW*5);expect(queue).toHaveBeenCalledTimes(2);
  });
  it("mutes at three unanswered attempts; only confirmed manual inbox consumption unmutes",async()=>{
    const w=make();arrive(mail("one"));await tick();
    for(const id of ["two","three"]){arrive(mail(id));await tick(WINDOW);}
    arrive(mail("four"));for(let i=0;i<10;i++)w.setActivity("idle");await tick(WINDOW*5);expect(queue).toHaveBeenCalledTimes(3);
    node.inbox.shift();w.setActivity("busy");w.setActivity("idle");await tick(WINDOW);expect(queue).toHaveBeenCalledTimes(3);
    expect(policy.recordManualConsumption(session,["one"])).toBe(true);w.refreshAlerts();await tick();expect(queue).toHaveBeenCalledTimes(4);
  });
  it("rechecks opt-out at debounce/cooldown and retains the budget",async()=>{
    const w=make();arrive(mail("one"));enabled=false;await tick();expect(queue).not.toHaveBeenCalled();
    enabled=true;w.refreshAlerts();await tick();expect(queue).toHaveBeenCalledOnce();
    arrive(mail("two"));enabled=false;w.refreshAlerts();await tick(WINDOW*2);expect(queue).toHaveBeenCalledOnce();
    enabled=true;w.refreshAlerts();await tick();expect(queue).toHaveBeenCalledTimes(2);
  });
  it("keeps quiet receipts/notes/progress, hops and unrelated kind mail silent",async()=>{
    node.autoWakeEnabled=false;const w=make({wakeOnDirect:true});
    for(const conversationId of ["x:ack","x:note","files-progress-1"])arrive({...mail(conversationId),conversationId});
    arrive({...mail("hop"),hop:DEFAULT_CONFIG.maxHops});arrive({...mail("kind"),to:"codex"});
    w.setActivity("idle");await tick(WINDOW);expect(queue).not.toHaveBeenCalled();arrive(mail("direct"));await tick();expect(queue).toHaveBeenCalledOnce();
  });
  it.each(["awaited","fallback","broadcast"])("preserves %s routing only with explicit opt-in",async route=>{
    node.autoWakeEnabled=false;const w=make({wakeOnDirect:route==="broadcast"});const m=mail("one");
    if(route==="awaited")node.isNotificationAwaited=()=>true;
    if(route==="fallback"){m.from.id="job:123";m.conversationId="job-123:fallback";}
    if(route==="broadcast")m.to="*";
    arrive(m);await tick();expect(queue).toHaveBeenCalledOnce();w.setActivity("idle");await tick(WINDOW*3);expect(queue).toHaveBeenCalledOnce();
  });
  it("retains a busy hook report on failure and stop removes pending timers/listeners",async()=>{
    let finish!:(value:unknown)=>void;queue.mockImplementationOnce(()=>new Promise(resolve=>{finish=resolve;}));
    const w=make();arrive(mail("one"));await tick();w.setActivity("busy");finish({code:1,stdout:"",stderr:""});await tick();
    arrive(mail("two"));await tick(WINDOW*2);expect(queue).toHaveBeenCalledOnce();w.setActivity("idle");w.stop();await tick(WINDOW*2);
    expect(queue).toHaveBeenCalledOnce();expect(node.listenerCount("message")).toBe(0);
  });
});
