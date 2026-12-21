import { useEffect, useRef, useState } from 'react';
import { catalog, devices, network, pageSize, phoneStatus, rows, type Query } from './diagnostics-data';

function useRead<T, Args extends unknown[]>(load:(signal:AbortSignal,...args:Args)=>Promise<T>) {
  const active = useRef<AbortController|null>(null);
  const [state,setState] = useState<{data?:T; busy?:boolean; error?:boolean}>({});
  useEffect(()=>()=>active.current?.abort(),[]);
  function clear() {
    active.current?.abort();
    setState({});
  }
  async function read(...args:Args) {
    active.current?.abort();
    const request = active.current = new AbortController();
    setState({busy:true});
    try {
      const data = await load(request.signal,...args);
      if (!request.signal.aborted) setState({data});
    } catch {
      if (!request.signal.aborted) setState({error:true});
    }
  }
  return {...state,read,clear};
}

function Status({busy,error}:{busy?:boolean;error?:boolean}) {
  return <div role="status">{busy?'Reading…':error?'Read failed. Try again.':''}</div>;
}

function Connections() {
  const pcs = useRead(network);
  const phones = useRead(phoneStatus);
  const roster = useRead(devices);
  function refresh() {
    roster.clear();
    void phones.read();
    void pcs.read();
  }
  useEffect(refresh,[]);
  return <>
    <div className="diag-row">
      <strong>Connections</strong>
      <button disabled={phones.busy || pcs.busy} onClick={refresh}>Refresh connections</button>
    </div>
    <div className="diag-grid">
      <section aria-label="Network">
        <strong>Network</strong>
        <Status {...pcs}/>
        {pcs.data && <>
          <div>{pcs.data.state}</div>
          {pcs.data.paired.map(pc=><div key={pc.id}>{pc.name} · Paired · {
            pc.connected===true?'Connected':pc.connected===false?'Disconnected':'Connection unknown'}</div>)}
          {!pcs.data.paired.length && <small>No paired PCs reported</small>}
          {pcs.data.nearby.map(pc=><div key={pc.id}>{pc.name} · Discovered</div>)}
        </>}
        <a href="/classic/#/network">Network controls ↗</a>
      </section>
      <section aria-label="Phones">
        <strong>Phones</strong>
        <Status {...phones}/>
        <div>{phones.data}</div>
        {phones.data==='Ready' && <>
          <div className="diag-row">
            <button disabled={roster.busy} onClick={()=>void roster.read()}>{roster.data?'Refresh phones':'Show phones'}</button>
            <a href="/classic/#/phones">Pair or manage phones ↗</a>
          </div>
          <Status {...roster}/>
          {roster.data?.map((device,i)=><div key={i}>{device.name} · {device.revoked?'Revoked':'Paired'}</div>)}
          {roster.data?.length===0 && <small>No phones registered</small>}
        </>}
      </section>
    </div>
  </>;
}

function Cell({value}:{value:unknown}) {
  if (value===null) return <small>NULL</small>;
  const text = typeof value==='string' ? value : JSON.stringify(value);
  if (text.length<=400) return <>{text}</>;
  return <details><summary>{text.slice(0,140)}… Show full value</summary>{text}</details>;
}

