import { Workspace, readGroups } from './src/Workspace';
import { projectFolder, projectFolderKey } from './src/project-label';
import { Agents, Config } from './src/AgentConfig';
import { Jobs } from './src/Jobs';
import { NavigationIcon } from './src/NavigationIcon';
import { HarnessIcon } from './src/HarnessIcon';
import { Communication } from './src/Communication';
import { useEffect, useRef, useState } from 'react';
import { View, Text, Pressable, ScrollView, TextInput } from 'react-native';

type Session = { id:string; nativeSessionId:string; name:string; agent:string; project:string; granted:boolean; startedAt:number };
type Listing = { version:string; enabled:boolean; sessions:Session[]; asOf:number };
type Snapshot = { version:string; session:Session; source:string; asOf:number; metrics:{inputTokens:number|null;outputTokens:number|null;windowTokens:number|null;percent:number|null}; events:{id:string;at:number;kind:string;summary:string;evidenceRef:string}[];missingEvidence:string[];truncated:boolean };
type Page = 'overview'|'context'|'jobs'|'messages'|'agents'|'settings';
const navigation: [Page,string,string][] = [['agents','Agents','A'],['messages','Bridge','B'],['context','Collaboration','C'],['jobs','Development','D'],['settings','Environment','E']];
const pageFromHash=():Page=>{const key=location.hash.replace(/^#\/?/,'');return key==='overview'?'overview':navigation.find(([page])=>page===key)?.[0]??'agents';};
const clock=(at:number)=>new Date(at).toLocaleTimeString([], {hour:'2-digit',minute:'2-digit'});
const number=(v:number|null|undefined)=>v==null?'—':v.toLocaleString();
const evidenceText=(s:string)=>({native_token_metrics_not_collected:'Native token readings are not available in this snapshot.',journal_is_partial_not_a_transcript:'Bridge activity is a partial record, not the full native conversation.',journal_unavailable_or_unreadable:'Saved Bridge activity could not be read.',no_matching_registration_events_in_bounded_journal:'No saved events match this session in the selected range.'}[s]??s.replaceAll('_',' '));
async function request(path:string, body?:unknown, signal?:AbortSignal) {
 const response=await fetch('/api/extensions/'+path,{method:body===undefined?'GET':'POST',credentials:'same-origin',headers:{'x-agent-bridge':'1','content-type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)}),signal:signal??AbortSignal.timeout(10000)});
 if(!response.ok) throw new Error(response.status===403?'Access is off or this session is no longer connected. Refresh before trying again.':`Request failed (${response.status}). Your existing state is retained.`);
 return response.json();
}
function Button({label,onPress,subtle=false,disabled=false}:{label:string;onPress:()=>void;subtle?:boolean;disabled?:boolean}) {
 return <Pressable accessibilityRole="button" accessibilityLabel={label} disabled={disabled} onPress={onPress} className={`rounded-lg border px-4 py-2.5 ${disabled?'opacity-40':''} ${subtle?'border-neutral-700 bg-neutral-900 hover:bg-neutral-800':'border-neutral-200 bg-neutral-100 hover:bg-white'}`}><Text className={`text-sm font-semibold ${subtle?'text-neutral-200':'text-neutral-950'}`}>{label}</Text></Pressable>;
}
function Copy({value,label='Copy'}:{value:string;label?:string}) {
 const [state,setState]=useState(label);
 useEffect(()=>setState(label),[value,label]);
 return <Button subtle label={state} onPress={()=>{void navigator.clipboard.writeText(value).then(()=>setState('Copied'),()=>setState('Select text to copy'));}}/>;
}
function Metric({label,value,detail}:{label:string;value:string;detail:string}) {
 return <View className="min-w-[140px] flex-1 rounded-xl border border-neutral-800 bg-neutral-900 p-5"><Text className="text-xs uppercase tracking-widest text-neutral-400">{label}</Text><Text className="mt-3 text-3xl font-semibold text-emerald-400">{value}</Text><Text className="mt-2 text-xs text-sky-300/60">{detail}</Text></View>;
}
export default function App() {
 const [page,setPage]=useState<Page>(pageFromHash);
 const [hasOpenedMessages,setHasOpenedMessages]=useState(page==='messages');
 const [recipient,setRecipient]=useState('');
 const [drafts,setDrafts]=useState(()=>new Map<string,string>());
 function setDraft(forRecipient:string,value:string,expected?:string) {
  setDrafts(current=>{
   if (expected!==undefined && current.get(forRecipient)!==expected) return current;
   const next=new Map(current);
   if(value)next.set(forRecipient,value);
   else next.delete(forRecipient);
   return next;
  });
 }
 const [listing,setListing]=useState<Listing|null>(null),[selected,setSelected]=useState<Session|null>(null),[snapshot,setSnapshot]=useState<Snapshot|null>(null);
 const [busy,setBusy]=useState(false),[error,setError]=useState(''),[filter,setFilter]=useState('');
 const [projectPaths,setProjectPaths]=useState<Record<string,string>>({});
 const [sharedGroups,setSharedGroups]=useState(readGroups);
 const generation=useRef(0), pending=useRef<AbortController|null>(null);
 async function refresh() {
  const gen=++generation.current;
  pending.current?.abort();
  const controller=new AbortController();
  pending.current=controller;
  const signal=AbortSignal.any([controller.signal,AbortSignal.timeout(10000)]);
  setBusy(true);
  setError('');
  try {
   const next: Listing=await request('context',undefined,signal);
   if(gen!==generation.current)return;
   setListing(next);
   setSharedGroups(readGroups());
   try {
    const response=await fetch('/api/state',{credentials:'same-origin',signal});
    if(!response.ok) throw new Error();
    const {peers}=await response.json() as {peers:{id:string;sessionId?:string;projectRoot?:string;cwd?:string;host?:string}[]};
    if(gen!==generation.current)return;
    setProjectPaths(Object.fromEntries(next.sessions.flatMap(session=>{
     const peer=peers.find(item=>!item.host&&item.id===session.id&&item.sessionId===session.nativeSessionId);
     return peer?[[session.id,projectFolder(peer)]]:[];
    })));
   } catch {
    if(gen===generation.current)setProjectPaths({});
   }
   const current=selected&&next.sessions.find(session=>session.id===selected.id&&session.nativeSessionId===selected.nativeSessionId);
   setSelected(current||null);
   setSnapshot(null);
   if(selected&&!current){
    setError('The selected session is no longer connected. Choose a connected session.');
   }else if(current&&next.enabled&&current.granted){
    const value=await request('context/'+encodeURIComponent(current.id),undefined,signal);
    if(gen===generation.current)setSnapshot(value);
   }
  }catch(e){
   if(gen===generation.current&&!controller.signal.aborted)setError((e as Error).message);
  }finally{
   if(gen===generation.current)setBusy(false);
  }
 }
 useEffect(()=>{if(page==='context')void refresh();if(page==='messages')setHasOpenedMessages(true);},[page]);
 useEffect(()=>()=>pending.current?.abort(),[]);
 useEffect(()=>{const sync=()=>setPage(pageFromHash());window.addEventListener('hashchange',sync);return()=>window.removeEventListener('hashchange',sync);},[]);
 async function choose(session:Session) {
  const gen=++generation.current;pending.current?.abort();setSelected(session);setSnapshot(null);setError('');
  if(!session.granted||!listing?.enabled)return;
  const controller=new AbortController();pending.current=controller;setBusy(true);
  try {const value=await request('context/'+encodeURIComponent(session.id),undefined,AbortSignal.any([controller.signal,AbortSignal.timeout(10000)]));if(gen===generation.current)setSnapshot(value);}
  catch(e){if(gen===generation.current&&!controller.signal.aborted)setError((e as Error).message);}finally{if(gen===generation.current)setBusy(false);}
 }
 async function enable(scope: 'dashboard' | 'session') {
  if (!selected || busy) return;
  const session = selected, gen = ++generation.current;
  setBusy(true);
  setError('');
  let writeFailed = false;
  try {
   if (scope === 'dashboard') {
    await request('settings', {enabled:{contextDashboard:true}});
   } else {
    const path = 'sessions/' + encodeURIComponent(session.id);
    const current = await request(path);
    await request(path, {enabled:{...current.enabled,contextDashboard:true}});
   }
  } catch {
   writeFailed = true;
  }
  try {
   const next: Listing = await request('context');
   if (gen !== generation.current) return;
   const current = next.sessions.find(item => item.id === session.id);
   setListing(next);
   setSelected(current ?? null);
   setSnapshot(null);
   if (!current) setError('The selected session disconnected. Choose a connected session.');
   else if (writeFailed) setError('The request did not complete. The access settings shown below were checked again.');
   else if (next.enabled && current.granted) await choose(current);
  } catch {
   if (gen === generation.current) {
    setListing(null);
    setSelected(null);
    setSnapshot(null);
    setError('Context access could not be verified. Refresh before making another change.');
   }
  } finally {
   if (gen === generation.current) setBusy(false);
  }
 }
 async function setProjectContext(members:Session[], enabled:boolean) {
  if(busy||!members.length)return;
  setBusy(true);setError('');
  let failed=false;
  try {
   await request('context/project-access',{enabled,sessions:members.map(({id,nativeSessionId,startedAt})=>({id,nativeSessionId,startedAt}))});
  }catch{failed=true;}
  await refresh();
  if(failed)setError('Project Context could not be updated. Review the refreshed sessions and try again.');
 }
 function navigate(next:Page){setPage(next);location.hash='#/'+next;}
 function messagePeer(recipient:string){
  setRecipient(recipient);
  navigate('messages');
 }
 const sessions=(listing?.sessions??[]).filter(s=>(s.name+' '+s.agent+' '+s.project).toLowerCase().includes(filter.toLowerCase()));
 const contextGroups=new Map<string,{label:string;members:Session[]}>();
 for(const session of listing?.sessions??[]){
  const path=projectPaths[session.id];
  const links=path?sharedGroups.filter(group=>group.projects.some(project=>projectFolderKey(project)===projectFolderKey(path))):[];
  for(const group of links.length?links:[{id:path?'path:'+projectFolderKey(path):'session:'+session.id,name:session.project||session.name}]){
   const entry=contextGroups.get(group.id)??{label:group.name,members:[]};
   entry.members.push(session);
   contextGroups.set(group.id,entry);
  }
 }
 const title={agents:'Agents',messages:'Communication',context:'Collaboration',jobs:'Tasks',overview:'Workspace',settings:'Config'}[page];
 const exportText=snapshot?JSON.stringify({session:snapshot.session,source:snapshot.source,asOf:snapshot.asOf,metrics:snapshot.metrics,events:snapshot.events,missingEvidence:snapshot.missingEvidence},null,2):'';
 return <View style={{width:"100%",minWidth:0}} className="min-h-screen bg-[#111111]">
  <View className="bridge-header w-full border-b border-neutral-800 bg-[#161616] px-5 py-4 md:px-9">
   <a href="#/agents" style={{textDecoration:'none',justifySelf:'start'}}><View className="flex-row items-center gap-3"><img src="/workspace/brand/abcde-icon.svg" alt="AB:CDE logo" width={54} height={36}/><View style={{maxWidth:190,minWidth:0,alignItems:'flex-start'}}><Text className="text-xl font-semibold text-amber-300">AB:CDE</Text></View></View></a>
   <nav aria-label="Main navigation" className="bridge-navigation">
    {navigation.map(([key,label,n])=>{
     const active=page===key||(key==='jobs'&&page==='overview');
     return <a key={key} href={'#/'+key} aria-current={active?'page':undefined} className="bridge-section-link">
      <NavigationIcon page={key==='messages'?'bridge':key==='context'?'collaboration':key} fallback={n}/>
      {label}
     </a>;
    })}
   </nav>
   <View aria-hidden={true}/>
  </View>
  <View role="main" className="min-w-0 flex-1">
   <View className="flex-row flex-wrap items-center justify-between gap-3 border-b border-neutral-800 px-5 py-5 md:px-9"><Text className="text-sm text-neutral-400">AB:CDE <Text className="text-neutral-600"> / </Text><Text className="text-neutral-100">{title}</Text></Text><View className="gap-2"><Text className="text-xs text-sky-300/70">Collaborative Development Environment</Text><View className="flex-row items-center gap-2"><View className="h-1.5 w-1.5 rounded-full bg-neutral-300"/><Text className="text-xs text-neutral-400">Local connection · {listing?'observed '+clock(listing.asOf):'not loaded'}</Text></View></View></View>
   <ScrollView className="flex-1" contentContainerClassName="p-5 md:p-9">
    <View className="mb-7 flex-row flex-wrap items-start justify-between gap-4"><View className="min-w-0 flex-1 max-w-2xl"><Text accessibilityRole="header" className="text-3xl font-semibold tracking-tight text-white">{title}</Text></View>{page==='context'&&<Button label={busy?'Loading…':'Refresh'} subtle disabled={busy} onPress={()=>void refresh()}/>}</View>
    {(page==='overview'||page==='jobs')&&<nav aria-label="Development navigation" className="bridge-subnavigation">
     <a href="#/overview" aria-current={page==='overview'?'page':undefined} className="bridge-section-link">Workspace</a>
     <a href="#/jobs" aria-current={page==='jobs'?'page':undefined} className="bridge-section-link">Tasks</a>
    </nav>}
    {page==='context'&&!!error&&<View role="alert" className="mb-5 rounded-xl border border-red-800 bg-red-950 p-4"><Text className="text-sm text-red-200">{error}</Text></View>}
    {page==='overview'&&<Workspace/>}
    {page==='context'&&<Workspace onGroupsChanged={setSharedGroups} contextControl={group=>{
     const keys=new Set(group.projects.map(projectFolderKey));
     const members=(listing?.sessions??[]).filter(session=>keys.has(projectFolderKey(projectPaths[session.id]??'')));
     const enabled=members.filter(member=>member.granted&&listing?.enabled).length;
     const allEnabled=members.length>0&&enabled===members.length;
     return <View className="flex-row flex-wrap items-center gap-2">
      <Text className="text-sm text-neutral-400">{enabled} of {members.length} connected sessions with Context enabled</Text>
      <Button subtle label={`${allEnabled?'Disable':'Enable'} Context for ${group.name}`} disabled={busy||!members.length} onPress={()=>void setProjectContext(members,!allEnabled)}/>
     </View>;
    }}/>}
    {page==='context'&&<nav aria-label="Collaboration options" className="bridge-subnavigation">
     <a href="#/messages" className="bridge-section-link">Communication</a>
     <a href="#/settings" className="bridge-section-link">Agent settings</a>
    </nav>}
    {page==='context'&&<View className="gap-5 xl:flex-row">
     <View className="rounded-xl border border-neutral-800 bg-[#171717] p-4 xl:w-80"><Text className="mb-3 text-xs font-semibold uppercase tracking-widest text-neutral-400">Sessions · {sessions.length}</Text><TextInput accessibilityLabel="Filter connected sessions" placeholder="Filter name, agent or project" placeholderTextColor="#a3a3a3" value={filter} onChangeText={setFilter} className="mb-4 rounded-lg border border-neutral-700 bg-neutral-900 px-3 py-3 text-sm text-white"/>
      {!listing&&<Text className="py-4 text-sm text-neutral-400">{busy?'Loading connected sessions…':'No snapshot loaded. Use Refresh.'}</Text>}
      {listing&&!sessions.length&&<Text className="py-4 text-sm leading-6 text-neutral-400">{filter?'No matching connected sessions.':'No eligible chats are connected. Open AB.CDE in the chat you want to use, then refresh.'}</Text>}
      {[...contextGroups].map(([key, group])=>{
       const visible=group.members.filter(member=>sessions.includes(member)||group.label.toLowerCase().includes(filter.toLowerCase()));
       if(!visible.length)return null;
       return <View key={key} className="mb-4 gap-2 rounded-lg border border-neutral-800 p-2">
        <Text accessibilityRole="header" className="text-sm font-semibold text-white">{group.label}</Text>
        {visible.map(s=><Pressable key={s.id} accessibilityRole="button" accessibilityLabel={'Select '+s.name} accessibilityState={{selected:selected?.id===s.id}} disabled={busy} onPress={()=>void choose(s)} className={`mb-2 rounded-lg border p-4 ${selected?.id===s.id?'border-neutral-500 bg-neutral-800':'border-transparent hover:bg-neutral-900'}`}><View className="flex-row justify-between gap-2"><View className="min-w-0 flex-1 flex-row items-center gap-2"><HarnessIcon agent={s.agent}/><Text className="text-sm font-semibold text-neutral-100">{s.name}</Text></View><Text className="text-xs text-neutral-400">{s.agent}</Text></View><Text numberOfLines={1} className="mt-2 text-xs text-neutral-400">{s.project||'Project not reported'}</Text><Text className={`mt-3 text-xs ${s.granted&&listing?.enabled?'text-emerald-400':'text-neutral-400'}`}>{s.granted&&listing?.enabled?'Context enabled':'Context off'}</Text></Pressable>)}
       </View>;
      })}
     </View>
     <View className="min-w-0 flex-1 rounded-xl border border-neutral-800 bg-[#171717] p-5 md:p-6">
      {!selected?<View className="min-h-72 items-center justify-center py-12"><Text className="text-3xl text-neutral-600">⌘</Text><Text className="mt-5 text-lg font-semibold text-neutral-200">Choose a session to begin</Text><Text className="mt-3 max-w-sm text-center text-sm leading-6 text-neutral-400">Select a connected session below its shared project to view its snapshot.</Text></View>:<>
       <View className="mb-5 flex-row flex-wrap justify-between gap-3"><View className="min-w-0 flex-1"><View className="flex-row items-center gap-2"><HarnessIcon agent={selected.agent} size={24}/><Text className="text-lg font-semibold text-white">{selected.name}</Text></View><Text selectable className="mt-2 text-xs text-neutral-400">{selected.nativeSessionId}</Text></View><Copy value={selected.nativeSessionId} label="Copy session ID"/></View>
       {(!selected.granted||!listing?.enabled)?<View className="gap-3 rounded-lg border border-neutral-700 bg-neutral-900 p-5">
        <Text className="text-base font-semibold text-neutral-100">Context access</Text>
        <Text className="text-sm text-neutral-300">Dashboard availability {listing?.enabled?'on':'off'}</Text>
        <Text className="text-sm text-neutral-300">Selected session access {selected.granted?'on':'off'}</Text>
        <Button label={listing?.enabled?'Enable access for this session':'Enable Context availability'} disabled={busy}
         onPress={()=>void enable(listing?.enabled?'session':'dashboard')}/>
       </View>:busy?<Text className="py-8 text-neutral-400">Reading the selected saved snapshot…</Text>:snapshot?<>
        <View className="mb-5 flex-row flex-wrap gap-3"><Metric label="Input tokens" value={number(snapshot.metrics.inputTokens)} detail="Reported, never estimated"/><Metric label="Window used" value={snapshot.metrics.percent==null?'—':snapshot.metrics.percent.toFixed(1)+'%'} detail={snapshot.metrics.windowTokens==null?'Model window not reported':number(snapshot.metrics.windowTokens)+' token window'}/></View>
        <View className="mb-5 flex-row flex-wrap items-center justify-between gap-3"><Text className="text-xs text-neutral-400">Saved snapshot · {snapshot.source} · {clock(snapshot.asOf)}</Text><Copy value={exportText} label="Copy redacted handoff"/></View>
        {snapshot.missingEvidence.map((m,i)=><Text key={i} className="mb-2 text-xs leading-5 text-neutral-400">— {evidenceText(m)}</Text>)}
        <Text className="mb-3 mt-6 text-xs font-semibold uppercase tracking-widest text-neutral-400">Evidence & activity</Text>
        {!snapshot.events.length&&<Text className="rounded-lg border border-dashed border-neutral-700 p-5 text-sm leading-6 text-neutral-400">No retained events for this exact session. Nothing has been fabricated or imported.</Text>}
        {snapshot.events.map(e=><View key={e.id} className="border-t border-neutral-800 py-4"><View className="mb-2 flex-row justify-between"><Text className="text-xs uppercase tracking-wider text-neutral-400">{e.kind}</Text><Text className="text-xs text-neutral-400">{clock(e.at)}</Text></View><Text selectable className="text-sm leading-6 text-neutral-200">{e.summary}</Text><Text selectable className="mt-2 text-xs text-neutral-400">{e.evidenceRef}</Text></View>)}
        {snapshot.truncated&&<Text className="mt-4 text-xs text-neutral-400">Bounded snapshot. Older or oversized events were omitted.</Text>}
       </>:<Text className="text-sm text-neutral-400">Snapshot unavailable. Refresh to recheck the connection.</Text>}
      </>}
     </View>
    </View>}
    {(hasOpenedMessages||page==='messages')&&<div hidden={page!=='messages'}><Communication recipient={recipient} draft={drafts.get(recipient)??''} onRecipient={setRecipient} onDraft={setDraft}/></div>}
    {page==='jobs'&&<Jobs onMessage={messagePeer}/>}
    {page==='agents'&&<Agents onMessage={messagePeer}/>}
    {page==='settings'&&<Config/>}
    <View className="mt-10 flex-row flex-wrap justify-between gap-3 border-t border-neutral-800 pt-5"><Text className="text-xs text-neutral-600">Agent Bridge: Collaborative Development Environment</Text><a href="https://github.com/rennerdo30/agent-bridge" target="_blank" rel="noreferrer" style={{color:'#888',fontSize:12}}>Built on agent-bridge by rennerdo30 ↗</a><a href="/workspace/THIRD_PARTY_NOTICES.txt" style={{color:'#888',fontSize:12}}>Licenses</a></View>
   </ScrollView>
  </View>
 </View>;
}
