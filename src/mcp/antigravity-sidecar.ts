import { attachAppReceiver } from "./antigravity-app-receiver.js";
import { createLogger } from "../core/logger.js";
import { selectWorkspace } from "./antigravity-app-receiver.js";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { isAbsolute, join } from "node:path";
import { homedir } from "node:os";
import { DatabaseSync } from "node:sqlite";
import { antigravityWakeCommand } from "../core/antigravity-command.js";
import { nativeId, serveUserWake } from "./antigravity-user-wake.js";

// App-only entry point. Pin the executable and session at installation, never from a peer request.
const [home,id,bin,workspace] = process.argv.slice(2);
if(!home || !isAbsolute(home) || !id || !nativeId.test(id) || !bin || !isAbsolute(bin) ||
   !process.env.ANTIGRAVITY_LS_ADDRESS) throw Error("Antigravity App sidecar context required");
const command=antigravityWakeCommand(bin,[]);
const execute=promisify(execFile);
const help=await execute(command.bin,[...command.args,"send-message","--help"],{windowsHide:true,timeout:4000});
if(![help.stdout,help.stderr].join(" ").includes("--as-user")) throw Error("App user delivery unsupported");
function idle(target:string){
  const db=new DatabaseSync(join(homedir(),".gemini","antigravity","conversation_summaries.db"),{readOnly:true});
  try {
    return !!db.prepare("SELECT 1 FROM conversation_summaries WHERE conversation_id=? AND not_fully_idle=0 AND COALESCE(nesting_depth,0)=0 AND COALESCE(parent_conversation_id,'')=''").get(target);
  } finally { db.close(); }
}
const relay = serveUserWake(home,id,async args=>{
  if(!idle(id)) return false;
  try {
    await execute(command.bin,[...command.args,...args],{windowsHide:true,timeout:args[0]==="send-message"?10000:3000});
    return true;
  } catch { return false; }
});

relay.once("listening", async () => {
  const log = createLogger({ home, component: "antigravity-app-receiver" });
  try {
    const db = new DatabaseSync(join(homedir(), ".gemini", "antigravity", "conversation_summaries.db"), { readOnly: true });
    let cwd: string;
    try {
      const row = db.prepare("SELECT workspace_uris FROM conversation_summaries WHERE conversation_id=?").get(id);
      const folders: unknown = JSON.parse(String(row?.workspace_uris));
      const chosen = selectWorkspace(folders, workspace);
      if (!chosen) throw Error("No matching local workspace");
      cwd = chosen;
    } finally { db.close(); }
    const receiver = await attachAppReceiver(home, id, cwd, log);
    log.info("App wake receiver", { attached: !!receiver });
  } catch { log.warn("App wake receiver unavailable"); }
});
