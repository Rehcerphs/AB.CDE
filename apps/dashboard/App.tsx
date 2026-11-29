import { Communication } from './src/Communication';
import { useEffect, useRef, useState } from 'react';
import { View, Text, Pressable, ScrollView, TextInput, useWindowDimensions } from 'react-native';

type Session = { id:string; nativeSessionId:string; name:string; agent:string; project:string; granted:boolean };
type Listing = { version:string; enabled:boolean; sessions:Session[]; asOf:number };
type Snapshot = { version:string; session:Session; source:string; asOf:number; metrics:{inputTokens:number|null;outputTokens:number|null;windowTokens:number|null;percent:number|null}; events:{id:string;at:number;kind:string;summary:string;evidenceRef:string}[];missingEvidence:string[];truncated:boolean };
type Page = 'overview'|'context'|'jobs'|'messages'|'settings';
const navigation: [Page,string,string][] = [['overview','Workspace','01'],['context','Context','02'],['jobs','Jobs','03'],['messages','Communication','04'],['settings','Settings','05']];
const pageFromHash=():Page=>navigation.find(([key])=>key===location.hash.replace(/^#\/?/,''))?.[0]??'overview';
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
 return <View className="min-w-[140px] flex-1 rounded-xl border border-neutral-800 bg-neutral-900 p-5"><Text className="text-xs uppercase tracking-widest text-neutral-400">{label}</Text><Text className="mt-3 text-3xl font-semibold text-neutral-100">{value}</Text><Text className="mt-2 text-xs text-neutral-500">{detail}</Text></View>;
}
export default function App() {
 const {width}=useWindowDimensions(), wide=width>=900;
 const [page,setPage]=useState<Page>(pageFromHash);
 const [listing,setListing]=useState<Listing|null>(null),[selected,setSelected]=useState<Session|null>(null),[snapshot,setSnapshot]=useState<Snapshot|null>(null);
 const [busy,setBusy]=useState(false),[error,setError]=useState(''),[filter,setFilter]=useState('');
 const generation=useRef(0), pending=useRef<AbortController|null>(null);
 async function refresh() {
  generation.current++; pending.current?.abort(); setBusy(true);setError('');setSnapshot(null);setSelected(null);
  try {setListing(await request('context'));}catch(e){setError((e as Error).message);}finally{setBusy(false);}
 }
 useEffect(()=>{void refresh();return()=>pending.current?.abort();},[]);
 useEffect(()=>{const sync=()=>setPage(pageFromHash());window.addEventListener('hashchange',sync);return()=>window.removeEventListener('hashchange',sync);},[]);
 async function choose(session:Session) {
  const gen=++generation.current;pending.current?.abort();setSelected(session);setSnapshot(null);setError('');
  if(!session.granted||!listing?.enabled)return;
  const controller=new AbortController();pending.current=controller;setBusy(true);
  try {const value=await request('context/'+encodeURIComponent(session.id),undefined,AbortSignal.any([controller.signal,AbortSignal.timeout(10000)]));if(gen===generation.current)setSnapshot(value);}
  catch(e){if(gen===generation.current&&!controller.signal.aborted)setError((e as Error).message);}finally{if(gen===generation.current)setBusy(false);}
 }
 async function enable() {
  if(!selected)return;const session=selected, gen=++generation.current;setBusy(true);setError('');
  try {
   await request('settings',{enabled:{contextDashboard:true}});
   const current=await request('sessions/'+encodeURIComponent(session.id));
   await request('sessions/'+encodeURIComponent(session.id),{enabled:{...current.enabled,contextDashboard:true}});
   const list=await request('context');if(gen!==generation.current)return;setListing(list);
   const refreshed=list.sessions.find((s:Session)=>s.id===session.id);if(!refreshed)throw new Error('Session disconnected. No other session was selected.');
   setSelected(refreshed);setSnapshot(await request('context/'+encodeURIComponent(session.id)));
  }catch(e){if(gen===generation.current)setError((e as Error).message);}finally{if(gen===generation.current)setBusy(false);}
 }
 function navigate(next:Page){setPage(next);location.hash=next==='overview'?'#/':'#/'+next;}
 const sessions=(listing?.sessions??[]).filter(s=>(s.name+' '+s.agent+' '+s.project).toLowerCase().includes(filter.toLowerCase()));
 const title=navigation.find(([key])=>key===page)?.[1]??'Workspace';
 const exportText=snapshot?JSON.stringify({session:snapshot.session,source:snapshot.source,asOf:snapshot.asOf,metrics:snapshot.metrics,events:snapshot.events,missingEvidence:snapshot.missingEvidence},null,2):'';
 return <View style={{width:"100%",minWidth:0}} className="min-h-screen bg-[#111111] md:flex-row">
  <View className={`${wide?'w-60 min-h-screen border-r':'border-b'} border-neutral-800 bg-[#161616] px-5 py-6`}>
   <a href="/workspace/" style={{textDecoration:'none'}}><View className="flex-row items-center gap-3"><View className="h-9 w-9 items-center justify-center rounded-xl border border-neutral-600 bg-neutral-800"><Text className="text-lg font-bold text-white">↔</Text></View><View style={{maxWidth:160,minWidth:0}}><Text className="text-base font-semibold text-white">AB:CDE</Text><Text className="mt-0.5 text-xs text-neutral-500">Collaborative Development Environment</Text></View></View></a>
   <View className={`${wide?'mt-10 gap-2':'mt-5 flex-row flex-wrap gap-2'}`}>
    {navigation.map(([key,label,n])=><Pressable key={key} accessibilityRole="button" accessibilityState={{selected:page===key}} onPress={()=>navigate(key)} className={`flex-row items-center gap-3 rounded-lg px-3 py-3 ${page===key?'bg-neutral-800':'hover:bg-neutral-900'}`}><Text className="text-xs text-neutral-500">{n}</Text><Text className={`text-sm ${page===key?'font-semibold text-white':'text-neutral-400'}`}>{label}</Text></Pressable>)}
   </View>
   {wide&&<View className="mt-auto pt-12"><Text className="text-xs leading-5 text-neutral-500">One local server. Explicit sessions.{"\n"}No automatic enrollment.</Text><a href="/classic/" style={{color:'#ccc',fontSize:12,marginTop:16}}>Original Bridge dashboard ↗</a></View>}
  </View>
  <View className="min-w-0 flex-1">
   <View className="flex-row flex-wrap items-center justify-between gap-3 border-b border-neutral-800 px-5 py-5 md:px-9"><Text className="text-sm text-neutral-400">Workspace <Text className="text-neutral-600"> / </Text><Text className="text-neutral-100">{title}</Text></Text><View className="flex-row items-center gap-2"><View className="h-1.5 w-1.5 rounded-full bg-neutral-300"/><Text className="text-xs text-neutral-400">Local connection · {listing?'observed '+clock(listing.asOf):'not loaded'}</Text></View></View>
   <ScrollView className="flex-1" contentContainerClassName="p-5 md:p-9">
    <View className="mb-7 flex-row flex-wrap items-start justify-between gap-4"><View className="min-w-0 flex-1 max-w-2xl"><Text accessibilityRole="header" className="text-3xl font-semibold tracking-tight text-neutral-50">{page==='context'?'Context, with the source attached.':page==='overview'?'Your sessions. One workspace.':title}</Text><Text className="mt-3 text-sm leading-6 text-neutral-400">{page==='context'?'Choose a connected session. Read what was actually saved, and keep unknowns visible.':page==='overview'?'Connected agents, useful context, and the controls you already use.':page==='messages'?'Conversations, handoffs and job updates in one place.':'Manage your agents and local settings.'}</Text></View>{(page==='context'||page==='overview')&&<Button label={busy?'Loading…':'Refresh'} subtle disabled={busy} onPress={()=>void refresh()}/>}</View>
    {!!error&&<View accessibilityRole="alert" className="mb-5 rounded-xl border border-neutral-500 bg-neutral-800 p-4"><Text className="text-sm text-white">{error}</Text><a href="/classic/" style={{color:'#ddd',marginTop:10,fontSize:13}}>Open dashboard access and controls ↗</a></View>}
    {page==='overview'&&<><View className="mb-7 flex-row flex-wrap gap-3"><Metric label="Context sessions" value={listing?number(listing.sessions.length):'—'} detail="Eligible connected sessions"/><Metric label="Context access" value={listing?number(listing.sessions.filter(s=>s.granted).length):'—'} detail="Explicit session grants"/><Metric label="Refresh mode" value="Manual" detail="No agent polling or model calls"/></View><View className="rounded-xl border border-neutral-800 bg-neutral-900 p-6"><Text className="text-xl font-semibold text-white">Pick up where the work is.</Text><Text className="my-3 max-w-2xl text-sm leading-6 text-neutral-400">Context is a page in this workspace, not another service. Connect the DSH session you want to involve by sending its first Bridge message. Other sessions stay out.</Text><View className="mt-2 flex-row flex-wrap gap-3"><Button label="Open Context" onPress={()=>navigate('context')}/><Copy value="agent-bridge ui" label="Copy dashboard command"/></View></View></>}
    {page==='context'&&<View className="gap-5 xl:flex-row">
     <View className="rounded-xl border border-neutral-800 bg-[#171717] p-4 xl:w-80"><Text className="mb-3 text-xs font-semibold uppercase tracking-widest text-neutral-400">Sessions · {sessions.length}</Text><TextInput accessibilityLabel="Filter connected sessions" placeholder="Filter name, agent or project" placeholderTextColor="#737373" value={filter} onChangeText={setFilter} className="mb-4 rounded-lg border border-neutral-700 bg-neutral-900 px-3 py-3 text-sm text-white"/>
      {!listing&&<Text className="py-4 text-sm text-neutral-500">{busy?'Loading connected sessions…':'No snapshot loaded. Use Refresh.'}</Text>}
      {listing&&!sessions.length&&<Text className="py-4 text-sm leading-6 text-neutral-400">{filter?'No matching connected sessions.':'No eligible sessions connected. Send a Bridge message from the session you want involved, then refresh.'}</Text>}
      {sessions.map(s=><Pressable key={s.id} accessibilityRole="button" accessibilityLabel={'Select '+s.name} accessibilityState={{selected:selected?.id===s.id}} disabled={busy} onPress={()=>void choose(s)} className={`mb-2 rounded-lg border p-4 ${selected?.id===s.id?'border-neutral-500 bg-neutral-800':'border-transparent hover:bg-neutral-900'}`}><View className="flex-row justify-between gap-2"><Text className="text-sm font-semibold text-neutral-100">{s.name}</Text><Text className="text-xs text-neutral-500">{s.agent}</Text></View><Text numberOfLines={1} className="mt-2 text-xs text-neutral-500">{s.project||'Project not reported'}</Text><Text className="mt-3 text-xs text-neutral-400">{s.granted&&listing?.enabled?'Context enabled':'Context off'}</Text></Pressable>)}
     </View>
     <View className="min-w-0 flex-1 rounded-xl border border-neutral-800 bg-[#171717] p-5 md:p-6">
      {!selected?<View className="min-h-72 items-center justify-center py-12"><Text className="text-3xl text-neutral-600">⌘</Text><Text className="mt-5 text-lg font-semibold text-neutral-200">Choose a session to begin</Text><Text className="mt-3 max-w-sm text-center text-sm leading-6 text-neutral-500">Nothing is selected or read automatically. Context access stays specific to the session you choose.</Text></View>:<>
       <View className="mb-5 flex-row flex-wrap justify-between gap-3"><View className="min-w-0 flex-1"><Text className="text-lg font-semibold text-white">{selected.name}</Text><Text selectable className="mt-2 text-xs text-neutral-500">{selected.nativeSessionId}</Text></View><Copy value={selected.nativeSessionId} label="Copy session ID"/></View>
       {(!selected.granted||!listing?.enabled)?<View className="rounded-lg border border-neutral-700 bg-neutral-900 p-5"><Text className="text-base font-semibold text-neutral-100">Context access is off</Text><Text className="my-3 text-sm leading-6 text-neutral-400">Enable Context availability and read access for this exact session. Other sessions remain off. This does not enable capture, sharing, memory writes or inference.</Text><Button label="Enable context for this session" disabled={busy} onPress={()=>void enable()}/></View>:busy?<Text className="py-8 text-neutral-400">Reading the selected saved snapshot…</Text>:snapshot?<>
        <View className="mb-5 flex-row flex-wrap gap-3"><Metric label="Input tokens" value={number(snapshot.metrics.inputTokens)} detail="Reported, never estimated"/><Metric label="Window used" value={snapshot.metrics.percent==null?'—':snapshot.metrics.percent.toFixed(1)+'%'} detail={snapshot.metrics.windowTokens==null?'Model window not reported':number(snapshot.metrics.windowTokens)+' token window'}/></View>
        <View className="mb-5 flex-row flex-wrap items-center justify-between gap-3"><Text className="text-xs text-neutral-500">Saved snapshot · {snapshot.source} · {clock(snapshot.asOf)}</Text><Copy value={exportText} label="Copy redacted handoff"/></View>
        {snapshot.missingEvidence.map((m,i)=><Text key={i} className="mb-2 text-xs leading-5 text-neutral-400">— {evidenceText(m)}</Text>)}
        <Text className="mb-3 mt-6 text-xs font-semibold uppercase tracking-widest text-neutral-400">Evidence & activity</Text>
        {!snapshot.events.length&&<Text className="rounded-lg border border-dashed border-neutral-700 p-5 text-sm leading-6 text-neutral-500">No retained events for this exact session. Nothing has been fabricated or imported.</Text>}
        {snapshot.events.map(e=><View key={e.id} className="border-t border-neutral-800 py-4"><View className="mb-2 flex-row justify-between"><Text className="text-xs uppercase tracking-wider text-neutral-400">{e.kind}</Text><Text className="text-xs text-neutral-500">{clock(e.at)}</Text></View><Text selectable className="text-sm leading-6 text-neutral-200">{e.summary}</Text><Text selectable className="mt-2 text-xs text-neutral-500">{e.evidenceRef}</Text></View>)}
        {snapshot.truncated&&<Text className="mt-4 text-xs text-neutral-500">Bounded snapshot. Older or oversized events were omitted.</Text>}
       </>:<Text className="text-sm text-neutral-500">Snapshot unavailable. Refresh to recheck the connection.</Text>}
      </>}
     </View>
    </View>}
    {page==='messages'&&<Communication/>}
    {['jobs','settings'].includes(page)&&<iframe key={page} title={'Original Bridge '+title+' controls'} className="bridge-frame" src={'/classic/?embedded=1#/'}/>}
    <View className="mt-10 flex-row flex-wrap justify-between gap-3 border-t border-neutral-800 pt-5"><Text className="text-xs text-neutral-600">Agent Bridge: Collaborative Development Environment</Text><a href="https://github.com/rennerdo30/agent-bridge" target="_blank" rel="noreferrer" style={{color:'#888',fontSize:12}}>Built on agent-bridge by rennerdo30 ↗</a><a href="/workspace/THIRD_PARTY_NOTICES.txt" style={{color:'#888',fontSize:12}}>Licenses</a></View>
   </ScrollView>
  </View>
 </View>;
}
