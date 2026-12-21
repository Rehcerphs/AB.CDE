import { useEffect, useRef, useState } from 'react';
import type { Peer } from './directory';

const labels={acceptingJobs:'Accept jobs',automaticHandling:'Automatic message handling',inboxAlerts:'Inbox alerts'};
type Flag=keyof typeof labels;
type Settings=Record<Flag,boolean>&{
 peerId:string; nativeSessionId:string; agent:string; connected:boolean; version?:string;
 wakeMode?:'notice'|'direct'; autoWake?:boolean; wakeAvailable?:boolean; wakeOnDirect?:boolean;
 appOptIn?:boolean; appReceiver?:boolean; fileStatus?:string;
};
const flags=Object.keys(labels) as Flag[];
class RejectedPath extends Error {}
async function request(path:string,body?:unknown){
 const r=await fetch('/api/extensions/'+path,{credentials:'same-origin',signal:AbortSignal.timeout(10000),
   ...(body?{method:'POST',headers:{'content-type':'application/json','x-agent-bridge':'1'},body:JSON.stringify(body)}:{})});
 if(!r.ok){
  if(r.status===400 && path==='participation'){
   const error=await r.json();
   if(error.error==='invalid_transport')throw new RejectedPath(
    error.fileStatus==='folder'?'This is a folder. Choose the agentapi file.':
    error.fileStatus==='unavailable'?'File unavailable. Check the path and file permissions.':
    'Unsupported command. Choose the local agentapi executable or the App launcher.');
  }
  throw Error('Request failed');
 }
 return r.json();
}

function wakeDescription(s:Settings){
 if(s.agent==='antigravity'){
  if(!s.automaticHandling||!s.inboxAlerts)return 'Wake off. Both message options must be enabled.';
  if(s.fileStatus!=='found')return 'The global agentapi command is missing or unavailable.';
  if(!s.appOptIn)return 'App injection is not configured for this conversation.';
  if(s.appReceiver&&s.wakeMode!=='direct')return 'Wake off. Notice only cannot wake this App receiver. Choose Deliver bounded new messages.';
 }
 if(!s.wakeAvailable)return 'No wake route advertised. Check the session plugin and host.';
 if(!s.autoWake&&!s.wakeOnDirect)return 'Wake is off on the running peer.';
 return 'Wake advertised. Delivery depends on host activity and alert limits.';
}

export function SessionSettings({peer}:{peer:Peer}){
 const [saved,setSaved]=useState<Settings>();
 const [draft,setDraft]=useState<Settings>();
 const [context,setContext]=useState('Unknown');
 const [note,setNote]=useState('');
 const [busy,setBusy]=useState(false);
 const lock=useRef(false);
 async function sync(save=false){
  if(lock.current)return;
  lock.current=true;setBusy(true);setNote('');
  try{
   const options:Partial<Settings>={};
   if(save&&saved&&draft){
    for(const key of flags)if(draft[key]!==saved[key])options[key]=draft[key];
    if(peer.agent==='antigravity'&&saved.wakeMode!==draft.wakeMode)options.wakeMode=draft.wakeMode;
    await request('participation',{action:'options',peerId:peer.id,nativeSessionId:peer.sessionId,options});
   }
   const [listing,grants]=await Promise.all([request('participation'),request('context').catch(()=>null)]);
   const matches:Settings[]=listing.sessions.filter((s:Settings)=>s.connected&&s.peerId===peer.id&&s.agent===peer.agent&&s.nativeSessionId===peer.sessionId);
   const current=matches[0];
   if(!current||matches.length!==1)throw Error('Registration changed');
   const grant=grants?.sessions?.find((s:{id:string;nativeSessionId:string})=>s.id===peer.id&&s.nativeSessionId===peer.sessionId);
   setContext(!grants?'Unknown':!grant?'Ineligible':!grants.enabled?'Off globally':grant.granted?'Readable in dashboard':'Off for this session');
   if(Object.entries(options).some(([key,value])=>current[key as keyof Settings]!==value))throw Error('Save unconfirmed');
   setSaved(current);setDraft(current);
   if(save)setNote('Saved and verified.');
  }catch{
   setSaved(undefined);
   setNote(save?'Save unconfirmed. Reload before retrying.':'Could not verify this registration. Refresh and try again.');
  }finally{lock.current=false;setBusy(false);}
 }
 return <details className="session-settings" onToggle={event=>{if(event.currentTarget.open&&!saved)void sync();}}>
  <summary>Session settings · {peer.name}</summary>
  {draft&&saved&&<>
   <p>Running plugin · {saved.version||'Unknown'}</p>
   <p>Shared context · {context} · <a href="#/context/sharing">Manage</a></p>
   {peer.agent==='antigravity'&&<p>App injection · {saved.appOptIn?'Configured':'Off'} · agentapi {saved.fileStatus}</p>}
   <p>Current wake status · {wakeDescription(saved)}</p>
   <fieldset disabled={busy}>
    {flags.map(key=><label key={key}><input type="checkbox" checked={draft[key]} onChange={e=>{setDraft({...draft,[key]:e.target.checked});setNote('');}}/>{labels[key]}</label>)}
    {peer.agent==='antigravity'&&<label>Wake mode
     <select value={draft.wakeMode??'notice'} onChange={e=>{setDraft({...draft,wakeMode:e.target.value as Settings['wakeMode']});setNote('');}}>
      <option value="notice">Notice only</option><option value="direct">Deliver bounded new messages</option>
     </select>
    </label>}
    {peer.agent==='antigravity'&&<p role="status">With these options · {wakeDescription(draft)} Accept jobs is independent.</p>}
    <button disabled={saved===draft} onClick={()=>void sync(true)}>Save session settings</button>
   </fieldset>
  </>}
  <button disabled={busy} onClick={()=>void sync()}>{busy?'Checking…':'Reload settings'}</button>
  <p role="status">{note}</p>
 </details>;
}

