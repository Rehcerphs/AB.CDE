import { projectFolder, projectFolderKey } from './project-label.ts';

export type Peer = {
 id:string; name:string; agent:string; host?:string; sessionId?:string|null; startedAt?:number;
 jobAgent?:boolean; subagent?:boolean; cwd?:string; projectRoot?:string; chatTitle?:string|null;
 activity?:'busy'|'idle'|null; busy?:boolean;
};
export type Group = {id:string; name:string; projects:string[]; linked?:string[]; exclusive?:string[]};

export function identity(p:Peer) {
 return JSON.stringify([p.host??'', p.agent, p.sessionId || null, ...(p.sessionId?[]:[p.id,p.startedAt])]);
}
export function directPeers(peers:Peer[]) {
 return peers.filter(p=>!p.host&&!p.jobAgent&&p.agent!=='other');
}
export function uniquePeer(peers:Peer[], name:string) {
 const matches=directPeers(peers).filter(p=>p.name===name);
 return matches.length===1?matches[0]:undefined;
}
export function memberships(groups:Group[],peer:Peer) {
 const key=identity(peer);
 const only=groups.filter(g=>g.exclusive?.includes(key));
 if(only.length)return only;
 const path=projectFolderKey(projectFolder(peer));
 return groups.filter(g=>g.linked?.includes(key)||!!path&&g.projects.some(p=>projectFolderKey(p)===path));
}
export function assign(groups:Group[],peer:Peer,id:string,move:boolean) {
 if(!peer.sessionId||peer.host||!groups.some(g=>g.id===id))throw Error('Select a registered local chat and an existing group.');
 const key=identity(peer);
 const current=memberships(groups,peer);
 if(!move&&current.some(g=>g.id===id))return groups;
 return groups.map(g=>{
  const linked=(g.linked??[]).filter(k=>k!==key);
  const exclusive=(g.exclusive??[]).filter(k=>k!==key);
  if(move){if(g.id===id)exclusive.push(key);}
  else if(current.some(c=>c.exclusive?.includes(key))){
   if(g.id===id||current.includes(g))exclusive.push(key);
  }else if(g.id===id||g.linked?.includes(key))linked.push(key);
  return {...g,linked,exclusive};
 });
}
