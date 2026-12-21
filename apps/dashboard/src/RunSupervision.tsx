import {useEffect, useRef, useState} from 'react';
import {Pressable, Text, TextInput, View} from 'react-native';
import {authority, peerKey, read, runKey, sameLocation, splitLog, submit, validAddress,
  type Authority, type Command, type Run, type State} from './run-supervision-model';

type Child = {id: string; title: string; status: string};
type Chat = {items: {kind: string; text?: string; tool?: string; summary?: string; subagent?: {title: string}}[]; next: string; importing?: boolean};
type Log = {text: string; next: number; size: number; hasLog?: boolean};
const when = (run: Run) => new Date(run.startedAt).toLocaleString();

function Button({label, press, disabled = false, selected}: {
  label: string; press: () => void; disabled?: boolean; selected?: boolean;
}) {
  return <Pressable accessibilityRole="button" accessibilityState={{selected, disabled}} disabled={disabled} onPress={press}
    className={`min-h-11 justify-center rounded-lg border px-3 ${selected ? 'border-sky-300 bg-sky-950' : 'border-neutral-600'} ${disabled ? 'opacity-50' : ''}`}>
    <Text className="text-sm font-medium text-neutral-100">{label}</Text>
  </Pressable>;
}
function Field({label, value, change, multiline, maxLength, disabled}: {
  label: string; value: string; change: (value: string) => void; multiline?: boolean; maxLength?: number; disabled?: boolean;
}) {
  return <TextInput accessibilityLabel={label} editable={!disabled} placeholder={label} placeholderTextColor="#a3a3a3"
    value={value} onChangeText={change} multiline={multiline} maxLength={maxLength}
    className="min-h-11 rounded-lg border border-neutral-600 px-3 py-2 text-base text-neutral-100"/>;
}
function Block({title, value}: {title: string; value?: string}) {
  return value ? <View className="gap-1"><Text className="text-sm font-semibold text-sky-300">{title}</Text>
    <Text selectable className="text-sm leading-5 text-neutral-200">{value}</Text></View> : null;
}
function usePage<T>(path: string): {data?: T; error?: string} {
  const [result, set] = useState<{path: string; data?: T; error?: string}>();
  useEffect(() => {
    if (!path) return;
    const controller = new AbortController();
    read<T>(path, controller.signal).then(data => {
      if (!controller.signal.aborted) set({path, data});
    }, () => {
      if (!controller.signal.aborted) set({path, error: 'Unavailable. Refresh to try again.'});
    });
    return () => controller.abort();
  }, [path]);
  return result?.path === path ? result : {};
}
function Transcript({path}: {path: string}) {
  const [cursors, set] = useState(['0']);
  const {data, error} = usePage<Chat>(path + '?from=' + encodeURIComponent(cursors[cursors.length - 1]!));
  return <View className="gap-2">
    {!data ? <Block title="Transcript" value={error || 'Loading…'}/> : <>
      {data.importing && <Text className="text-amber-300">Transcript import in progress.</Text>}
      {!data.items.length && <Text className="text-neutral-400">No further items on this page.</Text>}
      {data.items.map((item, i) => <Block key={i} title={item.kind}
        value={[item.tool, item.summary, item.text, item.subagent?.title].filter(Boolean).join('\n')}/>)}
    </>}
    <View className="flex-row flex-wrap gap-2">
      {cursors.length > 1 && <Button label="Previous transcript page" press={() => set(cursors.slice(0, -1))}/>}
      {!!data?.next && !cursors.includes(data.next) && <Button label="Next transcript page" press={() => set([...cursors, data.next])}/>}
    </View>
  </View>;
}
function Turn({run}: {run: Run}) {
  const base = '/api/runs/' + encodeURIComponent(run.name);
  const [chat, show] = useState(run.hasLog === false);
  const [offset, setOffset] = useState(0);
  const [prefix, setPrefix] = useState('');
  const {data, error} = usePage<Log>(run.hasLog === false ? '' : base + '?from=' + offset);
  const log = splitLog(prefix + (data?.text || ''));
  return <View className="gap-3">
    <Block title={when(run) + ' · ' + run.status} value={[run.name, run.model, run.effort, run.permission || run.access].filter(Boolean).join(' · ')}/>
    <Block title="Prompt" value={log.prompt || run.prompt}/>
    <Block title="Steps" value={log.steps}/>
    <Block title="Answer" value={log.answer}/>
    {run.hasLog !== false && !data && <Block title="Run log" value={error || 'Loading…'}/>}
    {data && data.next < data.size && data.next > offset && <Button label="Load more steps" press={() => {
      setPrefix(prefix + data.text); setOffset(data.next);
    }}/>}
    <Button label={chat ? 'Hide CLI transcript' : 'Read CLI transcript'} press={() => show(!chat)}/>
    {chat && <Transcript path={base + '/chat'}/>}
  </View>;
}
function Children({job}: {job: string}) {
  const path = '/api/jobs/' + encodeURIComponent(job) + '/subagents';
  const {data, error} = usePage<{subagents: Child[]; importing?: boolean}>(path);
  const [selected, set] = useState('');
  return <View className="gap-2">
    <Text className="text-sm font-semibold text-sky-300">Native helpers</Text>
    {!data ? <Text className="text-neutral-400">{error || 'Loading…'}</Text> : <>
      {data.importing && <Text className="text-amber-300">History import in progress.</Text>}
      {!data.subagents.length && <Text className="text-neutral-400">No helpers reported.</Text>}
      {data.subagents.map(child => <View className="gap-2" key={child.id}>
        <Button label={[child.title, child.status, child.id].join(' · ')} selected={selected === child.id}
          disabled={!/^[a-zA-Z0-9_-]+$/.test(child.id)} press={() => set(selected === child.id ? '' : child.id)}/>
        {selected === child.id && <Transcript path={path + '/' + encodeURIComponent(child.id)}/>}
      </View>)}
    </>}
  </View>;
}