type Row=Settings&{name:string};
type Listing={sessions:Row[]; rosterConfirmed:boolean; antigravityWake:{bin:string|null; fileStatus:string}};
export function Participation(){
 const [data,setData]=useState<Listing>();
 const [key,setKey]=useState('');
 const [editPath,setEditPath]=useState<string>();
 const [pathError,setPathError]=useState('');
 const savedPath=data?.antigravityWake.bin??'';
 const path=editPath??savedPath;
 const dirty=path!==savedPath;
 function changePath(value?:string){
  setEditPath(value===savedPath?undefined:value);
  setPathError('');setNote('');
 }
 const [note,setNote]=useState('');
 const [busy,setBusy]=useState(false);
 const locked=useRef(false);
 const id=(row:Row)=>JSON.stringify([row.agent,row.nativeSessionId,row.peerId]);
 const selected=data?.sessions.find(s=>id(s)===key);
 async function load(action?:Record<string,unknown>){
  if(locked.current)return;
  locked.current=true;setBusy(true);setNote('');
  try{
   if(action)await request('participation',action);
   const list:Listing=await request('participation');
   setData(list);
   if(action?.action==='configure-antigravity-waker'){
    if(list.antigravityWake.bin!==action.bin){
     setPathError('The saved command changed. Review the current path before saving again.');
     return;
    }
    setEditPath(undefined);setPathError('');
   }
   if(action)setNote(action.action==='reconnect'?'Request recorded. Use Bridge in that chat to register again.':'Saved. Check the refreshed status below.');
  }catch(error){
   if(error instanceof RejectedPath){setPathError(error.message);return;}
   setData(undefined);setNote('Could not confirm settings. Refresh before trying again.');
  }finally{locked.current=false;setBusy(false);}
 }
 useEffect(()=>{void load();},[]);
 const folder=/[\\/]$/.test(path)||(path===data?.antigravityWake.bin&&data.antigravityWake.fileStatus==='folder');
 const valid=/^(?:[a-z]:[\\/]|\/)?.*[\\/]agentapi(?:\.(exe|bat|cmd))?$/i.test(path)&&/^(?:[a-z]:[\\/]|\/[^/])/i.test(path);
 return <section className="session-settings">
  <h2>Session participation</h2>
  <p role="status">{note}</p>
  <button disabled={busy} onClick={()=>void load()}>Refresh sessions</button>
  {data&&<fieldset disabled={busy}>
   {data.rosterConfirmed?<label>Choose a session
    <select value={selected?key:''} onChange={e=>{setKey(e.target.value);setNote('');}}>
     <option value="">Select a registration</option>
     {data.sessions.map(s=><option key={id(s)} value={id(s)}>{s.name} · {s.agent} · {s.nativeSessionId} · {s.connected?'Connected':'Remembered'}</option>)}
    </select>
   </label>:<p>Session list unavailable. Refresh to check registration.</p>}
   {data.rosterConfirmed&&selected&&<>
    {selected.connected&&<SessionSettings key={key} peer={{id:selected.peerId,name:selected.name,sessionId:selected.nativeSessionId,agent:selected.agent}}/>}
    <button onClick={()=>{
     if(selected.connected&&!window.confirm('Disconnect '+selected.name+' · '+selected.nativeSessionId+' from Bridge?'))return;
     void load({nativeSessionId:selected.nativeSessionId,...(selected.connected?{action:'disconnect',peerId:selected.peerId}:{action:'reconnect',agent:selected.agent})});
    }}>{selected.connected?'Disconnect selected session':'Request reconnect'}</button>
   </>}
   <h3>Antigravity command for all sessions</h3>
   <p>This command applies to all Antigravity sessions. On Windows choose agentapi.exe or the App’s agentapi.bat or agentapi.cmd launcher. To view incoming messages, open the <a href="#/messages">Bridge inbox</a>.</p>
   <label>Absolute agentapi executable path<input value={path} aria-describedby="command-status" aria-invalid={!!pathError||folder||!!path&&!valid} onChange={e=>changePath(e.target.value)}/></label>
   <p id="command-status" role="status">{pathError||(folder?'This is a folder. Choose the executable file.':
    dirty&&!valid?'Choose an absolute local agentapi path. Use Clear transport path to disable the command.':
    dirty?'Unsaved path · saving checks the file without running it.':
    'Saved file status · '+data.antigravityWake.fileStatus+'. Live delivery unverified.')}</p>
   {dirty&&<><p style={{overflowWrap:'anywhere'}}>Saved path · {savedPath||'None'}</p>
    <button onClick={()=>changePath()}>Discard path edit</button></>}
   <button disabled={!valid||folder||!dirty} onClick={()=>void load({action:'configure-antigravity-waker',bin:path})}>Save transport path</button>
   <button disabled={!data.antigravityWake.bin} onClick={()=>{if(window.confirm('Clear the wake command for all Antigravity sessions?'+(dirty?' This also discards your path edit.':'')))void load({action:'configure-antigravity-waker',bin:null});}}>Clear transport path</button>
  </fieldset>}
 </section>;
}