function Inspector() {
  const tables = useRead(catalog);
  const result = useRead(rows);
  const [selection,setSelection] = useState('');
  const [filter,setFilter] = useState('');
  const [raw,setRaw] = useState(false);
  const [query,setQuery] = useState<Query>();
  const table = tables.data?.find(t=>JSON.stringify([t.db,t.table])===selection);
  function clear() {
    result.clear();
    setQuery(undefined);
  }
  function inspect(offset:number) {
    if (!table) return;
    const next = {db:table.db,table:table.table,filter,raw,offset};
    setQuery(next);
    void result.read(next);
  }
  const page = result.data;
  return <section aria-label="Database">
    <div className="diag-row">
      <strong>Database · Read only</strong>
      <button disabled={tables.busy} onClick={()=>{
        clear(); setSelection(''); setFilter(''); setRaw(false); void tables.read();
      }}>{tables.data?'Refresh tables':'List tables'}</button>
    </div>
    <small>Rows can contain private messages. Filters search decoded values. Raw mode shows codec and size for compressed fields.</small>
    <Status {...tables}/>
    {tables.data?.length===0 && <p>No tables reported.</p>}
    {!!tables.data?.length && <form onSubmit={event=>{event.preventDefault(); inspect(0);}}>
      <select aria-label="Table or view" value={selection} onChange={event=>{
        clear(); setSelection(event.target.value); setFilter('');
      }}>
        <option value="">Choose a table or view</option>
        {tables.data.map(t=>{
          const id = JSON.stringify([t.db,t.table]);
          return <option key={id} value={id}>{t.db} / {t.table}{t.kind==='view'?' · view':Number.isSafeInteger(t.rows)?' · ≈'+t.rows+' rows':''}</option>;
        })}
      </select>
      <input type="search" placeholder="Filter rows" aria-label="Filter rows" autoComplete="off"
        value={filter} onChange={event=>{clear();setFilter(event.target.value);}}/>
      <label><input type="checkbox" checked={raw} onChange={event=>{clear();setRaw(event.target.checked);}}/> Raw values</label>
      <button type="submit" disabled={!table || result.busy}>Read rows</button>
      {(page || result.busy) && <button type="button" onClick={()=>{clear(); setFilter('');}}>Clear rows</button>}
    </form>}
    <Status {...result}/>
    {page && query && <>
      <div className="diag-row">
        <span>{page.rows.length?'Rows '+(query.offset+1)+'–'+(query.offset+page.rows.length):'No rows on this page'} · {query.raw?'Raw':'Decoded'}</span>
        <button disabled={!query.offset} onClick={()=>inspect(Math.max(0,query.offset-pageSize))}>Previous</button>
        <button disabled={page.total===undefined?page.rows.length<pageSize:query.offset+page.rows.length>=page.total}
          onClick={()=>inspect(query.offset+pageSize)}>Next</button>
      </div>
      {page.note && <p role="status">{page.note}</p>}
      {!!page.rows.length && <div tabIndex={0} role="region" aria-label="Table rows" className="diag-scroll">
        <table>
          <thead><tr>{page.columns.map((name,i)=><th key={i} scope="col">{name}</th>)}</tr></thead>
          <tbody>{page.rows.map((values,i)=><tr key={i}>{values.map((value,j)=><td key={j}><Cell value={value}/></td>)}</tr>)}</tbody>
        </table>
      </div>}
    </>}
  </section>;
}

export function Diagnostics() {
  return <div className="ab-diag">
    <style>{styles}</style>
    <Connections/>
    <Inspector/>
  </div>;
}

const styles = `
.ab-diag { display:grid; grid-template-columns:minmax(0,1fr); min-width:0; gap:12px; color:#eff3fb; font:14px/1.5 system-ui,sans-serif; overflow-wrap:anywhere }
.ab-diag .diag-grid { display:grid; grid-template-columns:repeat(auto-fit,minmax(min(100%,280px),1fr)); gap:12px }
.ab-diag section { background:#181b21; border:1px solid #30333b; border-radius:14px; padding:14px; min-width:0 }
.ab-diag .diag-row,.ab-diag form { display:flex; flex-wrap:wrap; align-items:center; gap:10px }
.ab-diag .diag-row { justify-content:space-between }
.ab-diag form { padding:12px 0 }
.ab-diag button,.ab-diag select,.ab-diag input[type=search] { border:1px solid #465166; border-radius:8px; background:#202733; color:#e7edf7; padding:8px; min-height:44px; max-width:100%; min-width:0; font-size:14px }
.ab-diag input[type=search],.ab-diag select { flex:1 1 230px }
.ab-diag button,.ab-diag a { color:#a9d4ff; cursor:pointer }
.ab-diag a,.ab-diag label { display:inline-flex; gap:6px; align-items:center; min-height:44px }
.ab-diag button:disabled { opacity:.55; cursor:default }
.ab-diag small { color:#bdc5d3; font-size:13px }
.ab-diag [role=status] { color:#ffbf79 }
.ab-diag .diag-scroll { overflow:auto; max-height:55vh; margin-top:10px }
.ab-diag table { border-collapse:collapse; font:13px/1.5 monospace; width:100% }
.ab-diag th,.ab-diag td { white-space:pre-wrap; text-align:left; vertical-align:top; border-bottom:1px solid #343942; padding:8px; min-width:120px; max-width:420px }
.ab-diag th { position:sticky; top:0; background:#262b36 }
.ab-diag summary { cursor:pointer; color:#a9d4ff }
`;
