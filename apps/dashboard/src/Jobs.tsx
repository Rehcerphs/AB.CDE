import { useEffect, useState } from 'react';
import { View, Text, Pressable } from 'react-native';
import { runKey, classicRunLinks } from './object-links';
import { RunSupervision } from "./RunSupervision";
import { HarnessIcon } from './HarnessIcon';

import type { Dashboard } from './dashboard-state';
import { uniquePeer, type Peer } from './directory';
export type Run = {
 name:string; agent:string; status:string; task?:string; startedAt:number;
 rootSession?:string; rootName?:string; job?:string; continues?:string; owner?:string|null; by?:string; last?:string; finishedAt?:number;
 host?:string;session?:string|null;remote?:{host:string;name:string};
};
type RunPage = { runs:Run[]; next:string|null; total:number };


export function Jobs({ dashboard,onMessage,targetKey }: { targetKey?:string|null; dashboard:Dashboard;onMessage:(recipient:Peer)=>void }) {
 const [runs,setRuns]=useState<Run[]>([]);
 const [total,setTotal]=useState(0);
 const [next,setNext]=useState<string|null>(null);
 const [expanded,setExpanded]=useState<string|null>(targetKey??null);
 useEffect(()=>setExpanded(targetKey??null),[targetKey]);
 const [busy,setBusy]=useState(false);
 const [error,setError]=useState('');

 async function load(cursor:string) {
  setBusy(true);
  setError('');
  const timeout=AbortSignal.timeout(10000);
  try {
   const response=await fetch('/api/runs?before='+encodeURIComponent(cursor),{credentials:'same-origin',signal:timeout});
   if(!response.ok)throw Error();
   const data:RunPage=await response.json();
   setRuns(current=>{
     const known=new Set(current.map(runKey));
     return [...current,...data.runs.filter(run=>!known.has(runKey(run)))];
   });
   setNext(data.next===cursor?null:data.next);
  }catch{setError('Older runs could not be loaded. Try again.');}
  finally{setBusy(false);}
 }
 const [paged,setPaged]=useState(false);
 useEffect(()=>{
  const state=dashboard.data;
  if(!state)return;
  const keys=new Set(state.runs.map(runKey));
  setRuns(old=>paged?[...state.runs,...old.filter(r=>!keys.has(runKey(r)))]:state.runs);
  setTotal(state.runsTotal??state.runs.length);
  if(!paged)setNext(state.runsNext??null);
 },[dashboard.data,paged]);

 const links=classicRunLinks(runs);
 const visible=targetKey!=null?runs.filter(run=>runKey(run)===targetKey):runs;
 return <View className="gap-4">
  {targetKey!=null&&<p className="object-path">{visible.length?'Selected run':dashboard.loading?'Checking run…':'Run unavailable in the loaded history.'} · <a href="#/jobs">All tasks</a></p>}
  <View className="flex-row flex-wrap items-center justify-between gap-3">
   <Text className="text-sm text-sky-300/70">{runs.length} of {total} runs</Text>
   <Pressable accessibilityRole="button" disabled={busy} onPress={()=>void dashboard.refresh()} className="min-h-11 justify-center rounded-lg border border-neutral-600 px-4">
    <Text className="text-neutral-200">{busy?'Loading runs…':'Refresh runs'}</Text>
   </Pressable>
  </View>
  {!!error&&<Text accessibilityRole="alert" className="text-red-300">{error}</Text>}
  {!dashboard.loading&&!busy&&!error&&!runs.length&&<Text className="rounded-xl border border-neutral-800 bg-neutral-900 p-8 text-neutral-300">No jobs recorded.</Text>}
  {visible.map(run=>{
   const key=runKey(run),open=expanded===key,owner=run.rootName||run.owner||run.by;
   const candidate=!dashboard.error&&owner&&!run.remote&&!run.host?uniquePeer(dashboard.data?.peers??[],owner):undefined;
   const target=candidate&&(!run.rootSession||run.rootSession===candidate.sessionId||run.rootSession===candidate.id)?candidate:undefined;
   const statusColor=run.status==='done'?'text-green-400':run.status==='failed'||run.status==='interrupted'?
    'text-red-300':run.status==='running'?'text-blue-300':'text-neutral-300';
   return <View key={key} className="gap-3 rounded-xl border border-neutral-800 bg-neutral-900 p-4">
    <Pressable accessibilityRole="button" aria-expanded={open} accessibilityLabel={'Details for '+run.name}
     onPress={()=>setExpanded(open?null:key)} className="min-h-11 flex-row flex-wrap items-center gap-3">
     <HarnessIcon agent={run.agent}/>
     <Text className="min-w-0 flex-1 font-semibold text-neutral-100">{run.name}</Text>
     <Text className={statusColor}>{run.status}</Text>
    </Pressable>
    {open&&<View className="gap-2 border-t border-neutral-800 pt-3">
     <RunSupervision run={run}/>
     {!!run.task&&<Text selectable className="text-sm leading-6 text-neutral-100">{run.task}</Text>}
     <Text className="text-sm text-neutral-400">Started {new Date(run.startedAt).toLocaleString()}</Text>
     {!!run.finishedAt&&<Text className="text-sm text-neutral-400">Finished {new Date(run.finishedAt).toLocaleString()}</Text>}
     <Text className="text-sm text-neutral-400">{owner?'Owner · '+owner:'Owner unavailable'}</Text>
     {!!run.last&&<Text selectable className="text-sm leading-6 text-neutral-300">{run.last}</Text>}
     {links.has(key)?<a className="bridge-section-link" href={links.get(key)}>Open in Classic</a>:
      <Text className="text-sm text-amber-300">Classic target unavailable. Check the original owner or load older runs.</Text>}
     {!!owner&&!run.remote&&!target&&<Text className="text-sm text-amber-300">The original owner is unavailable or could not be verified.</Text>}
     {!!target&&<Pressable accessibilityRole="button" onPress={()=>onMessage(target)} className="min-h-11 justify-center">
      <Text className="text-sm text-sky-300">Message owner</Text>
     </Pressable>}
    </View>}
   </View>;
  })}
  {!!next&&<Pressable accessibilityRole="button" disabled={busy} onPress={()=>{setPaged(true);void load(next);}} className="min-h-11 self-start justify-center rounded-lg border border-neutral-600 px-4">
   <Text className="text-neutral-200">Load older runs</Text>
  </Pressable>}
  <a href="/classic/" style={{color:'#93c5fd',fontSize:13}}>Open original job controls ↗</a>
 </View>;
}
