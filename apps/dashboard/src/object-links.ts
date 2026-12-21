import { runKey, type Run as Turn } from './run-supervision-model.ts';
import type { Peer } from './directory.ts';
type Run=Turn & {session?:string|null; continues?:string|null};

export const registrationKey=(peer:Peer)=>JSON.stringify([peer.host,peer.agent,peer.id,peer.sessionId,peer.startedAt]);
export { runKey };

export function objectLink(page:'agents'|'jobs'|'messages',id:string){
 return '#/'+page+'?target='+encodeURIComponent(id);
}
export function objectTarget(){
 const mark=location.hash.indexOf('?');
 if(mark<0)return null;
 return new URLSearchParams(location.hash.slice(mark+1)).get('target');
}

// Classic groups follow-ups by the earliest loaded turn. Missing ancestry
// must never redirect a link to an unrelated turn with a similar name.
export function classicRunLinks(runs:Run[]){
 const sessions=new Map<string,string>();
 const owners=new Map<string,string>();
 const links=new Map<string,string>();
 for(const r of [...runs].sort((a,b)=>a.startedAt-b.startedAt||a.name.localeCompare(b.name))){
  const scope=(session:string)=>JSON.stringify([r.host,r.agent,session]);
  const group=r.job||(r.continues?sessions.get(scope(r.continues)):r.name);
  if(!group)continue;
  const key=JSON.stringify([r.host,group]);
  if(!owners.has(key))owners.set(key,r.rootName||r.owner||r.by||'');
  const owner=owners.get(key);
  if(r.session)sessions.set(scope(r.session),group);
  if(!owner||r.host&&(!owner.startsWith(r.host+'/')||!group.startsWith(r.host+'/')))continue;
  links.set(runKey(r),'/classic/#/s/'+encodeURIComponent(owner)+'/'+encodeURIComponent(group));
 }
 return links;
}
