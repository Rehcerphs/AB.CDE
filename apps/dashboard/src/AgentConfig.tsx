import { registrationKey } from './object-links';
import { Diagnostics } from './Diagnostics';
import { OwnerChat } from './OwnerChat';
import { NativeSettings } from './NativeSettings';
import { Participation, SessionSettings } from './SessionSettings';
import { NavigationIcon } from './NavigationIcon';
import { useEffect, useRef, useState } from 'react';
import { View, Text, Pressable } from 'react-native';
import { HarnessIcon } from './HarnessIcon';
import { projectDisplayLabel, projectFolder, projectFolderKey } from './project-label';
import { identity, memberships, type Peer } from './directory';
import { readGroups, saveAssignment } from './Workspace';
import type { Dashboard } from './dashboard-state';
const harnessLabels:Record<string,string>={
 codex:'Codex',claude:'Claude Code',antigravity:'Antigravity',dsh:'DeepSeek Harness',opencode:'OpenCode',muse:'Muse',
};
function projectKey(peer:Peer){
 return JSON.stringify([peer.host??'',projectFolderKey(projectFolder(peer))]);
}
const filterStyle={minWidth:0,maxWidth:'100%',minHeight:44,padding:8,border:'1px solid #666',borderRadius:8,background:'#222',color:'#eee'};
const connectionPrompt='Use AB.CDE to check this chat’s connection and report its peer name and project folder. Use the peers tool and keep this chat open.';

type Saved={agent:string;nativeSessionId:string;name:string;projects?:string[]};
function SavedSessions({dashboard,harness}:{dashboard:Dashboard;harness:string}){
 const [query,setQuery]=useState('');
 const [rows,setRows]=useState<Saved[]>([]);
 const [status,setStatus]=useState('');
 const [pending,setPending]=useState(false);
 async function search(){
  setPending(true);setRows([]);setStatus('Searching local records…');
  const get=async(path:string)=>{
   const response=await fetch('/api/'+path,{signal:AbortSignal.timeout(5000)});
   if(!response.ok)throw Error();
   return response.json();
  };
  const [history,chats]=await Promise.allSettled([get('extensions/participation'),
   get('local/antigravity/chats?q='+encodeURIComponent(query.trim()))]);
  const matches=new Map<string,Saved>();
  const add=(r:Saved)=>matches.set(JSON.stringify([r.agent,r.nativeSessionId]),r);
  if(history.status==='fulfilled'&&history.value.rosterConfirmed)
   for(const r of history.value.sessions as Saved[])if([r.agent,r.name,r.nativeSessionId].join(' ').toLowerCase().includes(query.trim().toLowerCase()))add(r);
  if(chats.status==='fulfilled')for(const c of chats.value.chats)
   add({agent:'antigravity',name:c.title,nativeSessionId:c.id,projects:c.projects});
  setRows([...matches.values()]);setPending(false);
  setStatus(history.status==='rejected'||!history.value.rosterConfirmed||chats.status==='rejected'?'Some local records are unavailable.':
   matches.size?'Local records only.':'No matching records.');
 }
 return <details className="session-settings">
  <summary>Find saved sessions</summary>
  <p>Search Bridge participation records and saved Antigravity chats. Open the exact chat and run AB.CDE peers to register it.</p>
  <form onSubmit={e=>{e.preventDefault();if(!pending)void search();}}>
   <label>Session name or native ID<input value={query} disabled={pending} onChange={e=>{setQuery(e.target.value);setRows([]);setStatus('');}}/></label>
   <button disabled={pending}>Search local records</button>
  </form>
  <p role="status">{status}</p>
  {rows.filter(r=>!harness||harness===r.agent).map(r=>{
   const live=dashboard.data?.peers.filter(p=>!p.host&&p.agent===r.agent&&p.sessionId===r.nativeSessionId);
   const state=dashboard.error||!live?'Registration unknown':live.length>1?'Multiple registrations':live.length?'Registered · '+live[0]?.name:'Saved · no live registration';
   return <p key={JSON.stringify([r.agent,r.nativeSessionId])}>{r.name} · {r.agent} · {r.nativeSessionId} · {state} {r.projects?.join(', ')}</p>;
  })}
 </details>;
}

