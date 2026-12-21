import { useCallback, useEffect, useRef, useState } from 'react';
import { identity, type Peer } from './directory';
import type { Run } from './Jobs';
import type { Message } from './communication-model';

export type RequestItem={
 id:string; kind:'question'|'permission'|'job-question'; title?:string; job?:string; owner?:string;
 recipient?:string; command?:string; reason?:string; tool?:string; deadline?:number; body?:string;
 context?:string; blocks?:string; project?:string; askers?:{session:string}[];
 options?:{id:string;label:string;consequence:string}[];
};
type Snapshot = {rosterConfirmed?:boolean;brokerState:string; peers:Peer[]; messages:Message[]; runs:Run[]; runsTotal:number; runsNext:string|null};
export type Dashboard = ReturnType<typeof useDashboard>;

export function useDashboard(page:string) {
 const [data,setData]=useState<Snapshot>();
 const [recent,setRecent]=useState<Peer[]>([]);
 const [requests,setRequests]=useState<RequestItem[]>();
 const [at,setAt]=useState(0);
 const [error,setError]=useState(false);
 const pending=useRef<AbortController|null>(null);
 const again=useRef(false);
 const refresh=useCallback(async function refresh(){
  if(pending.current){again.current=true;return;}
  const controller=new AbortController();
  pending.current=controller;
  const queue=fetch('/api/approvals',{credentials:'same-origin',signal:AbortSignal.any([controller.signal,AbortSignal.timeout(8000)])})
   .then(async r=>{
    if(!r.ok)throw Error();
    const result=await r.json();
    if(!controller.signal.aborted)setRequests(Array.isArray(result.approvals)?result.approvals:undefined);
   }).catch(()=>{if(!controller.signal.aborted)setRequests(undefined);});
  try {
   const response=await fetch('/api/state',{credentials:'same-origin',signal:AbortSignal.any([controller.signal,AbortSignal.timeout(10000)])});
   if(!response.ok)throw Error();
   const next:Snapshot=await response.json();
   if(!Array.isArray(next.peers)||!Array.isArray(next.messages)||!Array.isArray(next.runs))throw Error();
   if(!controller.signal.aborted){
    const confirmed=next.rosterConfirmed??next.brokerState==='running';
    setData(old=>confirmed?next:{...next,peers:old?.peers??[]});
    setError(!confirmed);
    if(confirmed){
     setAt(Date.now());
     setRecent(old=>Array.from(new Map([...old,...next.peers].map(p=>[identity(p),p])).values()).slice(-150));
    }}
  } catch {if(!controller.signal.aborted)setError(true);}
  finally {
   await queue;
   if(pending.current===controller){
    pending.current=null;
    if(again.current){again.current=false;void refresh();}
   }
  }
 },[]);
 useEffect(()=>{
  let previousStream=false;
  let stream:EventSource|undefined;
  let timer:number|undefined;
  function schedule(){
   if(timer===undefined)timer=window.setTimeout(()=>{timer=undefined;if(!document.hidden)void refresh();},350);
  }
  function visible(){
   if(document.hidden){stream?.close();stream=undefined;return;}
   if(!stream&&typeof EventSource==='function'){
    stream=new EventSource('/api/events');
    stream.onmessage=schedule;
    // The initial fetch covers startup. Refresh on later stream recovery.
    stream.onopen=()=>{if(previousStream)schedule();previousStream=true;};
    stream.onerror=()=>{stream?.close();stream=undefined;};
   }
   void refresh();
  }
  visible();
  const interval=window.setInterval(visible,15000);
  document.addEventListener('visibilitychange',visible);
  window.addEventListener('focus',schedule);
  return ()=>{
   window.clearInterval(interval);window.clearTimeout(timer);stream?.close();
   document.removeEventListener('visibilitychange',visible);
   window.removeEventListener('focus',schedule);
   pending.current?.abort();pending.current=null;again.current=false;
  };
 },[refresh]);
 const previous=useRef(page);
 useEffect(()=>{if(previous.current!==page){previous.current=page;void refresh();}},[page,refresh]);
 const status=error?(at?'Roster stale · last confirmed':'Roster unavailable'):data?.brokerState??'Checking';
 const active=new Set(data?.peers.map(identity));
 const disconnected=!error&&['running','slow'].includes(status)?recent.filter(p=>!active.has(identity(p))&&p.agent!=='other'&&!p.jobAgent):[];
 return {data,requests,at,status,error,refresh,disconnected,loading:!data&&!error};
}
