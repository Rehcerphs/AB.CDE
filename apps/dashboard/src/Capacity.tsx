import { useEffect, useRef, useState, type ReactNode } from 'react';
import { HarnessIcon } from './HarnessIcon';
import { readModels, readSlots, readUsage, remaining, type Usage, type Resource } from './capacity-data';

function Section<T>({ title, read, hint, children, automatic=false, timeLabel='Received' }:{
  title:string; read:(signal:AbortSignal)=>Promise<{items:T[];at:number|null}>;
  hint:string; children:(rows:T[])=>ReactNode; automatic?:boolean; timeLabel?:string;
}) {
  const current = useRef<AbortController | null>(null);
  const [data,setData] = useState<Awaited<ReturnType<typeof read>>>();
  const [status,setStatus] = useState<'idle'|'loading'|'error'>('idle');
  async function refresh() {
    if (current.current) return;
    const request = current.current = new AbortController();
    setStatus('loading');
    try {
      const next = await read(request.signal);
      if (!request.signal.aborted) {
        setData(next);
        setStatus('idle');
      }
    } catch {
      if (!request.signal.aborted) setStatus('error');
    } finally {
      if (current.current === request) current.current = null;
    }
  }
  useEffect(()=>{
    if (automatic) void refresh();
    return ()=>{ current.current?.abort(); current.current = null; };
  },[automatic,read]);
  const busy = status === 'loading';
  const action = busy?'Checking…':data?'Refresh':'Check';
  return <section aria-label={title}>
    <div className="cap-row">
      <strong>{title}</strong>
      <button type="button" disabled={busy} onClick={refresh} aria-label={action+' '+title}>
        {action}
      </button>
    </div>
    <small>{hint}</small>
    <div aria-live="polite">
      {status==='error' && <div className="cap-warning">{data?'Refresh failed. Showing an older snapshot.':'Unavailable. Try again.'}</div>}
      {data && <small>{timeLabel} {data.at ? new Date(data.at).toLocaleString() : 'time unknown'}</small>}
    </div>
    {data && children(data.items)}
  </section>;
}

function Provider({agent}:{agent:string}) {
  return <div className="cap-brand"><HarnessIcon agent={agent} size={17}/>{agent}</div>;
}

function Quota({report}:{report:Usage}) {
  const {agent,lines,limits,credits,maxUsedPercent} = report;
  const windows = limits.length ? limits : [{ name:'Plan',usedPercent:maxUsedPercent,resets:null }];
  return <article>
    <Provider agent={agent}/>
    {agent==='muse' && <small>{lines.find(line=>line.startsWith('As of ')) || 'Last Muse job · observation time unknown'}</small>}
    {windows.map(({name,usedPercent,resets},i)=>{
      const value = remaining(usedPercent);
      return <div key={i} className="cap-window">
        <div className="cap-row"><span>{name}</span>
          {value===null ? <small>Unknown</small> : <b>{value}% left</b>}
        </div>
        {value!==null && <div className="cap-bar" aria-hidden="true">
          <div style={{width:value+'%',background:value<=15?'#ffbf79':'#74dcaf'}}/>
        </div>}
        {resets && <small>Resets {resets}</small>}
      </div>;
    })}
    {credits && <small>Credits · {credits.unlimited?'Unlimited':credits.balance || 'Unknown'}{credits.inUse?' · In use':''}</small>}
    {lines.some(line=>/unusable:|included usage is unavailable/i.test(line)) && <div className="cap-warning">Included usage is restricted.</div>}
  </article>;
}

function Slots({row}:{row:Resource}) {
  return <article>
    <div className="cap-row"><strong>{row.resource}</strong>
      <small>{row.held.length} held · {Number.isInteger(row.capacity)?row.capacity:'unknown'} capacity</small>
    </div>
    {row.held.map(owner=><div key={owner.ticket}>Holder · {owner.id} <small>PID {owner.pid}</small></div>)}
    <small>{row.waiting.length?'Queue · next first':'Queue empty'}</small>
    {!!row.waiting.length && <ol>
      {row.waiting.map(owner=><li key={owner.ticket}>{owner.id} <small>PID {owner.pid}</small></li>)}
    </ol>}
  </article>;
}

export function Capacity({compact=false}:{compact?:boolean}) {
  return <div className="ab-capacity" style={{padding:compact?12:18}}>
    <style>{styles}</style>
    <strong style={{fontSize:compact?16:20}}>Capacity</strong>
    <Section title="Provider usage" read={readUsage} timeLabel="Bridge check started"
      hint="Plan limits from local CLIs may be cached. Session context is separate.">
      {rows=>rows.length ? <div className="cap-grid">{rows.map(row=><Quota key={row.agent} report={row}/>)}</div> : <p>Usage unknown.</p>}
    </Section>
    <Section title="Resource slots" read={readSlots} automatic hint="Local holders and waiting jobs in ticket order.">
      {rows=>rows.length ? <div className="cap-grid">{rows.map(row=><Slots key={row.resource} row={row}/>)}</div> : <p>No resources reported.</p>}
    </Section>
    <Section title="Models" read={readModels} hint="Check local CLIs. Bridge may reuse a cached list.">
      {rows=>rows.length ? <div className="cap-grid">{rows.map(row=><article key={row.agent}>
        <Provider agent={row.agent}/>
        <small>Default · {row.defaultModel || 'Unknown'}</small>
        {row.models.length ? <details><summary>{row.models.length} listed</summary>
          {row.models.map((model,i)=><div key={i}>{model}</div>)}
        </details> : <small>Model list unknown</small>}
      </article>)}</div> : <p>No model reports.</p>}
    </Section>
  </div>;
}

const styles = `
.ab-capacity { min-width:0; background:#121419; color:#f1f3f7; font:14px/1.5 system-ui,sans-serif; border:1px solid #30333b; border-radius:16px; overflow-wrap:anywhere }
.ab-capacity section { border-top:1px solid #343742; margin-top:14px; padding-top:10px }
.ab-capacity button,.ab-capacity summary { cursor:pointer; color:#a9d4ff; min-height:44px; line-height:44px }
.ab-capacity button { border:0; background:transparent; padding:0 8px; font-size:14px }
.ab-capacity button:disabled { cursor:wait; color:#bcc2ce }
.ab-capacity small { color:#b2b9c6; font-size:13px }
.ab-capacity article>small { display:block }
.ab-capacity ol { margin:0; padding-left:22px }
.ab-capacity .cap-brand,.ab-capacity .cap-row { display:flex; gap:8px; align-items:center; flex-wrap:wrap }
.ab-capacity .cap-row { justify-content:space-between }
.ab-capacity .cap-brand { font-weight:600; text-transform:capitalize; margin-bottom:5px }
.ab-capacity .cap-grid { display:grid; grid-template-columns:repeat(auto-fit,minmax(min(100%,238px),1fr)); gap:10px; margin-top:10px }
.ab-capacity article { padding:12px; background:#1c2027; border-radius:10px; min-width:0 }
.ab-capacity .cap-window { margin-top:8px }
.ab-capacity .cap-bar { background:#393f49; margin:4px 0; border-radius:8px; overflow:hidden }
.ab-capacity .cap-bar div { height:5px }
.ab-capacity .cap-warning { color:#ffbf79 }
`;
