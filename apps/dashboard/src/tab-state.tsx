import {createContext, useContext, useMemo, useState, useSyncExternalStore,
 type ReactNode, type SetStateAction} from 'react';

// Keep unsent text in this dashboard instance only. Routes may unmount
// during an in-flight operation, so its result must reach the same slot.
function slot<T>(initial:T){
 let value=initial;
 const subscribers=new Set<()=>void>();
 return {
  get:()=>value,
  subscribe(listener:()=>void){
   subscribers.add(listener);
   return ()=>{subscribers.delete(listener);};
  },
  set(next:SetStateAction<T>){
   value=typeof next==='function'?(next as (old:T)=>T)(value):next;
   for(const notify of subscribers)notify();
  }
 };
}
const Tab=createContext<Map<string,unknown>|null>(null);
export function TabState({children}:{children:ReactNode}){
 const [slots]=useState(()=>new Map<string,unknown>());
 return <Tab.Provider value={slots}>{children}</Tab.Provider>;
}

export function useTabState<T>(key:string,initial:T){
 const slots=useContext(Tab);
 const state=useMemo(()=>{
  const existing=slots?.get(key) as ReturnType<typeof slot<T>>|undefined;
  if(existing)return existing;
  const created=slot(initial);
  slots?.set(key,created);
  return created;
 },[slots,key]);
 return [useSyncExternalStore(state.subscribe,state.get,state.get),state.set] as const;
}
