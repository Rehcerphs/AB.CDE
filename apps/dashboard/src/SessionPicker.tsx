import { useRef, useState } from 'react';
import { memberships, uniquePeer, type Group, type Peer } from './directory';
import { projectDisplayLabel, projectFolder } from './project-label';
import type { Run } from './Jobs';

type Session = Peer & {parent?:string|null; parentJob?:string; rootName?:string; rootSession?:string; jobTitle?:string};
type Worker = Run & {parentJob?:string; host?:string};
type Shortcut = {
  id:string; name:string; agent:string; title?:string|null; folder?:string; labels:string[];
  parent?:string; root?:string; registration?:string; peer?:Session; run?:Worker;
};

function shortcuts(peers:Session[], runs:Worker[], groups:Group[], search:string) {
  const nodes:Shortcut[] = peers.filter(p=>!p.host && !p.name.includes('/') && (p.agent!=='other'||p.jobAgent))
    .map(p=>({
      id:'peer:'+p.id, name:p.name, agent:typeof p.jobAgent==='string'?p.jobAgent:p.agent,
      title:p.jobTitle||p.chatTitle, folder:projectFolder(p), labels:memberships(groups,p).map(g=>g.name),
      parent:p.parentJob||p.parent||p.rootName, root:p.rootName || (p.jobAgent && !p.parentJob ? p.parent??undefined : undefined), registration:p.rootSession, peer:p,
    }));
  // The dashboard supplies multiple turns for a job. Use its newest local turn for display.
  const jobs = new Map<string,Worker>();
  for (const run of runs) {
    if (run.remote || run.host || run.name.includes('/')) continue;
    const name = run.job || run.name;
    const previous = jobs.get(name);
    if (!previous || previous.startedAt<run.startedAt) jobs.set(name,run);
  }
  const live = new Set(nodes.filter(n=>n.peer?.jobAgent).map(n=>n.name));
  for (const [name,run] of jobs) {
    if (live.has(name)) continue;
    const root = run.rootName||run.owner||run.by;
    nodes.push({id:'job:'+name,name,agent:run.agent,labels:[],run,root,
      registration:run.rootSession,parent:run.parentJob||root});
  }
  const byName = new Map<string,Shortcut|null>();
  for (const node of nodes) byName.set(node.name,byName.has(node.name)?null:node);
  const children = new Map<string,Shortcut[]>();
  const roots:Shortcut[] = [];
  for (const node of nodes) {
    const parent = node.parent && byName.get(node.parent);
    if (!parent || parent===node || (node.registration && (
      parent.registration && node.registration!==parent.registration ||
      parent.peer && !parent.peer.jobAgent && ![parent.peer.sessionId,parent.peer.id].includes(node.registration)
    ))) roots.push(node);
    else {
      const list = children.get(parent.id)??[];
      list.push(node);
      children.set(parent.id,list);
    }
  }
  const terms = search.trim().toLowerCase().split(/\s+/);
  const sections = new Map<string,{node:Shortcut;depth:number}[]>();
  const visited = new Set<string>();
  function visit(node:Shortcut, heading:string, depth:number, context:string) {
    if (visited.has(node.id)) return;
    visited.add(node.id);
    const haystack = [context,node.name,node.agent,node.title,node.folder,...node.labels,node.parent,
      node.peer?.sessionId,node.peer?.chatTitle,node.run?.name,node.run?.status].join(' ').toLowerCase();
    const matches = terms.every(term=>haystack.includes(term));
    const list = sections.get(heading)??[];
    sections.set(heading,list);
    const start = list.length;
    list.push({node,depth});
    for (const child of children.get(node.id)??[]) visit(child,heading,depth+1,haystack);
    if (!matches && list.length===start+1) list.pop();
  }
  // Show orphaned and cyclic worker metadata once, without guessing a recipient.
  for (const node of [...roots,...nodes]) {
    if (visited.has(node.id)) continue;
    const heading = node.labels.join(' + ') || (node.folder && projectDisplayLabel(node.folder)) ||
      (node.run||node.peer?.jobAgent?'Other recent workers':'No reported project');
    visit(node,heading,0,heading);
  }
  return [...sections].filter(([,items])=>items.length);
}

