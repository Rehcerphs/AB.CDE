import { existsSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

type Stage = "connected" | "disconnected" | "queued" | "delivered" | "wake_requested" | "wake_accepted" | "wake_failed" | "wake_unknown" | "wake_skipped";
type Reason = "disabled" | "unavailable" | "preflight" | "cooldown" | "muted" | "storage" | "settings" | "identity" | "app" | "agentapi" | "app_body" | "app_notice" | "agentapi_body" | "agentapi_notice";
export type DeliveryEvent = { project?:string; id:string; recipient:string; agent:string|null; session:string|null; peer:string|null; stage:Stage; reason:Reason|null; at:number };
const file = (home:string) => join(home,"delivery-events.sqlite");
const windowMs = 7*86400000;

// Diagnostic evidence only. Never reject mail, trigger retries or write message bodies here.
export function recordDelivery(home:string, events:DeliveryEvent[]) {
  if (!events.length) return;
  let db:DatabaseSync|undefined;
  try {
    db=new DatabaseSync(file(home),{timeout:15});
    db.exec(`CREATE TABLE IF NOT EXISTS delivery (
      id TEXT, recipient TEXT, agent TEXT, session TEXT, peer TEXT, stage TEXT, reason TEXT, at INTEGER, project TEXT);
      CREATE INDEX IF NOT EXISTS by_message ON delivery(id);
      CREATE INDEX IF NOT EXISTS by_time ON delivery(at);
      BEGIN IMMEDIATE;`);
    if (!db.prepare("PRAGMA table_info(delivery)").all().some(column=>column.name==="project"))
      db.exec("ALTER TABLE delivery ADD COLUMN project TEXT");
    const add=db.prepare("INSERT INTO delivery VALUES(?,?,?,?,?,?,?,?,?)");
    const previous=db.prepare("SELECT stage,reason FROM delivery WHERE id=? AND peer=? ORDER BY rowid DESC LIMIT 1");
    for (const e of events) {
      if (e.stage==="wake_skipped") {
        const last=previous.get(e.id,e.peer);
        if (last && (last.stage!=="delivered" && last.stage!=="wake_skipped" || last.reason===e.reason)) continue;
      }
      add.run(e.id,e.recipient,e.agent,e.session,e.peer,e.stage,e.reason,e.at,e.project??null);
    }
    db.prepare("DELETE FROM delivery WHERE at < ?").run(Date.now()-windowMs);
    db.exec("DELETE FROM delivery WHERE rowid <= (SELECT max(rowid) FROM delivery)-10000");
    db.exec("COMMIT");
  } catch { /* An absent event means unknown. */ }
  finally { try {db?.close();} catch { /* Never affect delivery. */ } }
}

export function deliveryEvents(home:string, ids:string[]):DeliveryEvent[] {
  if (!ids.length || !existsSync(file(home))) return [];
  let db:DatabaseSync|undefined;
  try {
    db=new DatabaseSync(file(home),{readOnly:true,timeout:30});
    const keys=[...new Set(ids)].slice(0,200);
    return db.prepare(`SELECT id,recipient,agent,session,peer,stage,reason,at FROM delivery WHERE stage NOT IN ('connected','disconnected') AND at>=? AND id IN (${keys.map(()=>"?").join(",")})
      ORDER BY at,rowid LIMIT 2000`).all(Date.now()-windowMs,...keys) as unknown as DeliveryEvent[];
  } catch { return []; }
  finally {db?.close();}
}

export function projectActivity(home:string) {
  const limits=["Latest 2,000 folder-scoped records from the last seven days. Storage holds at most 10,000 records across projects."];
  const gaps=["Best effort. Older plugins, offline queues without a confirmed folder and unavailable storage can leave gaps."];
  let db:DatabaseSync|undefined;
  try {
    db=new DatabaseSync(file(home),{readOnly:true,timeout:30});
    const rows=db.prepare(`SELECT id,recipient,agent,session,peer,stage,reason,at,project FROM delivery
      WHERE at>=? AND project IS NOT NULL AND project<>'' ORDER BY at DESC,rowid DESC LIMIT 2000`).all(Date.now()-windowMs);
    const events=rows.map(row=>{
      const connection=row.stage==="connected"||row.stage==="disconnected";
      return {...row,kind:connection?"connection":row.stage==="delivered"?"message":"delivery",
        label:connection?(row.stage==="connected"?"Registered":"Registration ended"):undefined,
        receipt:connection?undefined:row.id};
    });
    return {events,gaps,limits};
  } catch {return {events:[],gaps:[...gaps,"Local activity history is unavailable."],limits};}
  finally {db?.close();}
}
