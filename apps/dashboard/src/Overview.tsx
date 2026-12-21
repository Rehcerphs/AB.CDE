import { useTabState } from './tab-state';
import { objectLink, registrationKey, runKey } from './object-links';
import { Capacity } from './Capacity';
import { messageTimestamp } from './communication-model';
import type { Dashboard, RequestItem } from './dashboard-state';

function RequestRow({item,refresh}:{item:RequestItem;refresh:Dashboard['refresh']}) {
 const key=JSON.stringify(['request',item.kind,item.id,item.owner,item.job,item.project]);
 const [input,setInput]=useTabState(key+'-answer','');
 const [status,setStatus]=useTabState(key+'-status','');
 const [locked,setLocked]=useTabState(key+'-locked',false);
 const permission=item.kind==='permission';
 const owner=item.kind==='question';
 async function submit(action:'allow'|'deny'|'answer'|'dismiss'){
  if(locked)return;
  const decision=action==='allow'||action==='deny';
  if(decision && !permission)return;
  if(!decision && (!owner||!input.trim()))return;
  setLocked(true);
  const path=(decision?'approvals/':'questions/')+encodeURIComponent(item.id)+(action==='dismiss'?'/dismiss':action==='allow'?'/once':'');
  const body=decision?{decision:action}:action==='answer'?{text:input.trim()}:{status:'cancelled',reason:input.trim()};
  setStatus('Submitting…');
  try{
   const result=await fetch('/api/'+path,{method:'POST',credentials:'same-origin',headers:{'content-type':'application/json','x-agent-bridge':'1'},body:JSON.stringify(body),signal:AbortSignal.timeout(10000)});
   if(!result.ok){
    setStatus(result.status===409?'Request changed or expired. Check the queue in Classic.':'Request rejected or unavailable. Check Classic before retrying.');
    if(result.status===400)setLocked(false);
    return;
   }
   setInput('');
   setStatus('Recorded. Updating queue…');
   await refresh();
  }catch{setStatus('Outcome unknown. Check Classic before retrying.');}
 }
 return <details className="work-row">
  <summary>{item.title||item.tool||item.job||'Request'}<small>{permission?'Tool permission':owner?'Owner question':'Question for agent'} · {item.owner||item.askers?.[0]?.session||item.recipient||item.project}</small></summary>
  <p>{item.job} {item.project}</p>
  {permission?<><pre>{item.command}</pre><p>{item.reason}</p>
   {!!item.deadline&&<p>Expires {messageTimestamp(item.deadline)}</p>}
   <button disabled={locked||!item.deadline||Date.now()>=item.deadline} onClick={()=>void submit('allow')}>Allow once</button>
   <button disabled={locked} onClick={()=>void submit('deny')}>Deny</button>
  </>:owner?<><p>{item.context}</p><p>{item.blocks}</p>
   {item.options?.map(o=><p key={o.id}>{o.label} · {o.consequence}</p>)}
   <textarea aria-label="Answer or dismissal reason" value={input} disabled={locked} maxLength={8000} onChange={e=>setInput(e.target.value)}/>
   <small>Answers never grant tool permission.</small>
   <button disabled={locked||!input.trim()} onClick={()=>void submit('answer')}>Answer</button>
   <button disabled={locked||!input.trim()} onClick={()=>void submit('dismiss')}>Dismiss with reason</button>
  </>:<><p>{item.body}</p><small>Addressed to {item.recipient}. The supervising agent handles this question.</small></>}
  {status&&<p role="status">{status}</p>}
 </details>;
}

export function Overview({dashboard,queueOnly}:{dashboard:Dashboard;queueOnly:boolean}){
 const {requests,data,refresh}=dashboard;
 const pending=requests?.filter(r=>r.kind!=='job-question');
 const delegated=requests?.filter(r=>r.kind==='job-question');
 const runs=data?.runs.filter(r=>r.status==='running');
 return <div className={queueOnly?"work-grid queue-only":"work-grid"}>
  <section className="attention">
   <h2>Waiting for you <a href="/classic/#/approvals">Review in Classic</a></h2>
   {pending?.map(item=><RequestRow key={item.id} item={item} refresh={refresh}/>)}
   {!pending?.length&&<p>{pending?'No pending owner decisions.':dashboard.loading?'Checking requests…':'Queue unavailable. Check Classic.'}</p>}
   {!!delegated?.length&&<><h2>Waiting for an agent</h2>{delegated.map(item=><RequestRow key={item.id} item={item} refresh={refresh}/>)}</>}
  </section>
  {!queueOnly&&<>
   <div style={{minWidth:0}}><Capacity compact/></div>
   <section><h2>Sessions <a href="#/agents">View agents</a></h2>
    {data?.peers.filter(p=>p.agent!=='other').slice(0,5).map(p=><a href={objectLink('agents',registrationKey(p))} className="work-row" key={JSON.stringify([p.host,p.id])}>{p.name}<small>{p.agent} · {p.host||'Local'} · {dashboard.error?'last known session':p.activity??'activity unknown'}</small></a>)}
    {!data?.peers.some(p=>p.agent!=='other')&&<p>{dashboard.loading?'Checking sessions…':dashboard.status==='running'?'No sessions connected.':'Session status unavailable.'}</p>}
   </section>
   <section><h2>Active work <a href="#/jobs">All tasks</a></h2>
    {runs?.map(r=><a href={objectLink('jobs',runKey(r))} className="work-row" key={runKey(r)}>{r.name}<small>{r.owner||r.by} · Running · {messageTimestamp(r.startedAt)}</small></a>)}
    {!runs?.length&&<p>{data?'No running tasks reported.':'Task status unavailable.'}</p>}
   </section>
   <section><h2>Recent messages <a href="#/messages">Messages</a></h2>
    {data?.messages.slice().sort((a,b)=>b.created_at-a.created_at).slice(0,4).map(m=><a href={objectLink('messages',m.id)} className="work-row" key={m.id}>{m.from_name} → {m.recipients||m.to_target}<small>{messageTimestamp(m.created_at)} · {m.body.slice(0,120)}</small></a>)}
    {!data?.messages.length&&<p>{data?'No recent messages.':'Messages unavailable.'}</p>}
   </section>
  </>}
 </div>;
}