export function SessionPicker({peers,runs,groups,session,disabled,choose}:{
  peers:Peer[]; runs:Run[]; groups:Group[]; session:string; disabled:boolean; choose:(peer:Peer)=>void;
}) {
  const [query,setQuery] = useState('');
  const [open,setOpen] = useState(false);
  const summary = useRef<HTMLElement>(null);
  const results = open?shortcuts(peers,runs,groups,query):[];
  function dismiss(){
    setOpen(false);setQuery('');summary.current?.focus();
  }
  return <details className="ab-picker" open={open} onToggle={event=>setOpen(event.currentTarget.open)}
    onKeyDown={event=>{
      if(open&&event.key==='Escape'&&!event.nativeEvent.isComposing){
        event.preventDefault();event.stopPropagation();dismiss();
      }
    }}>

    <summary ref={summary}>Switch conversation · {session||'All conversations'}</summary>
    <style>{styles}</style>
    {open && <>
      <input autoFocus type="search" aria-label="Find a session" autoComplete="off" placeholder="Search projects, sessions or workers"
        value={query} onChange={event=>setQuery(event.target.value)}/>
      <small>Local sessions and recent workers. Message selects the conversation and recipient.</small>
      <div className="picker-list">
        {!results.length && <p role="status">No matching sessions or workers.</p>}
        {results.map(([heading,items])=><section key={heading}>
          <strong>{heading}</strong>
          {items.map(({node,depth})=>{
            const {peer,run,agent,name,title,root} = node;
            const direct = peer && !peer.jobAgent && uniquePeer(peers,name)===peer && name!=='*';
            const worker = run || peer?.jobAgent || peer?.subagent;
            return <div className="picker-item" key={node.id} style={{marginLeft:Math.min(depth,4)*12}}
              aria-current={direct && session===name?'true':undefined}>
              <div className="picker-name">
                <span>{depth?'↳ ':''}{name}</span>
                <small>{agent} · {worker?'Worker':'Session'}{run?' · '+run.status:''}{title?' · '+title:''}</small>
                {node.folder && node.labels.length>0 && <small>{projectDisplayLabel(node.folder)}</small>}
                {node.parent && <small>Under {node.parent}</small>}
              </div>
              {direct?<button type="button" aria-label={'Message '+name} disabled={disabled} onClick={()=>{
                choose(peer);dismiss();
              }}>Message</button>:worker && root && (!run?.continues || run.job)?
                <a target="_blank" rel="noopener noreferrer" aria-label={'View worker '+name} href={'/classic/#/s/'+encodeURIComponent(root)+'/'+encodeURIComponent(name)}>View in Classic ↗</a>:
                <small>{worker?'Owner unknown':'Ambiguous name'}</small>}
            </div>;
          })}
        </section>)}
      </div>
    </>}
  </details>;
}

const styles = `
.ab-picker { min-width:0; font:14px/1.5 system-ui,sans-serif; color:#edf1f7; background:#1a1d22; padding:4px 14px; overflow-wrap:anywhere }
.ab-picker summary,.ab-picker a,.ab-picker button { cursor:pointer; color:#acd4ff; padding:12px 0 }
.ab-picker button { background:transparent; border:none; font-size:14px; min-height:44px }
.ab-picker button:disabled { cursor:default; opacity:.6 }
.ab-picker input { width:100%; min-width:0; box-sizing:border-box; min-height:44px; padding:10px; background:#101216; border:1px solid #485163; border-radius:9px; color:inherit; font-size:16px }
.ab-picker small { color:#b5bfce; display:block; font-size:13px }
.ab-picker>small { margin:8px 0 }
.ab-picker .picker-list { max-height:min(48vh,460px); overflow:auto; margin-bottom:10px }
.ab-picker strong { display:block; padding:10px 0 }
.ab-picker .picker-item { border-top:1px solid #383c44; display:flex; gap:8px; flex-wrap:wrap; align-items:center; padding:8px }
.ab-picker .picker-item[aria-current=true] { background:#243448; border-radius:8px }
.ab-picker .picker-name { min-width:0; flex:1 1 140px }
`;
