import { useEffect, useState } from 'react';
import { View, Text, Pressable } from 'react-native';
import { HarnessIcon } from './HarnessIcon';

type Run = {
 name:string; agent:string; status:string; task?:string; startedAt:number;
 owner?:string|null; by?:string; last?:string; finishedAt?:number;
 remote?:{host:string;name:string};
};
type RunPage = { runs:Run[]; next:string|null; total:number };
const runKey = (run:Run) => JSON.stringify([run.remote?.host, run.name, run.startedAt]);

export function Jobs({ onMessage }: { onMessage:(recipient:string)=>void }) {
 const [runs,setRuns]=useState<Run[]>([]);
 const [total,setTotal]=useState(0);
 const [next,setNext]=useState<string|null>(null);
 const [expanded,setExpanded]=useState<string|null>(null);
 const [busy,setBusy]=useState(true);
 const [error,setError]=useState('');

 async function load(cursor?:string, abort?:AbortSignal) {
  setBusy(true);
  setError('');
  const timeout=AbortSignal.timeout(10000);
  try {
   const endpoint=cursor?'/api/runs?before='+encodeURIComponent(cursor):'/api/state';
   const response=await fetch(endpoint,{credentials:'same-origin',signal:abort?AbortSignal.any([abort,timeout]):timeout});
   if(!response.ok)throw new Error();
   const data=await response.json() as RunPage & {runsTotal?:number;runsNext?:string|null};
   if(abort?.aborted)return;
   if(cursor){
    setRuns(current=>{
     const known=new Set(current.map(runKey));
     return [...current,...data.runs.filter(run=>!known.has(runKey(run)))];
    });
    setNext(data.next===cursor?null:data.next);
   }else{
    setRuns(data.runs);
    setTotal(data.runsTotal??data.runs.length);
    setNext(data.runsNext??null);
   }
  } catch {
   if(!abort?.aborted)setError(cursor?'Older runs could not be loaded. Try again.':'Jobs could not be refreshed.');
  } finally {
   if(!abort?.aborted)setBusy(false);
  }
 }

 useEffect(()=>{
  const controller=new AbortController();
  void load(undefined,controller.signal);
  return ()=>controller.abort();
 },[]);

 return <View className="gap-4">
  <View className="flex-row flex-wrap items-center justify-between gap-3">
   <Text className="text-sm text-sky-300/70">{runs.length} of {total} runs</Text>
   <Pressable accessibilityRole="button" disabled={busy} onPress={()=>void load()} className="min-h-11 justify-center rounded-lg border border-neutral-600 px-4">
    <Text className="text-neutral-200">{busy?'Loading runs…':'Refresh runs'}</Text>
   </Pressable>
  </View>
  {!!error&&<Text accessibilityRole="alert" className="text-red-300">{error}</Text>}
  {!busy&&!error&&!runs.length&&<Text className="rounded-xl border border-neutral-800 bg-neutral-900 p-8 text-neutral-300">No jobs recorded.</Text>}
  {runs.map(run=>{
   const key=runKey(run),open=expanded===key,owner=run.owner||run.by;
   const statusColor=run.status==='done'?'text-green-400':run.status==='failed'||run.status==='interrupted'?
    'text-red-300':run.status==='running'?'text-amber-300':'text-neutral-300';
   return <View key={key} className="gap-3 rounded-xl border border-neutral-800 bg-neutral-900 p-4">
    <Pressable accessibilityRole="button" aria-expanded={open} accessibilityLabel={'Details for '+run.name}
     onPress={()=>setExpanded(open?null:key)} className="min-h-11 flex-row flex-wrap items-center gap-3">
     <HarnessIcon agent={run.agent}/>
     <Text className="min-w-0 flex-1 font-semibold text-neutral-100">{run.name}</Text>
     <Text className={statusColor}>{run.status}</Text>
    </Pressable>
    {open&&<View className="gap-2 border-t border-neutral-800 pt-3">
     {!!run.task&&<Text selectable className="text-sm leading-6 text-neutral-100">{run.task}</Text>}
     <Text className="text-sm text-neutral-400">Started {new Date(run.startedAt).toLocaleString()}</Text>
     {!!run.finishedAt&&<Text className="text-sm text-neutral-400">Finished {new Date(run.finishedAt).toLocaleString()}</Text>}
     <Text className="text-sm text-neutral-400">{owner?'Owner · '+owner:'Owner unavailable'}</Text>
     {!!run.last&&<Text selectable className="text-sm leading-6 text-neutral-300">{run.last}</Text>}
     {!!owner&&!run.remote&&<Pressable accessibilityRole="button" onPress={()=>onMessage(owner)} className="min-h-11 justify-center">
      <Text className="text-sm text-sky-300">Message owner</Text>
     </Pressable>}
    </View>}
   </View>;
  })}
  {!!next&&<Pressable accessibilityRole="button" disabled={busy} onPress={()=>void load(next)} className="min-h-11 self-start justify-center rounded-lg border border-neutral-600 px-4">
   <Text className="text-neutral-200">Load older runs</Text>
  </Pressable>}
  <a href="/classic/" style={{color:'#93c5fd',fontSize:13}}>Open original job controls ↗</a>
 </View>;
}
