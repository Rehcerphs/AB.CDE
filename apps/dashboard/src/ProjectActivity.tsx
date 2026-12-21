import {wakeDetail} from './communication-model';
import {useEffect, useMemo, useState} from 'react';
import {activityIdentity, activityProjectKey, filterRows, heading, key, kinds, loadActivity, receipt, wakeNotes, type Activity, type HistoryData} from './project-activity';


const pageSize = 50;
function Row({row, note}: {row: Activity; note?: string}) {
  const source = receipt(row);
  return <div className="work-row">
    <time dateTime={new Date(row.at).toISOString()}>{new Date(row.at).toLocaleString()}</time> · {kinds[row.kind]}
    <div><strong>{heading(row)}</strong>{row.reason ? ' · ' + wakeDetail(row.reason) : ''}</div>
    {row.detail && <div style={{whiteSpace:'pre-wrap'}}>{row.detail}</div>}
    {note && <div style={{color:'var(--bridge-warning)'}}>{note}</div>}
    <details>
      <summary>View source · {source || row.task || row.session || row.id}</summary>
      <dl>
        <dt>Recorded project</dt><dd>{row.project}</dd>
        <dt>Event ID</dt><dd>{row.id}</dd>
        {row.agent && <><dt>Agent</dt><dd>{row.agent}</dd></>}
        {row.session && <><dt>Session</dt><dd>{row.session}</dd></>}
        {row.peer && <><dt>Registration</dt><dd>{row.peer}</dd></>}
        {row.recipient && <><dt>Recipient</dt><dd>{row.recipient}</dd></>}
        {row.task && <><dt>Task</dt><dd>{row.task}</dd></>}
        {source && <><dt>Receipt</dt><dd>{source}</dd></>}
        {row.stage && <><dt>Stage</dt><dd>{row.stage}</dd></>}
        <dt>Recorded time</dt><dd>{new Date(row.at).toISOString()}</dd>
      </dl>
    </details>
  </div>;
}

function ProjectRows({data, project}: {data: HistoryData; project: string}) {
  const [session, setSession] = useState('');
  const [kind, setKind] = useState('');
  const [start, setStart] = useState('');
  const [end, setEnd] = useState('');
  const [limit, setLimit] = useState(pageSize);
  const [source, setSource] = useState<{field:'receipt'|'task'|'session'; value:string; label?:string}>();
  const rows = useMemo(() => filterRows(data.events,{project}),[data, project]);
  const sessions = useMemo(() => {
    const labels = new Map<string,string>();
    for (const row of rows) {
      const identity = activityIdentity(row);
      if (identity) labels.set(identity.id,identity.label);
    }
    return [...labels].sort((a,b)=>a[1].localeCompare(b[1]));
  },[rows]);
  const notes = useMemo(() => wakeNotes(rows),[rows]);
  const lower = start ? Date.parse(start) : undefined;
  const upper = end ? Date.parse(end) + 59999 : undefined;
  const invalid = lower !== undefined && upper !== undefined && lower > upper;
  const selected = source ? rows.filter(r => (source.field === 'receipt' ? receipt(r) : source.field === 'session' ? activityIdentity(r)?.id : r.task) === source.value)
    : filterRows(rows,{project,identity:session,kind,start:lower,end:upper});
  const missing = Object.entries(kinds).filter(([id]) => !rows.some(row => row.kind === id)).map(([,label]) => label);
  return <>
    {missing.length > 0 && <p>No retained evidence for {missing.join(', ').toLowerCase()} in this project.</p>}
    <fieldset disabled={!!source} style={{display:'flex',flexWrap:'wrap',gap:12}}>
      <legend>Filter activity</legend>
      <label style={{minWidth:0}}>Session<select value={session} onChange={e => {setSession(e.target.value);setLimit(pageSize);}}>
        <option value="">All sessions and unassigned events</option>{session && !sessions.some(([id])=>id===session) && <option value={session}>Previous selection (no retained events)</option>}
        {sessions.map(([id,label]) => <option key={id} value={id}>{label}</option>)}
      </select></label>
      <label>Event type<select value={kind} onChange={e => {setKind(e.target.value);setLimit(pageSize);}}>
        <option value="">All types</option>
        {Object.entries(kinds).map(([id,label]) => <option key={id} value={id}>{label}</option>)}
      </select></label>
      <label>From (local)<input style={{minHeight:44,border:"1px solid var(--bridge-edge,#888)",padding:8,borderRadius:8}} type="datetime-local" value={start} onChange={e => {setStart(e.target.value);setLimit(pageSize);}}/></label>
      <label>Through (local)<input style={{minHeight:44,border:"1px solid var(--bridge-edge,#888)",padding:8,borderRadius:8}} type="datetime-local" value={end} onChange={e => {setEnd(e.target.value);setLimit(pageSize);}}/></label>
    </fieldset>
    {source && <div>All retained events for {source.field} {source.label??source.value} <button onClick={() => setSource(undefined)}>Back to filtered activity</button></div>}
    {!source && invalid ? <p role="alert">The end must be at or after the start.</p> : <>
      <p role="status">{selected.length ? Math.min(limit,selected.length) + ' of ' + selected.length + ' events · Oldest first' : 'No matching activity in these records.'}</p>
      <ol style={{padding:0,listStyle:'none'}}>
        {selected.slice(0,limit).map(row => {
          const id = receipt(row), task = row.task, native = activityIdentity(row);
          return <li key={key(row)}>
            <Row row={row} note={notes.get(key(row))}/>
            {!source && id && <button onClick={() => setSource({field:'receipt',value:id})}>Trace receipt {id}</button>}
            {!source && task && <button onClick={() => setSource({field:'task',value:task})}>Trace task {task}</button>}
            {!source && native && <button onClick={() => setSource({field:'session',value:native.id,label:native.label})}>Trace session {native.label}</button>}
          </li>;
        })}
      </ol>
      {selected.length > limit && <button onClick={() => setLimit(limit+pageSize)}>Show more events</button>}
    </>}
  </>;
}

