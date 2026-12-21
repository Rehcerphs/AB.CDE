import { useEffect, useRef, useState } from 'react';
import { changes, defaults, featureKeys, features, featureStatus, flags, modelReports, networkName, networkSettings } from './native-settings-data';

type Section = 'general'|'features'|'connections';

function useSettings<T,P extends object>(request:(signal:AbortSignal,patch?:P)=>Promise<T>,auto=true) {
  const [data,setData] = useState<T>();
  const [busy,setBusy] = useState(auto);
  const [notice,setNotice] = useState('');
  const active = useRef<AbortController|null>(null);
  async function run(patch?:P) {
    if (active.current) return;
    const job = active.current = new AbortController();
    setNotice(patch?'Saving…':'Loading…');
    setBusy(true);
    try {
      const response = await request(job.signal,patch);
      if (!job.signal.aborted) {
        setData(response);
        setNotice(patch?'Saved.':'');
      }
    } catch {
      if (!job.signal.aborted) {
        setData(undefined);
        setNotice(patch?'Save outcome unknown. Reload settings before trying again.':'Could not load settings. Try again.');
      }
    } finally {
      if (active.current===job) {
        active.current = null;
        setBusy(false);
      }
    }
  }
  useEffect(()=>{
    if (auto) void run();
    return ()=>{active.current?.abort();active.current=null;};
  },[request,auto]);
  return {data,busy,notice,run};
}

function Models() {
  const models = useSettings(modelReports,false);
  return <section>
    <div className="set-row"><strong>Available models</strong>
      <button disabled={models.busy} onClick={()=>void models.run()}>{models.data?'Refresh models':'Check models'}</button>
    </div>
    <small>Reads local CLI reports on demand. Bridge may return cached details.</small>
    <div role="status">{models.notice}</div>
    {models.data?.length===0 && <p>No models reported.</p>}
    {models.data?.map(r=><details key={r.agent}>
      <summary>{r.agent} · Default {r.defaultModel || 'unspecified'}</summary>
      {r.lines.length?r.lines.map((line,i)=><div key={i}>{line.startsWith('Could not list')?'Model list unavailable':line}</div>):'No model details reported.'}
    </details>)}
  </section>;
}

function General() {
  const {data,busy,notice,run} = useSettings(defaults);
  const [draft,setDraft] = useState<string>();
  const value = draft ?? String(data?.value ?? '');
  return <>
    <section>
      <div className="set-row"><strong>New Codex jobs</strong>
        <button disabled={busy} onClick={()=>{setDraft(undefined);void run();}}>Reload defaults</button>
      </div>
      {data && <form onSubmit={event=>{
        event.preventDefault();
        if (!value || Number(value)===data.value) return;
        setDraft(undefined);
        void run({codexSubagents:Number(value)});
      }}>
        <label>Maximum native subagents
          <input type="number" required min={0} max={data.max} step={1} disabled={busy}
            value={value} onChange={event=>setDraft(event.target.value)}/>
        </label>
        <small>0 disables subagents. Built-in default {data.initial} · Maximum {data.max}. Running jobs keep their settings.</small>
        <button disabled={busy || !value || Number(value)===data.value}>Save default</button>
      </form>}
      <div role="status">{draft===undefined?notice:'Editing default'}</div>
    </section>
    <Models/>
    <a href="/classic/">Classic defaults and model reports ↗</a>
  </>;
}

function Features() {
  const {data,busy,notice,run} = useSettings(flags);
  const status = useSettings(featureStatus);
  const [draft,setDraft] = useState<typeof data>();
  const values = draft ?? data;
  const patch = data && values ? changes(data,values) : {};
  const dirty = !!Object.keys(patch).length;
  return <section>
    <div className="set-row"><strong>Global tool availability</strong>
      <button disabled={busy || status.busy} onClick={()=>{setDraft(undefined); void run();void status.run();}}>Reload tools</button>
    </div>
    <p>Each live session also needs permission. Turning a tool on can restore access for sessions with existing grants.</p>
    {values && <div className="set-grid">
      {featureKeys.map(key=><label key={key}>
        <input type="checkbox" checked={values[key]} disabled={busy || key==='workerGrading'}
          onChange={event=>setDraft({...values,[key]:event.target.checked})}/>
        <span>{features[key]}<small>{key==='workerGrading'?'Recording disabled pending trusted review':
          status.data?.[key] ?? (status.busy?'Checking capability…':'Capability unknown')}</small></span>
      </label>)}
    </div>}
    <div role="status">{dirty?'Unsaved tool changes':notice}</div>
    <div className="set-row">
      {values && <button disabled={!dirty || busy} onClick={()=>{setDraft(undefined);void run(patch);}}>Save tools</button>}
      <a href="/classic/#extensionSettings">Classic tool actions and session grants ↗</a>
    </div>
  </section>;
}

