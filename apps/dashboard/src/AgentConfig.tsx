import { NavigationIcon } from './NavigationIcon';
import { useEffect, useRef, useState } from 'react';
import { View, Text, Pressable } from 'react-native';
import { HarnessIcon } from './HarnessIcon';
import { projectDisplayLabel, projectFolder, projectFolderKey } from './project-label';
type Peer={
 id:string;name:string;agent:string;cwd?:string;projectRoot?:string;chatTitle?:string|null;startedAt?:number;
 activity?:'busy'|'idle'|null;busy?:boolean;subagent?:boolean;jobAgent?:boolean;host?:string;
};
const harnessLabels:Record<string,string>={
 codex:'Codex',claude:'Claude Code',antigravity:'Antigravity',dsh:'DeepSeek Harness',opencode:'OpenCode',muse:'Muse',
};
function projectKey(peer:Peer){
 return JSON.stringify([peer.host??'',projectFolderKey(projectFolder(peer))]);
}
const filterStyle={minWidth:0,maxWidth:'100%',minHeight:44,padding:8,border:'1px solid #666',borderRadius:8,background:'#222',color:'#eee'};
const connectionPrompt='Use AB.CDE to check this chat’s connection and report its peer name and project folder. Use the peers tool and keep this chat open.';

export function Agents({ onMessage }: { onMessage: (recipient: string) => void }) {
 const [harness,setHarness]=useState('');
 const [project,setProject]=useState('');
 const [copied,setCopied]=useState(false);
 const [expanded, setExpanded] = useState<string | null>(null);
 const [peers,setPeers]=useState<Peer[]>([]),[running,setRunning]=useState(0),[busy,setBusy]=useState(true),[error,setError]=useState('');
 const pending=useRef<AbortController|null>(null);
 async function load(background=false) {
  if(background&&pending.current)return;
  pending.current?.abort();
  const controller=new AbortController();
  pending.current=controller;
  if(!background){setBusy(true);setError('');}
  try {
   const response=await fetch('/api/state',{
    credentials:'same-origin',
    signal:AbortSignal.any([controller.signal,AbortSignal.timeout(10000)]),
   });
   if(!response.ok)throw Error();
   const state=await response.json();
   if(controller.signal.aborted)return;
   setPeers(Array.isArray(state.peers)?state.peers.filter((peer:Peer)=>peer.agent!=='other'):[]);
   setRunning((state.runs??[]).filter((run:{status:string})=>run.status==='running').length);
   setError('');
  } catch {
   if(!controller.signal.aborted)setError('Agent status could not be loaded.');
  } finally {
   if(pending.current===controller){pending.current=null;setBusy(false);}
  }
 }
 useEffect(()=>{
  const refreshVisible=()=>{if(!document.hidden)void load(true);};
  void load();
  document.addEventListener('visibilitychange',refreshVisible);
  window.addEventListener('focus',refreshVisible);
  const timer=window.setInterval(refreshVisible,15000);
  return ()=>{
   window.clearInterval(timer);
   window.removeEventListener('focus',refreshVisible);
   document.removeEventListener('visibilitychange',refreshVisible);
   pending.current?.abort();
   pending.current=null;
  };
 },[]);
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
 const visible=harnessPeers.filter(peer=>!project||projectKey(peer)===project);
 return <View className="gap-4">
  <View className="flex-row flex-wrap items-center justify-between gap-3">
   <Text className="text-sky-300/70">{visible.length} shown · {peers.length} connected · {running} running jobs</Text>
   <Pressable accessibilityRole="button" disabled={busy} onPress={()=>void load()} className="min-h-11 justify-center rounded-lg border border-neutral-600 px-4">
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
  {!!error&&<Text accessibilityRole="alert" className="text-red-300">{error}</Text>}
  {!busy&&!error&&!visible.length&&<Text className="text-neutral-400">{harness||project?'No connected chats match these filters.':'No agents connected.'}</Text>}
  <View className="flex-row flex-wrap gap-4">
   {visible.map(p=><View key={p.id} className="min-w-[240px] flex-1 gap-3 rounded-xl border border-neutral-800 bg-neutral-900 p-5">
    <View className="flex-row items-center gap-2"><HarnessIcon agent={p.agent}/><Text className="text-base font-semibold text-white">{p.name}</Text></View>
    <Text className="text-xs text-sky-300/70">{harnessLabels[p.agent]??p.agent}{p.subagent||p.jobAgent?' · worker':' · session'}{p.host?' · remote':''}</Text>
    <Text numberOfLines={1} className="text-xs text-neutral-400">{projectDisplayLabel(projectFolder(p),p.chatTitle)||'Project folder unavailable'}</Text>
    <Text className="text-sm text-emerald-400">Connected<Text className="text-neutral-400"> · {p.activity==='busy'||p.busy===true?'Busy':p.activity==='idle'||p.busy===false?'Idle':'activity unknown'}</Text></Text>
    <Pressable accessibilityRole="button" accessibilityLabel={`Details for ${p.name}`}
 aria-expanded={expanded===p.id} onPress={()=>setExpanded(expanded===p.id?null:p.id)}>
 <Text className="text-sm text-sky-300">{expanded===p.id?'Hide details':'Details'}</Text>
 </Pressable>
 {expanded===p.id&&<View className="gap-3 border-t border-neutral-800 pt-3">
   {!!p.cwd&&p.cwd!==projectFolder(p)&&<Text selectable className="text-xs text-neutral-400">{p.cwd}</Text>}
   {!!p.startedAt&&<Text className="text-xs text-neutral-400">Connected since {new Date(p.startedAt).toLocaleString()}</Text>}
   {!p.jobAgent&&!p.host&&<Pressable accessibilityRole="button" accessibilityLabel={`Message ${p.name}`} onPress={()=>onMessage(p.name)}>
     <Text className="text-sm text-sky-300">Open direct message</Text>
   </Pressable>}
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
   {tab.id===section.id&&<iframe title={section.label} className="bridge-frame"
    src={'/classic/?embedded=1#/'+(section.id==='connections'?'network':'')} onLoad={event=>{
     const doc=event.currentTarget.contentDocument;
     if(!doc)return;
     const style=doc.createElement('style');
     style.textContent='.wrap{max-width:none!important;margin:0!important;padding:20px!important}#mbar,#send,.send{display:none!important}'+
      (section.id==='connections'?'':'#overview>*{display:none!important}'+(section.id==='features'?
       '#overview>#extensionSettings{display:block!important}':
       '#overview>.block:has(#defaultsBox),#overview>.block:has(#ovModels),#overview>#sessionParticipation{display:block!important}'));
     doc.head.appendChild(style);
    }}/>}
  </div>)}
 </View>;
}