function Assignment({peer}:{peer:Peer}){
 const [groups,setGroups]=useState(readGroups);
 const [id,setId]=useState('');
 const [feedback,setFeedback]=useState('');
 const [saving,setSaving]=useState(false);
 const current=memberships(groups,peer);
 const selected=groups.find(g=>g.id===id);
 const remove=current.filter(g=>g!==selected);
 async function apply(move:boolean){
  setSaving(true);
  try{
   setGroups(await saveAssignment(peer,id,move,groups));
   setFeedback('Saved in this browser.');
  }catch{setGroups(readGroups());setFeedback('Could not save. Review the groups and try again.');}
  finally{setSaving(false);}
 }
 return <details onToggle={e=>{if(e.currentTarget.open)setGroups(readGroups());}} className="text-sm text-neutral-200">
  <summary className="cursor-pointer py-2">Assign session</summary>
  <p>Groups · {current.map(g=>g.name).join(', ')||'None'}</p>
  {!groups.length?<a href="#/context">Create a group in Collaboration</a>:<>
   <select aria-label={'Assign '+peer.name} value={id} onChange={e=>{setId(e.target.value);setFeedback('');}} style={filterStyle}>
    <option value="">Choose group</option>{groups.map(g=><option key={g.id} value={g.id}>{g.name}</option>)}
   </select>
   {selected&&<div className="flex flex-col gap-2 py-2">
    <button className="bridge-section-link" disabled={saving||current.includes(selected)} onClick={()=>void apply(false)}>Link to {selected.name}</button>
    {!!remove.length&&<><p>Moving removes this chat from {remove.map(g=>g.name).join(', ')}.</p>
    <button className="bridge-section-link" disabled={saving} onClick={()=>void apply(true)}>Move to {selected.name} only</button></>}
   </div>}
   <p>Folder, tasks and permissions stay unchanged. No message is sent.</p>
   <p role="status">{feedback}</p>
  </>}
 </details>;
}

