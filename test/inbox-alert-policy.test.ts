import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_INBOX_ALERT_SETTINGS, INBOX_ALERT_INTERVAL_MS as WINDOW, InboxAlertPolicy, inboxAlertSessionKey } from "../src/core/inbox-alert-policy.js";

const SESSION_A = inboxAlertSessionKey("codex", "a")!;
const SESSION_B = inboxAlertSessionKey("codex", "b")!;

const mail = (...ids: string[]) => ids.map(id => ({ id, conversationId: id }));
const enabled = { enabled: true };
describe("durable session inbox alert policy", () => {
  let home: string, now: number, policy: InboxAlertPolicy;
  beforeEach(() => { home = mkdtempSync(join(tmpdir(), "ab-alert-policy-")); now = 0; policy = new InboxAlertPolicy(home, () => now); });
  afterEach(() => rmSync(home, { recursive: true, force: true }));
  it("defaults off, requires identity and does not spend on preview", () => {
    expect(DEFAULT_INBOX_ALERT_SETTINGS.enabled).toBe(false);
    expect(policy.reserve(SESSION_A, mail("one"))).toEqual({allowed:false,reason:"disabled"});
    expect(policy.reserve(null, mail("one"), enabled)).toEqual({allowed:false,reason:"identity"});
    expect(policy.inspect(SESSION_A, mail("one"), enabled)).toEqual({allowed:true,messageIds:["one"]});
    expect(policy.inspect(SESSION_A, mail("one"), enabled).allowed).toBe(true);
    expect(policy.reserve(SESSION_A, mail("one"), enabled).allowed).toBe(true);
  });
  it("uses canonical agent/native-thread keys, never display names or caller-selected formatting", () => {
    expect(inboxAlertSessionKey("codex",null)).toBeNull();
    expect(inboxAlertSessionKey("codex","same")).not.toBe(inboxAlertSessionKey("claude","same"));
    expect(policy.reserve("codex-display-name",mail("one"),enabled)).toEqual({allowed:false,reason:"identity"});
    expect(policy.reserve('[ "codex", "a" ]',mail("one"),enabled)).toEqual({allowed:false,reason:"identity"});
    expect(policy.reserve(SESSION_A,mail("one"),enabled).allowed).toBe(true);
    expect(policy.reserve(inboxAlertSessionKey("claude","a"),mail("one"),enabled).allowed).toBe(true);
  });
  it("reservation is not delivery: hooks claim once across restart and unknown queue outcomes", () => {
    expect(policy.claimDelivery(SESSION_A,["one"],enabled)).toEqual([]);
    policy.reserve(SESSION_A,mail("one","two"),enabled);
    // Queue may fail, time out, or succeed: reservation and unanswered charge are unchanged.
    policy=new InboxAlertPolicy(home,()=>now);
    expect(policy.reserve(SESSION_A,mail("one","two"),enabled)).toEqual({allowed:false,reason:"seen"});
    expect(policy.claimDelivery(SESSION_A,["one","one","unknown"],enabled)).toEqual(["one"]);
    expect(new InboxAlertPolicy(home,()=>now).claimDelivery(SESSION_A,["one","two"],enabled)).toEqual(["two"]);
    expect(policy.claimDelivery(SESSION_A,["one","two"],enabled)).toEqual([]);
    expect(policy.inspect(SESSION_A,[...mail("one"),...mail("three")],enabled)).toMatchObject({reason:"cooldown",messageIds:["three"]});
    expect(policy.reserve(SESSION_A,mail("three"),enabled)).toEqual({allowed:false,reason:"cooldown",retryAt:WINDOW});
  });
  it("delivery claims require consent and identity; mute never strands already reserved mail", () => {
    for(const id of ["one","two","three"]){policy.reserve(SESSION_A,mail(id),enabled);now+=WINDOW;}
    expect(policy.claimDelivery(SESSION_A,["one"])).toEqual([]);
    expect(policy.claimDelivery(SESSION_B,["one"],enabled)).toEqual([]);
    expect(policy.claimDelivery(SESSION_A,["one"],{enabled:false})).toEqual([]);
    expect(policy.claimDelivery(SESSION_A,["one","two","three"],enabled)).toEqual(["one","two","three"]);
    expect(policy.reserve(SESSION_A,mail("four"),enabled)).toEqual({allowed:false,reason:"muted"});
    expect(policy.recordManualConsumption(SESSION_A,["one"])).toBe(true);
    expect(policy.reserve(SESSION_A,mail("four"),enabled).allowed).toBe(true);
    expect(policy.recordManualConsumption(SESSION_A,["four","manual-only"])).toBe(true);
    expect(policy.claimDelivery(SESSION_A,["four","manual-only"],enabled)).toEqual([]);
  });
  it("independent hooks cannot claim the same reserved delivery twice", async () => {
    policy.reserve(SESSION_A,mail("one","two"),enabled);
    const other=new InboxAlertPolicy(home,()=>now);
    const claims=await Promise.all([Promise.resolve().then(()=>policy.claimDelivery(SESSION_A,["one","two"],enabled)),
      Promise.resolve().then(()=>other.claimDelivery(SESSION_A,["one","two"],enabled))]);
    expect(claims).toEqual([["one","two"],[]]);
    now+=WINDOW;expect(other.reserve(SESSION_A,mail("one","two"),enabled)).toEqual({allowed:false,reason:"seen"});
  });
  it("retains exact-ID batch dedup across restart without expiry and isolates sessions", () => {
    expect(policy.reserve(SESSION_A, mail("one","two","one"), enabled)).toEqual({allowed:true,messageIds:["one","two"]});
    now += WINDOW * 10; policy = new InboxAlertPolicy(home, () => now);
    for (let i=0;i<20;i++) expect(policy.reserve(SESSION_A,mail("one","two"),enabled)).toEqual({allowed:false,reason:"seen"});
    expect(policy.reserve(SESSION_A, mail("one","three"), enabled)).toEqual({allowed:true,messageIds:["three"]});
    expect(policy.reserve(SESSION_B,mail("one"),enabled).allowed).toBe(true);
    expect(policy.reserve(SESSION_B,mail("two"))).toEqual({allowed:false,reason:"disabled"});
  });
  it("enforces the rolling boundary and does not loosen it on clock rollback", () => {
    expect(policy.reserve(SESSION_A,mail("one"),enabled).allowed).toBe(true);
    now = WINDOW-1;
    expect(policy.reserve(SESSION_A,mail("two"),enabled)).toEqual({allowed:false,reason:"cooldown",retryAt:WINDOW});
    now = 0; expect(policy.reserve(SESSION_A,mail("two"),enabled).allowed).toBe(false);
    now = WINDOW;
    expect(new InboxAlertPolicy(home,()=>now).reserve(SESSION_A,mail("two","three"),enabled)).toEqual({allowed:true,messageIds:["two","three"]});
  });
  it("mutes at three attempts; only fresh manual consumption resets unanswered, not dedup/cooldown", () => {
    for (const id of ["one","two","three"]) { expect(policy.reserve(SESSION_A,mail(id),enabled).allowed).toBe(true); now += WINDOW; }
    policy = new InboxAlertPolicy(home,()=>now);
    expect(policy.reserve(SESSION_A,mail("four"),enabled)).toEqual({allowed:false,reason:"muted"});
    expect(policy.recordManualConsumption(SESSION_A,[])).toBe(false);
    expect(policy.recordManualConsumption(SESSION_B,["one"])).toBe(true);
    expect(policy.reserve(SESSION_A,mail("four"),enabled).allowed).toBe(false);
    expect(policy.recordManualConsumption(SESSION_A,["one"])).toBe(true);
    expect(policy.reserve(SESSION_A,mail("one","two","three"),enabled)).toEqual({allowed:false,reason:"seen"});
    expect(policy.reserve(SESSION_A,mail("four"),enabled).allowed).toBe(true);
    expect(policy.recordManualConsumption(SESSION_A,["one"])).toBe(false);
    expect(policy.reserve(SESSION_A,mail("five"),enabled)).toEqual({allowed:false,reason:"cooldown",retryAt:now+WINDOW});
    for (const id of ["five","six"]) { now+=WINDOW; expect(policy.reserve(SESSION_A,mail(id),enabled).allowed).toBe(true); }
    now+=WINDOW;expect(policy.reserve(SESSION_A,mail("seven"),enabled)).toEqual({allowed:false,reason:"muted"});
  });
  it("retains mute through disable/re-enable and permits only stricter caps", () => {
    const strict = {enabled:true,maxUnanswered:1,minIntervalMs:WINDOW*2};
    expect(policy.reserve(SESSION_A,mail("one"),strict).allowed).toBe(true);now+=WINDOW*3;
    expect(policy.reserve(SESSION_A,mail("two"),{enabled:false}).allowed).toBe(false);
    expect(policy.reserve(SESSION_A,mail("two"),strict)).toEqual({allowed:false,reason:"muted"});
    for (const invalid of [{minIntervalMs:1},{minIntervalMs:Infinity},{minIntervalMs:NaN},{maxUnanswered:4},{maxUnanswered:-1},{maxUnanswered:1.5}]) {
      expect(policy.reserve(SESSION_A,mail("two"),{...enabled,...invalid})).toEqual({allowed:false,reason:"settings"});
    }
    expect(policy.reserve(SESSION_B,mail("one"),{enabled:true,maxUnanswered:0})).toEqual({allowed:false,reason:"muted"});
    expect(policy.reserve(SESSION_B,mail("one"),{enabled:true,minIntervalMs:WINDOW*2}).allowed).toBe(true);
    now+=WINDOW;expect(policy.reserve(SESSION_B,mail("two"),{enabled:true,minIntervalMs:WINDOW*2}).allowed).toBe(false);
  });
  it("quiet notes/acknowledgements/progress never spend an alert", () => {
    const quiet=["thread:note","thread:ack","files-progress-123"].map((conversationId,i)=>({id:String(i),conversationId}));
    expect(policy.reserve(SESSION_A,quiet,enabled)).toEqual({allowed:false,reason:"seen"});
    expect(policy.reserve(SESSION_A,[...quiet,...mail("real")],enabled)).toEqual({allowed:true,messageIds:["real"]});
  });
  it("shares atomic reservations between independent notification paths", async () => {
    const other=new InboxAlertPolicy(home,()=>now);
    const results=await Promise.all([Promise.resolve().then(()=>policy.reserve(SESSION_A,mail("one"),enabled)),Promise.resolve().then(()=>other.reserve(SESSION_A,mail("one","two"),enabled))]);
    expect(results.filter(r=>r.allowed)).toHaveLength(1);
    expect(results[1]).toEqual({allowed:false,reason:"cooldown",retryAt:WINDOW});
    now+=WINDOW;expect(other.reserve(SESSION_A,mail("one","two"),enabled)).toEqual({allowed:true,messageIds:["two"]});
  });
  it("fails closed on lock contention and corruption without resetting or retrying", () => {
    policy.reserve(SESSION_A,mail("one"),enabled);
    const path=join(home,"inbox-alerts.sqlite"),db=new DatabaseSync(path);db.exec("BEGIN IMMEDIATE");
    try {expect(policy.reserve(SESSION_A,mail("two"),enabled)).toEqual({allowed:false,reason:"storage"});}
    finally {db.exec("ROLLBACK");db.close();}
    expect(policy.reserve(SESSION_A,mail("one"),enabled)).toEqual({allowed:false,reason:"seen"});
    writeFileSync(path,"corrupt ledger");expect(policy.reserve(SESSION_A,mail("two"),enabled)).toEqual({allowed:false,reason:"storage"});
    expect(readFileSync(path,"utf8")).toBe("corrupt ledger");
  });
});