function Controls({run, access}: {run: Run; access: Authority}) {
  const {source, targets, job} = access;
  const [mode, choose] = useState<Command['kind']>('message');
  const [body, write] = useState('');
  const [note, annotate] = useState('');
  const [target, pick] = useState('');
  const [model, setModel] = useState('');
  const [effort, setEffort] = useState('');
  const [native, setNative] = useState('');
  const [busy, setBusy] = useState(false);
  const [locked, lock] = useState(false);
  const [receipt, setReceipt] = useState('');
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => pending.current?.abort(), []);
  async function send(command: Command) {
    if (pending.current || locked) return;
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true);
    setReceipt('Checking current ownership…');
    try {
      const result = await submit(run, access, command, controller.signal);
      setReceipt(result);
      if (command.kind === 'message') write('');
    } catch (error) {
      setReceipt(error instanceof Error ? error.message : 'Request failed.');
    } finally {
      pending.current = null;
      setBusy(false);
      lock(true);
    }
  }
  const settings = {...(model.trim() && {model: model.trim()}), ...(effort.trim() && {effort: effort.trim()}),
    ...(run.agent === 'codex' && native && {native_subagents: Number(native)})};
  const actions = {message: 'Follow-up', settings: 'Next turn', handoff: 'Handoff', availability: 'Availability'};
  const disabled = busy || locked;
  return <View className="gap-3 rounded-xl border border-neutral-700 p-3">
    <Block title="Supervisor" value={[source.name, source.sessionId || source.id, source.unavailable ? 'Unavailable' : 'Available'].join(' · ')}/>
    <View className="flex-row flex-wrap gap-2">
      {(Object.keys(actions) as Command['kind'][]).map(key => <Button key={key} label={actions[key]} selected={mode === key} disabled={disabled} press={() => choose(key)}/>)}
    </View>
    {mode === 'message' && <>
      {access.status === 'paused' && <Text className="text-amber-300">Resume through the supervisor before sending a follow-up.</Text>}
      <Field label="Follow-up for this job" value={body} change={write} multiline maxLength={200000} disabled={disabled}/>
      <Button label={'Send follow-up to ' + job} disabled={disabled || !body.trim() || access.status === 'paused'} press={() => void send({kind: 'message', body})}/>
    </>}
    {mode === 'settings' && <>
      <Block title="Next turn only · permissions unchanged" value={Object.entries(access.next || {}).map(([k,v]) => k + ' = ' + String(v)).join('\n') || 'Keep existing values by leaving fields blank.'}/>
      <Field label="Model" value={model} change={setModel} disabled={disabled}/>
      <Field label="Reasoning effort" value={effort} change={setEffort} disabled={disabled}/>
      {run.agent === 'codex' && <Field label="Native helpers (0–32)" value={native} change={setNative} disabled={disabled}/>}
      <Button label="Save next turn settings" disabled={disabled || !Object.keys(settings).length || (!!native && (!/^\d+$/.test(native) || Number(native) > 32))}
        press={() => void send({kind: 'settings', settings})}/>
    </>}
    {mode === 'handoff' && <>
      <Block title="Transfer this job and its descendants" value={job + ' · Other top-level jobs stay with ' + source.name + '.'}/>
      {!targets.length && <Text className="text-neutral-400">No other available local supervisors.</Text>}
      {targets.map(p => <Button key={peerKey(p)} label={[p.name,p.agent,p.sessionId || p.id].join(' · ')} selected={target === peerKey(p)}
        disabled={disabled} press={() => pick(peerKey(p))}/>)}
      <Field label="Handoff note (optional)" value={note} change={annotate} multiline maxLength={4000} disabled={disabled}/>
      <Button label="Confirm job handoff" disabled={disabled || !target} press={() => void send({kind: 'handoff', target, note})}/>
    </>}
    {mode === 'availability' && <>
      <Block title="Coordinator-wide change" value={'This affects supervision of all jobs for ' + source.name + '. Project failover can reassign jobs.'}/>
      <Button label={source.unavailable ? 'Resume job supervision' : 'Mark coordinator unavailable'} disabled={disabled} press={() => void send({kind: 'availability'})}/>
    </>}
    {!!receipt && <Text accessibilityLiveRegion="polite" selectable className="text-amber-200">{receipt}{locked ? ' Refresh supervision to check current state.' : ''}</Text>}
  </View>;
}