export function Agents({ dashboard,onMessage,targetKey }: {targetKey?:string|null;dashboard:Dashboard; onMessage: (recipient: Peer) => void }) {
 const [harness,setHarness]=useState('');
 const [project,setProject]=useState('');
 const [copied,setCopied]=useState(false);
 const [expanded, setExpanded] = useState<string | null>(null);
 const peers=(dashboard.data?.peers??[]).filter(p=>p.agent!=='other');
 const running=dashboard.data?.runs.filter(r=>r.status==='running').length??0;
 const busy=dashboard.loading,error=dashboard.error?'Agent status may be stale. Refresh before messaging.':'';
 const harnesses=[...new Set([...Object.keys(harnessLabels),...peers.map(peer=>peer.agent)])];
 const harnessPeers=peers.filter(peer=>!harness||peer.agent===harness);
 const projects=new Map<string,string>();
 for(const peer of harnessPeers){
  if(peer.jobAgent||peer.subagent)continue;
  const path=projectFolder(peer);
  if(path){
   const label=projectDisplayLabel(path,peer.chatTitle);
   const key=projectKey(peer);
   if(!projects.has(key)||peer.chatTitle)projects.set(key,peer.host?`${label} · ${peer.host}`:label);
  }
 }
 const visible=targetKey!=null?peers.filter(p=>registrationKey(p)===targetKey):harnessPeers.filter(peer=>!project||projectKey(peer)===project);
 return <View className="gap-4">
  {targetKey!=null?<p className="object-path">
   {busy?'Checking session…':visible.length?'Selected registration':error?'Registration unavailable':'This registration has ended or changed.'} · <a href="#/agents">All sessions</a>
  </p>:<>
  <View className="flex-row flex-wrap items-center justify-between gap-3">
   <Text className="text-sky-300/70">{visible.length} shown · {peers.length} {dashboard.error?'last seen':'connected'} · {running} running jobs</Text>
   <Pressable accessibilityRole="button" disabled={busy} onPress={()=>void dashboard.refresh()} className="min-h-11 justify-center rounded-lg border border-neutral-600 px-4">
    <Text className="text-neutral-200">{busy?'Loading…':'Refresh agents'}</Text>
   </Pressable>
  </View>
  <View className="flex-row flex-wrap gap-3">
   <label className="flex min-w-0 flex-col gap-2 text-sm text-neutral-200">
    Harness
    <select aria-label="Harness" style={filterStyle} value={harness} onChange={event=>{setHarness(event.target.value);setProject('');setExpanded(null);}}>
     <option value="">All harnesses</option>
     {harnesses.map(agent=><option key={agent} value={agent}>{harnessLabels[agent]??agent}</option>)}
    </select>
   </label>
   <label className="flex min-w-0 max-w-full flex-col gap-2 text-sm text-neutral-200">
    Active project
    <select aria-label="Active project" style={filterStyle} value={project} onChange={event=>{setProject(event.target.value);setExpanded(null);}}>
     <option value="">All active projects</option>
     {project&&!projects.has(project)&&<option value={project}>Previously selected project · offline</option>}
     {[...projects].sort(([,a],[,b])=>a.localeCompare(b)).map(([key,label])=><option key={key} value={key}>{label}</option>)}
    </select>
   </label>
  </View>
  <details className="rounded-lg border border-neutral-800 px-4 py-3 text-sm text-neutral-300">
   <summary className="cursor-pointer font-medium text-neutral-100">Project missing?</summary>
   <p className="my-3">Open a chat in that project with AB.CDE enabled and give it this prompt. Connected projects appear automatically.</p>
   <p className="my-3 select-text text-neutral-200">{connectionPrompt}</p>
   <button type="button" className="bridge-section-link" onClick={()=>void navigator.clipboard.writeText(connectionPrompt).then(()=>setCopied(true),()=>setCopied(false))}>{copied?'Copied':'Copy connection prompt'}</button>
  </details>
  </>}
  <SavedSessions dashboard={dashboard} harness={harness}/>
  {!!dashboard.disconnected.length&&<details className="text-sm text-neutral-300">
   <summary>Disconnected since opening this dashboard ({dashboard.disconnected.length})</summary>
   {dashboard.disconnected.map(p=><p key={identity(p)}>{p.name} · {p.agent} · {p.host||'Local'} · Registration ended · {p.sessionId||'Native ID unknown'} · activity unknown</p>)}
   <p>Open the exact chat and run AB.CDE peers to register again.</p>
  </details>}
  {!!error&&<Text accessibilityRole="alert" className="text-red-300">{error}</Text>}
  {targetKey==null&&!busy&&!error&&!visible.length&&<Text className="text-neutral-400">{harness||project?'No connected chats match these filters.':'No agents connected.'}</Text>}
  <View className="flex-row flex-wrap gap-4">
   {visible.map(p=><View key={identity(p)+p.id} className="min-w-[240px] flex-1 gap-3 rounded-xl border border-neutral-800 bg-neutral-900 p-5">
    <View className="flex-row items-center gap-2"><HarnessIcon agent={p.agent}/><Text className="text-base font-semibold text-white">{p.name}</Text></View>
    <Text className="text-xs text-sky-300/70">{harnessLabels[p.agent]??p.agent}{p.subagent||p.jobAgent?' · worker':' · session'}{p.host?' · remote':''}</Text>
    <Text numberOfLines={1} className="text-xs text-neutral-400">{projectDisplayLabel(projectFolder(p),p.chatTitle)||'Project folder unavailable'}</Text>
    <Text className="text-sm text-emerald-400">{dashboard.error?'Last seen':'Connected'}<Text className="text-neutral-400"> · {p.activity==='busy'||p.busy===true?'Busy':p.activity==='idle'||p.busy===false?'Idle':'activity unknown'}</Text></Text>
    <Text selectable className="text-xs text-neutral-400">{p.host||'Local'} · {dashboard.error?'Registration unknown':'Registered'} · {p.sessionId||'Native ID unknown'}</Text>
    {!dashboard.error&&!p.host&&peers.filter(other=>other.name===p.name).length===1&&dashboard.requests?.some(r=>r.askers?.some(a=>a.session===p.name)||r.owner===p.name)&&<a href="#/waiting">Waiting for input · Review request</a>}
    {!dashboard.error&&!p.host&&!p.jobAgent&&!!p.sessionId&&<Assignment peer={p}/>}
    {!dashboard.error&&!p.host&&!p.jobAgent&&!p.subagent&&!!p.sessionId&&<SessionSettings peer={p}/>}
    {!dashboard.error&&!p.jobAgent&&!p.subagent&&<OwnerChat peer={p}/>}
   {!dashboard.error&&!p.jobAgent&&!p.host&&<Pressable accessibilityRole="button" accessibilityLabel={`Message ${p.name}`} onPress={()=>onMessage(p)}>
     <Text className="text-sm text-sky-300">Open direct message</Text>
   </Pressable>}
    <Pressable accessibilityRole="button" accessibilityLabel={`Details for ${p.name}`}
 aria-expanded={expanded===p.id} onPress={()=>setExpanded(expanded===p.id?null:p.id)}>
 <Text className="text-sm text-sky-300">{expanded===p.id?'Hide details':'Details'}</Text>
 </Pressable>
 {expanded===p.id&&<View className="gap-3 border-t border-neutral-800 pt-3">
   {!!p.cwd&&p.cwd!==projectFolder(p)&&<Text selectable className="text-xs text-neutral-400">{p.cwd}</Text>}
   {!!p.startedAt&&<Text className="text-xs text-neutral-400">Connected since {new Date(p.startedAt).toLocaleString()}</Text>}

 </View>}</View>)}</View></View>;
}
const sections = [
 {id:'general',label:'Agent settings',icon:'agents'},
 {id:'features',label:'Optional features',icon:'settings'},
 {id:'connections',label:'Connections',icon:'bridge'},
] as const;