function Network() {
  const {data,busy,notice,run} = useSettings(networkSettings);
  const [draft,setDraft] = useState<NonNullable<typeof data>["fields"]>();
  const [review,setReview] = useState(false);
  const fields = draft ?? data?.fields;
  const patch = data && fields ? changes(data.fields,fields) : {};
  const dirty = !!Object.keys(patch).length;
  return <section>
    <div className="set-row"><strong>Network settings</strong>
      <button disabled={busy} onClick={()=>{setDraft(undefined);setReview(false);void run();}}>Reload network</button>
    </div>
    {fields && data && <>
      <p>Listener · {data.listener}</p>
      <form onSubmit={event=>{event.preventDefault(); if (dirty) setReview(true);}}>
        <fieldset disabled={busy || review}>
          <label><input type="checkbox" checked={fields.enabled} onChange={e=>setDraft({...fields,enabled:e.target.checked})}/>Enable networking</label>
          <label>PC name<input type="text" required maxLength={64} pattern={networkName.source}
            title="Start with a letter or digit. Letters, digits, dots, dashes and underscores are allowed."
            value={fields.name} onChange={e=>setDraft({...fields,name:e.target.value})}/></label>
          <label>Reachable from<select value={fields.bind} onChange={e=>setDraft({...fields,bind:e.target.value})}>
            <option value="127.0.0.1">This PC only</option>
            <option value="0.0.0.0">All IPv4 interfaces</option>
            {!['127.0.0.1','0.0.0.0'].includes(data.fields.bind) && <option value={data.fields.bind}>{data.fields.bind}</option>}
          </select></label>
          <label>Port<input type="number" required min={0} max={65535} step={1} value={Number.isNaN(fields.port)?'':fields.port}
            onChange={e=>setDraft({...fields,port:e.target.valueAsNumber})}/></label>
          <label><input type="checkbox" checked={fields.discovery} onChange={e=>setDraft({...fields,discovery:e.target.checked})}/>Find PCs automatically</label>
          <button disabled={!dirty}>Review network changes</button>
        </fieldset>
      </form>
      {review && <div className="set-review">
        <strong>Applying changes restarts or stops the listener and can interrupt connected jobs and file transfers.</strong>
        <p>{fields.enabled?'Enable':'Disable'} networking · {fields.name} · {fields.bind} · Port {fields.port} · Discovery {fields.discovery?'on':'off'}</p>
        {data.remoteJobs && <p>Remote jobs are configured. Existing permissions will remain in effect.</p>}
        <div className="set-row">
          <button disabled={busy} onClick={()=>setReview(false)}>Back to editing</button>
          <button disabled={busy} onClick={()=>{setReview(false);setDraft(undefined);void run(patch);}}>Apply network changes</button>
        </div>
      </div>}
    </>}
    <div role="status">{dirty?'Unsaved network changes':notice}</div>
    <a href="/classic/#/network">Classic pairing, connection checks and transfers ↗</a>
  </section>;
}

export function NativeSettings({section}:{section:Section}) {
  return <div className="ab-settings">
    <style>{styles}</style>
    {section==='general'?<General/>:section==='features'?<Features/>:<Network/>}
  </div>;
}

const styles = `
.ab-settings { display:grid; grid-template-columns:minmax(0,1fr); min-width:0; gap:14px; font:14px/1.5 system-ui,sans-serif; color:#edf1f7; overflow-wrap:anywhere }
.ab-settings section { background:#181b21; padding:16px; border:1px solid #30333b; border-radius:14px; min-width:0 }
.ab-settings .set-row,.ab-settings label { display:flex; align-items:center; gap:10px; min-height:44px }
.ab-settings .set-row { justify-content:space-between; flex-wrap:wrap }
.ab-settings form,.ab-settings fieldset { display:grid; gap:8px; grid-template-columns:minmax(0,1fr); padding:0; border:0; margin:12px 0; min-width:0 }
.ab-settings fieldset label,.ab-settings form>label { flex-wrap:wrap; justify-content:space-between }
.ab-settings fieldset label:has(input[type=checkbox]) { justify-content:flex-start }
.ab-settings button,.ab-settings input:not([type=checkbox]),.ab-settings select { max-width:100%; min-width:0; box-sizing:border-box; background:#202733; border:1px solid #45536a; border-radius:8px; color:#edf1f7; padding:8px; font-size:14px; min-height:44px }
.ab-settings button,.ab-settings a,.ab-settings summary { cursor:pointer; color:#a9d4ff }
.ab-settings button:disabled { opacity:.55; cursor:default }
.ab-settings summary,.ab-settings a { display:block; line-height:1.5; padding:12px 0 }
.ab-settings summary { display:list-item }
.ab-settings small { display:block; color:#b7c1d1; font-size:13px }
.ab-settings [role=status],.ab-settings .set-review { color:#ffcc91 }
.ab-settings .set-grid { display:grid; grid-template-columns:repeat(auto-fit,minmax(min(100%,245px),1fr)); gap:12px; margin-bottom:16px }
.ab-settings input[type=checkbox] { width:18px; height:18px; flex-shrink:0 }
`;