function Detail({run}: {run: Run}) {
  const {data, error} = usePage<State>('/api/state');
  const [older, append] = useState<Run[]>([]);
  const [cursor, advance] = useState<string | null>();
  const [status, report] = useState('');
  const [active, select] = useState(runKey(run));
  const next = cursor === undefined ? (run.host ? data?.remoteRuns?.[run.host]?.next : data?.runsNext) : cursor;
  const all = [...new Map([run, ...(data?.runs || []), ...older].filter(r => sameLocation(run, r)).map(r => [runKey(r), r])).values()];
  const turns = all.filter(r => run.job ? r.job === run.job && r.agent === run.agent : runKey(r) === runKey(run)).sort((a,b) => a.startedAt - b.startedAt);
  const children = run.job ? all.filter(r => r.parentJob === run.job) : [];
  const selected = turns.find(r => runKey(r) === active) || run;
  const access = data && authority(selected, data);
  async function more() {
    if (!next || status === 'Loading…') return;
    report('Loading…');
    const query = new URLSearchParams({before: next});
    if (run.host) query.set('host', run.host);
    try {
      const page = await read<{runs: Run[]; next: string | null}>('/api/runs?' + query);
      append(existing => [...existing, ...page.runs]);
      advance(page.next === next ? null : page.next);
      report('');
    } catch { report('Older activity unavailable.'); }
  }
  return <View className="gap-3">
    <Block title="Job activity" value={[run.job, run.rootName, run.rootSession, run.remote?.host, run.remote?.name].filter(Boolean).join(' · ')}/>
    {!data && <Text className="text-neutral-400">{error || 'Reading job activity…'}</Text>}
    {turns.length > 1 && <View className="gap-2">{turns.map(t => <Button key={runKey(t)} label={when(t) + ' · ' + t.name}
      selected={active === runKey(t)} press={() => select(runKey(t))}/>)}</View>}
    {children.map(child => <Block key={runKey(child)} title="Delegated child turn" value={[child.job, child.name, child.status, when(child)].join(' · ')}/>)}
    {!!next && <Button label="Check older pages for turns and children" disabled={status === 'Loading…'} press={() => void more()}/>}
    {!!status && <Text className="text-amber-300">{status}</Text>}
    {access ? <Controls key={active} run={selected} access={access}/> :
      <Text className="text-neutral-400">Read only. Controls require the latest local top-level turn and its verified live supervisor.</Text>}
    {validAddress(selected.name, selected.host) ? <Turn key={active} run={selected}/> : <Text className="text-amber-300">Run address unavailable.</Text>}
    {!!run.job && !run.remote && validAddress(run.job, run.host) && <Children job={run.job}/>}
  </View>;
}

export function RunSupervision({run}: {run: Run}) {
  const [revision, refresh] = useState(0);
  return <View className="gap-3">
    <Button label="Refresh supervision" press={() => refresh(n => n + 1)}/>
    <Detail key={runKey(run) + revision} run={run}/>
  </View>;
}