export function Config(){
 const [index,setIndex]=useState(0);
 const tabs=useRef<(HTMLButtonElement|null)[]>([]);
 const section=sections[index]??sections[0];
 return <View className="gap-5">
  <div role="tablist" aria-label="Configuration" className="bridge-subnavigation">
   {sections.map((tab,i)=><button key={tab.id} type="button" role="tab"
    id={'config-tab-'+tab.id} aria-controls={'config-panel-'+tab.id}
    aria-selected={index===i} tabIndex={index===i?0:-1}
    className="bridge-section-link" ref={node=>{tabs.current[i]=node;}}
    onClick={()=>setIndex(i)} onKeyDown={event=>{
     const offsets={ArrowRight:1,ArrowLeft:-1};
     const offset=offsets[event.key as keyof typeof offsets];
     const next=event.key==='Home'?0:event.key==='End'?sections.length-1:
      offset===undefined?null:(i+offset+sections.length)%sections.length;
     if(next===null)return;
     event.preventDefault();
     setIndex(next);
     tabs.current[next]?.focus();
    }}>
    <NavigationIcon page={tab.icon} fallback=""/>{tab.label}
   </button>)}
  </div>
  {sections.map(tab=><div key={tab.id} id={'config-panel-'+tab.id} role="tabpanel"
   aria-labelledby={'config-tab-'+tab.id} hidden={tab.id!==section.id}>
   {tab.id==='connections'&&tab.id===section.id&&<Diagnostics/>}
   {tab.id===section.id&&<>
    {tab.id==='general'&&<Participation/>}
    <NativeSettings section={section.id}/>
   </>}
  </div>)}
 </View>;
}