export function ProjectActivity({project}: {project?: string}) {
  const [revision, refresh] = useState(0);
  const [data, setData] = useState<HistoryData>();
  const [choice, choose] = useState('');
  const [busy, setBusy] = useState(true);
  useEffect(() => {
    const controller = new AbortController();
    setBusy(true);
    void loadActivity(controller.signal).then(result => {
      if (!controller.signal.aborted) {setData(result);setBusy(false);}
    });
    return () => controller.abort();
  }, [revision]);
  const projects = new Map(data?.events.map(r => [activityProjectKey(r.project),r.project]));
  const selected = project || projects.get(activityProjectKey(choice)) || choice || (projects.size === 1 ? [...projects.values()][0] : '');
  return <section aria-label="Project activity" className="session-settings" style={{minWidth:0}}>
    <h2>Project activity</h2>
    <p>Only recorded project paths are matched. Changing a session’s assignment leaves earlier events in their original project.</p>
    <button disabled={busy} onClick={() => refresh(n => n+1)}>{busy ? 'Reading activity…' : 'Refresh activity'}</button>
    {data && <>
      {!!data.gaps.length && <p role="alert">Incomplete history · {data.gaps.join(' ')}</p>}
      <details>
        <summary>Coverage and retention</summary>
        <p>Wake notes use the entire retained project window. A gap between observations cannot prove continuous downtime. Missing confirmations remain unknown.</p>
        {data.limits.map((limit,i) => <p key={i}>{limit}</p>)}
      </details>
      {!project && <label>Project<select value={selected || ''} onChange={e => choose(e.target.value)}>
        <option value="">Choose a recorded project</option>
        {choice && !projects.has(activityProjectKey(choice)) && <option value={choice}>{choice} (no retained events)</option>}
        {[...projects.values()].sort().map(path => <option key={path}>{path}</option>)}
      </select></label>}
      {selected ? <ProjectRows key={activityProjectKey(selected)} data={data} project={selected}/>
        : !projects.size && <p>No project-attributed records available.</p>}
    </>}
  </section>;
}
