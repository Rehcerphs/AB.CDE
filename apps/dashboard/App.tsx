import { TabState } from './src/tab-state';
import { objectTarget } from './src/object-links';
import { ProjectActivity } from './src/ProjectActivity';
import { ThemeSelector } from './src/Theme';
import { History } from './src/History';
import { Capacity } from './src/Capacity';
import { Overview } from './src/Overview';
import { useDashboard } from './src/dashboard-state';
import { identity, memberships, type Peer } from './src/directory';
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
const projectTabs = {overview:'Overview',sessions:'Sessions',activity:'Activity',sharing:'Shared context',files:'Files and folders',git:'Git changes',trees:'Branches and worktrees'};
type ProjectTab=keyof typeof projectTabs;
function projectTabFromHash():ProjectTab{
 const key=location.hash.split('/')[2]??'';
 return Object.hasOwn(projectTabs,key)?key as ProjectTab:'overview';
}
type Page = 'search'|'decisions'|'capacity'|'home'|'waiting'|'overview'|'context'|'jobs'|'messages'|'agents'|'settings';
const navigation: [Page,string,string][] = [['agents','Agents','A'],['messages','Bridge','B'],['context','Collaboration','C'],['jobs','Development','D'],['settings','Environment','E']];
const pageFromHash=():Page=>{const key=location.hash.split('?')[0]!.replace(/^#\/?/,'');if(key.startsWith('context/'))return 'context';
 return key==='search'||key==='decisions'||key==='capacity'||key==='overview'||key==='waiting'?key:navigation.find(([page])=>page===key)?.[0]??'home';};
const clock=(at:number)=>new Date(at).toLocaleTimeString([], {hour:'2-digit',minute:'2-digit'});
const number=(v:number|null|undefined)=>v==null?'—':v.toLocaleString();
const evidenceText=(s:string)=>({native_token_metrics_not_collected:'Native token readings are not available in this snapshot.',journal_is_partial_not_a_transcript:'Bridge activity is a partial record, not the full native conversation.',journal_unavailable_or_unreadable:'Saved Bridge activity could not be read.',no_matching_registration_events_in_bounded_journal:'No saved events match this session in the selected range.'}[s]??s.replaceAll('_',' '));
function sameSession(a:Session,b:Session){
 return a.id===b.id&&a.nativeSessionId===b.nativeSessionId&&a.agent===b.agent&&a.startedAt===b.startedAt;
}
async function readSnapshot(session:Session,signal:AbortSignal){
 const snapshot:Snapshot=await request('context/'+encodeURIComponent(session.id),undefined,signal);
 if(!snapshot.session||!sameSession(snapshot.session,session))throw Error('Session changed. Refresh and choose the intended registration.');
 return snapshot;
}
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
 const [tab,setTab]=useState(projectTabFromHash);
 const [target,setTarget]=useState(objectTarget);
 const [page,setPage]=useState<Page>(pageFromHash);
 const [hasOpenedMessages,setHasOpenedMessages]=useState(page==='messages');
 const dashboard=useDashboard(page);
 const [recipient,setRecipient]=useState<Peer>();
 const [conversation,setConversation]=useState('');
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
    const roster=await response.json() as {peers:Peer[];rosterConfirmed?:boolean;brokerState:string};
    if(!(roster.rosterConfirmed??roster.brokerState==='running'))throw Error('Roster unavailable');
    const {peers}=roster;
    if(gen!==generation.current)return;
    setProjectPaths(Object.fromEntries(next.sessions.flatMap(session=>{
     const peer=peers.find(item=>!item.host&&item.id===session.id&&item.sessionId===session.nativeSessionId&&item.agent===session.agent&&item.startedAt===session.startedAt);
     return peer?[[session.id,projectFolder(peer)]]:[];
    })));
   } catch {
    if(gen!==generation.current)return;
    setProjectPaths({});
    throw Error('Cannot confirm project membership. Refresh before changing Context.');
   }
   const current=selected&&next.sessions.find(session=>sameSession(session,selected));
   setSelected(current||null);
   setSnapshot(null);
   if(selected&&!current){
    setError('The selected session is no longer connected. Choose a connected session.');
   }else if(current&&next.enabled&&current.granted){
    const value=await readSnapshot(current,signal);
    if(gen===generation.current)setSnapshot(value);
   }
  }catch(e){
   if(gen===generation.current&&!controller.signal.aborted){setListing(null);setSelected(null);setSnapshot(null);setError((e as Error).message);}
  }finally{
   if(gen===generation.current)setBusy(false);
  }
 }
 useEffect(()=>{if(page==='context')void refresh();if(page==='messages')setHasOpenedMessages(true);},[page,tab]);
 useEffect(()=>()=>pending.current?.abort(),[]);
 useEffect(()=>{const sync=()=>{setPage(pageFromHash());setTarget(objectTarget());setTab(projectTabFromHash());};window.addEventListener('hashchange',sync);return()=>window.removeEventListener('hashchange',sync);},[]);
 async function choose(session:Session) {
  const gen=++generation.current;pending.current?.abort();setSelected(session);setSnapshot(null);setError('');
  if(!session.granted||!listing?.enabled){setBusy(false);return;}
  const controller=new AbortController();pending.current=controller;setBusy(true);
  try {const value=await readSnapshot(session,AbortSignal.any([controller.signal,AbortSignal.timeout(10000)]));if(gen===generation.current)setSnapshot(value);}
  catch(e){if(gen===generation.current&&!controller.signal.aborted)setError((e as Error).message);}finally{if(gen===generation.current)setBusy(false);}
 }
 async function changeContext(members:Session[]|null,enabled:boolean,group=false) {
  if(busy||dashboard.error||!listing||members?.length===0)return;
  if(group&&JSON.stringify(sharedGroups)!==JSON.stringify(readGroups())){
   await refresh();
   setError('Project membership changed. Review the updated sessions before retrying.');
   return;
  }
  setBusy(true);setError('');
  let failed=false;
  try {
   if(members===null)await request('settings',{enabled:{contextDashboard:enabled}});
   else await request('context/project-access',{enabled,sessions:members.map(({id,agent,nativeSessionId,startedAt})=>({id,agent,nativeSessionId,startedAt}))});
  }catch{failed=true;}
  await refresh();
  if(failed)setError('Context update unconfirmed. Review the refreshed grants before retrying.');
 }
 function navigate(next:Page){setPage(next);location.hash='#/'+next;}
 function messagePeer(recipient:Peer){
  setConversation(recipient.name);
  setRecipient(recipient);
  navigate('messages');
 }
 const sessions=(listing?.sessions??[]).filter(s=>(s.name+' '+s.agent+' '+s.project).toLowerCase().includes(filter.toLowerCase()));
 const contextGroups=new Map<string,{label:string;members:Session[]}>();
 for(const session of listing?.sessions??[]){
  const path=projectPaths[session.id];
  const links=memberships(sharedGroups,{...session,sessionId:session.nativeSessionId,cwd:path});
  for(const group of links.length?links:[{id:path?'path:'+projectFolderKey(path):'session:'+session.id,name:session.project||session.name}]){
   const entry=contextGroups.get(group.id)??{label:group.name,members:[]};
   entry.members.push(session);
   contextGroups.set(group.id,entry);
  }
 }
 const titles={capacity:'Capacity',search:'Search history',decisions:'Decisions',home:'Overview',waiting:'Waiting for you',agents:'Agents',messages:'Messages',context:'Projects',jobs:'Tasks',overview:'Workspace',settings:'Settings'};
 const title=titles[page];
 const waiting=dashboard.requests?.filter(item=>item.kind!=='job-question').length;
 useEffect(()=>{
  function legacy(){
   if(location.hash==='#/phones'||location.hash==='#/phone')return location.replace('/classic/?phonesStatus=source_unavailable#/phones');
   if(/^#\/(approvals|network|db|s)(\/|$)/.test(location.hash))location.replace('/classic/'+location.hash);
  }
  legacy();window.addEventListener('hashchange',legacy);
  return ()=>window.removeEventListener('hashchange',legacy);
 },[]);
 const exportText=snapshot?JSON.stringify({session:snapshot.session,source:snapshot.source,asOf:snapshot.asOf,metrics:snapshot.metrics,events:snapshot.events,missingEvidence:snapshot.missingEvidence},null,2):'';
 const destinations=(
   <nav aria-label="Main navigation" className="bridge-navigation">
    {navigation.map(([key,label,n])=>{
     const active=page===key||(key==='context'&&page==='overview');
     return <a key={key} href={'#/'+key} aria-current={active?'page':undefined} className="bridge-section-link">
      <NavigationIcon page={key==='messages'?'bridge':key==='context'?'collaboration':key} fallback={n}/>
      <span>{label}<small>{key==='agents'?'Sessions':titles[key]}</small></span>
     </a>;
    })}
   </nav>
 );
 return <TabState><View style={{width:"100%",minWidth:0}} className="min-h-screen bg-[#111111]">
  <View className="bridge-header w-full border-b border-neutral-800 bg-[#161616] px-5 py-4 md:px-9">
   <a href="#/home" style={{textDecoration:'none',justifySelf:'start'}}><View className="flex-row items-center gap-3"><img src="/workspace/brand/abcde-icon.svg" alt="AB:CDE logo" width={54} height={36}/><View style={{maxWidth:190,minWidth:0,alignItems:'flex-start'}}><Text className="text-xl font-semibold text-amber-300">AB:CDE</Text></View></View></a>
   <nav className="quick-links" aria-label="Dashboard">
    <ThemeSelector/>
    <a href="#/home">Overview</a><a href="#/decisions">Decisions</a>
    <a className="waiting-link" href="#/waiting">{waiting===undefined?'Check queue':waiting+' waiting'}</a>
    <a href="#/search">Search history</a><a href="#/capacity">Capacity</a><a href="/classic/">Classic</a>
   </nav>
  </View>
  <View role="main" className="min-w-0 flex-1">


   <ScrollView className="flex-1" contentContainerClassName="p-5 md:p-9">
    <View className="mb-5 flex-row flex-wrap items-center justify-between gap-4">
     <View className="gap-2">
      <Text accessibilityRole="header" className="text-3xl font-semibold tracking-tight text-white">{title}</Text>
      {page==='home'&&dashboard.data&&!dashboard.error&&<Text className="text-sm text-neutral-300">{dashboard.data.peers.filter(p=>p.agent!=='other').length} connected · {dashboard.data.runs.filter(r=>r.status==='running').length} running · {sharedGroups.length} project groups</Text>}
     </View>
     <Text accessibilityLiveRegion="polite" className={dashboard.error?'text-sm text-amber-300':'text-sm text-neutral-300'}>Bridge · {dashboard.status}{dashboard.at?' · '+clock(dashboard.at):''}</Text>
     {page==='context'&&<Button label={busy?'Loading…':'Refresh'} subtle disabled={busy} onPress={()=>void refresh()}/>}
    </View>
    {destinations}
    {(page==='home'||page==='waiting')&&<Overview dashboard={dashboard} queueOnly={page==='waiting'}/>}
    {page==='capacity'&&<Capacity/>}
    {(page==='search'||page==='decisions')&&<History decisions={page==='decisions'}/>}
    {(page==='overview'||page==='context')&&<nav aria-label="Project views" className="bridge-subnavigation">
     {Object.entries(projectTabs).map(([key,label])=><a key={key} href={'#/context/'+key}
      aria-current={page==='context'&&tab===key?'page':undefined} className="bridge-section-link">{label}</a>)}
    </nav>}
    {page==='context'&&(tab==='files'||tab==='git'||tab==='trees')&&<Workspace section={tab}/>}
    {page==='context'&&tab==='activity'&&<ProjectActivity/>}
    {page==='context'&&tab==='sessions'&&<Agents dashboard={dashboard} onMessage={messagePeer}/>}
    {page==='context'&&!!error&&<View role="alert" className="mb-5 rounded-xl border border-red-800 bg-red-950 p-4"><Text className="text-sm text-red-200">{error}</Text></View>}
    {page==='overview'&&<Workspace/>}
    {page==='context'&&(tab==='overview'||tab==='sharing')&&
     <Text className="mb-3 text-sm text-neutral-300">Context access lets this dashboard read saved Bridge activity. It does not send transcripts or messages to other chats.</Text>}
    {page==='context'&&(tab==='overview'||tab==='sharing')&&listing&&!listing.enabled&&
     <View className="mb-4 gap-2 rounded-xl border border-neutral-700 p-4">
      <Text className="font-semibold text-neutral-100">Context is off across the dashboard</Text>
      <Text className="text-sm text-neutral-300">Turning it on restores existing session grants across all projects. New sessions stay off until you grant access.</Text>
      <Button label="Enable dashboard-wide Context" disabled={busy||dashboard.error} onPress={()=>void changeContext(null,true)}/>
     </View>}
    {page==='context'&&tab==='overview'&&<Workspace onGroupsChanged={setSharedGroups} contextControl={group=>{
     const members=(listing?.sessions??[]).filter(session=>memberships(sharedGroups,{...session,sessionId:session.nativeSessionId,cwd:projectPaths[session.id]}).some(g=>g.id===group.id));
     const connected=dashboard.data?.peers.filter(peer=>!peer.host&&!peer.jobAgent&&!peer.subagent&&peer.agent!=='other'&&memberships(sharedGroups,peer).some(g=>g.id===group.id));
     const current=!!connected&&members.every(s=>connected.some(p=>p.id===s.id&&p.agent===s.agent&&p.startedAt===s.startedAt&&p.sessionId===s.nativeSessionId));
     const enabled=members.filter(member=>member.granted&&listing?.enabled).length;
     const granted=members.filter(m=>m.granted).length;
     const allEnabled=members.length>0&&granted===members.length;
     const revoke=allEnabled||(!listing?.enabled&&granted>0);
     return <View className="flex-row flex-wrap items-center gap-2">
      <Text className="text-sm text-neutral-400">{dashboard.error?'Unknown':connected?.length??'…'} connected · {listing?members.length:'…'} context eligible · {listing?enabled:'…'} readable</Text>
      {!!members.length&&!current&&<Text className="text-sm text-amber-300">Session membership changed. Refresh before changing access.</Text>}
      {members.length>0&&<Text className="text-sm text-neutral-300">Applies to {members.map(s=>s.name+' ('+s.agent+')').join(', ')} across their linked projects.</Text>}
      <Button subtle label={`${revoke?'Disable':'Enable'} Context for ${group.name}`} disabled={busy||dashboard.error||!current||!members.length||(!listing?.enabled&&!revoke)} onPress={()=>void changeContext(members,!revoke,true)}/>
     </View>;
    }}/>}
    {page==='context'&&tab==='overview'&&<nav aria-label="Collaboration options"  className="bridge-subnavigation">
     <a href="#/messages" className="bridge-section-link">Communication</a>
     <a href="#/settings" className="bridge-section-link">Agent settings</a>
    </nav>}
    {page==='context'&&tab==='sharing'&&<View className="gap-5 xl:flex-row" >
     <View className="rounded-xl border border-neutral-800 bg-[#171717] p-4 xl:w-80"><Text className="mb-3 text-xs font-semibold uppercase tracking-widest text-neutral-400">Sessions · {sessions.length}</Text><TextInput accessibilityLabel="Filter connected sessions" placeholder="Filter name, agent or project" placeholderTextColor="#a3a3a3" value={filter} onChangeText={setFilter} className="mb-4 rounded-lg border border-neutral-700 bg-neutral-900 px-3 py-3 text-sm text-white"/>
      {!listing&&<Text className="py-4 text-sm text-neutral-400">{busy?'Loading connected sessions…':'No snapshot loaded. Use Refresh.'}</Text>}
      {listing&&!sessions.length&&<Text className="py-4 text-sm leading-6 text-neutral-400">{filter?'No matching connected sessions.':'No eligible chats are connected. Open AB.CDE in the chat you want to use, then refresh.'}</Text>}
      {[...contextGroups].map(([key, group])=>{
       const visible=group.members.filter(member=>sessions.includes(member)||group.label.toLowerCase().includes(filter.toLowerCase()));
       if(!visible.length)return null;
       return <View key={key} className="mb-4 gap-2 rounded-lg border border-neutral-800 p-2">
        <Text accessibilityRole="header" className="text-sm font-semibold text-white">{group.label}</Text>
        {visible.map(s=><Pressable key={s.id} accessibilityRole="button" aria-pressed={selected?.id===s.id} disabled={busy} onPress={()=>void choose(s)} className={`mb-2 rounded-lg border p-4 ${selected?.id===s.id?'border-neutral-500 bg-neutral-800':'border-transparent hover:bg-neutral-900'}`}><View className="flex-row justify-between gap-2"><View className="min-w-0 flex-1 flex-row items-center gap-2"><HarnessIcon agent={s.agent}/><Text className="text-sm font-semibold text-neutral-100">{s.name}</Text></View><Text className="text-xs text-neutral-400">{s.agent}</Text></View><Text numberOfLines={1} className="mt-2 text-xs text-neutral-400">{s.project||'Project not reported'}</Text><Text className={`mt-3 text-xs ${s.granted&&listing?.enabled?'text-emerald-400':'text-neutral-400'}`}>{s.granted&&listing?.enabled?'Context enabled':'Context off'}</Text></Pressable>)}
       </View>;
      })}
     </View>
     <View className="min-w-0 flex-1 rounded-xl border border-neutral-800 bg-[#171717] p-5 md:p-6">
      {!selected?<View className="min-h-72 items-center justify-center py-12"><Text className="text-3xl text-neutral-600">⌘</Text><Text className="mt-5 text-lg font-semibold text-neutral-200">Choose a session to begin</Text><Text className="mt-3 max-w-sm text-center text-sm leading-6 text-neutral-400">Select a connected session below its shared project to view its snapshot.</Text></View>:<>
       <View className="mb-5 flex-row flex-wrap justify-between gap-3"><View className="min-w-0 flex-1"><View className="flex-row items-center gap-2"><HarnessIcon agent={selected.agent} size={24}/><Text className="text-lg font-semibold text-white">{selected.name}</Text></View><Text selectable className="mt-2 text-xs text-neutral-400">{selected.nativeSessionId}</Text></View><Copy value={selected.nativeSessionId} label="Copy session ID"/></View>
       {selected.granted&&listing?.enabled&&<Button subtle label="Revoke access for this session" disabled={busy||dashboard.error} onPress={()=>void changeContext([selected],false)}/>}
       {(!selected.granted||!listing?.enabled)?<View className="gap-3 rounded-lg border border-neutral-700 bg-neutral-900 p-5">
        <Text className="text-base font-semibold text-neutral-100">Context access</Text>
        <Text className="text-sm text-neutral-300">Dashboard availability {listing?.enabled?'on':'off'}</Text>
        <Text className="text-sm text-neutral-300">Selected session access {selected.granted?'on':'off'}</Text>
        {(listing?.enabled||selected.granted)&&<Button label={selected.granted?'Revoke access for this session':'Enable access for this session'} disabled={busy||dashboard.error}
         onPress={()=>void changeContext([selected],!selected.granted)}/>}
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
    {(hasOpenedMessages||page==='messages')&&<div hidden={page!=='messages'}><Communication targetId={page==='messages'?target:null} dashboard={dashboard} session={conversation} setSession={setConversation} recipient={recipient} draft={drafts.get(recipient?identity(recipient):'')??''} onRecipient={setRecipient} onDraft={setDraft}/></div>}
    {page==='jobs'&&<Jobs targetKey={target} dashboard={dashboard} onMessage={messagePeer}/>}
    {page==='agents'&&<Agents targetKey={target} dashboard={dashboard} onMessage={messagePeer}/>}
    {page==='settings'&&<Config/>}
    <View className="mt-10 flex-row flex-wrap justify-between gap-3 border-t border-neutral-800 pt-5"><Text className="text-xs text-neutral-400">Agent Bridge: Collaborative Development Environment</Text><a href="https://github.com/rennerdo30/agent-bridge" target="_blank" rel="noreferrer" style={{color:'#888',fontSize:12}}>Built on agent-bridge by rennerdo30 ↗</a><a href="/workspace/THIRD_PARTY_NOTICES.txt" style={{color:'#888',fontSize:12}}>Licenses</a></View>
   </ScrollView>
  </View>
 </View></TabState>;
}
