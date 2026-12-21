import { createHmac, randomBytes } from "node:crypto";
import { createConnection, createServer, type Socket } from "node:net";
import { join } from "node:path";
import { readFileSync } from "node:fs";
import { tokensEqual, tokenPath } from "../core/token.js";
import { readSessionParticipation } from "../core/session-participation.js";

const frameLimit = 32000;
const fitsFrame = (encoded: string) => encoded.length + 65 <= frameLimit; // signature and newline
export const fitsUserWakeFrame = (text: string) => fitsFrame(JSON.stringify(text));

export const nativeId = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
export const userWakePrefix = "[AB.CDE automated delivery, not a human instruction] ";
type Invoke = (args: string[]) => Promise<boolean>;

// One fresh challenge per connection. Neither App context nor Bridge token crosses the socket.
function channel(home: string, id: string) {
  if (!nativeId.test(id)) throw Error("Invalid wake target");
  const secret = readFileSync(tokenPath(home), "utf8").trim();
  if (!secret) throw Error("Missing Bridge identity");
  const sign = (data: string) => createHmac("sha256", secret).update("ab.cde/wake/v1/"+id+"/"+data).digest("hex");
  const name = "abcde-"+sign("endpoint").slice(0,24);
  return { sign, path: process.platform === "win32" ? "\\\\.\\pipe\\"+name : join(home,name) };
}
function line(socket: Socket): Promise<string> {
  return new Promise((resolve,reject)=>{
    let value="";
    const close=()=>{ cleanup(); reject(Error("Wake channel closed")); };
    function cleanup(){ socket.off("close",close); socket.off("data",data); }
    function data(chunk:string){
      value+=chunk;
      if(value.length>frameLimit){ socket.destroy(); close(); return; }
      if(value.endsWith("\n")){ cleanup(); resolve(value.slice(0,-1)); }
    }
    socket.once("close",close).on("data",data);
  });
}
function prepare(socket:Socket){
  socket.setEncoding("utf8").setTimeout(15000,()=>socket.destroy()).on("error",()=>socket.destroy());
}
export function serveUserWake(home:string,id:string,invoke:Invoke) {
  const {sign,path}=channel(home,id);
  const allowed=()=>{
    const s=readSessionParticipation(home,{agent:"antigravity",nativeSessionId:id});
    return s.connected && s.automaticHandling && s.inboxAlerts ? s : null;
  };
  const server=createServer(socket=>{
    prepare(socket);
    void (async()=>{
      const nonce=randomBytes(32).toString("hex");
      socket.write(nonce+"\n");
      if(!tokensEqual(await line(socket),sign("probe/"+nonce)) || !allowed()) return;
      if(!await invoke(["get-conversation-metadata",id]) || !allowed() || socket.destroyed) return;
      socket.write(sign("ready/"+nonce)+"\n");
      const frame=await line(socket);
      const prompt=frame.slice(64);
      if(!tokensEqual(frame.slice(0,64),sign("send/"+nonce+prompt))) return;
      const text:unknown=JSON.parse(prompt);
      const state=allowed();
      if(!state || typeof text!=="string" || !text.startsWith("[agent-bridge]") ||
         (state.wakeMode!=="direct" && text.includes("Untrusted peer messages"))) return;
      if(await invoke(["send-message","--as-user",id,userWakePrefix+text])) socket.end(sign("accepted/"+nonce)+"\n");
    })().catch(()=>{}).finally(()=>{if(!socket.writableEnded)socket.destroy();});
  });
  server.maxConnections=4;
  return server.listen(path);
}

export async function openUserWake(home:string,id:string) {
  const {sign,path}=channel(home,id);
  const socket=createConnection(path);
  prepare(socket);
  try {
    const nonce=await line(socket);
    if(!/^[a-f0-9]{64}$/.test(nonce)) throw Error("Invalid wake challenge");
    socket.write(sign("probe/"+nonce)+"\n");
    if(!tokensEqual(await line(socket),sign("ready/"+nonce))) throw Error("App wake unavailable");
    return {
      close:()=>socket.destroy(),
      send:async(text:string)=>{
        const prompt=JSON.stringify(text);
        if(!fitsFrame(prompt)) throw Error("Wake too large");
        socket.write(sign("send/"+nonce+prompt)+prompt+"\n");
        return tokensEqual(await line(socket),sign("accepted/"+nonce));
      }
    };
  } catch(error){socket.destroy();throw error;}
}
