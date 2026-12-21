import {useTabState} from './tab-state';
import {useEffect, useRef, useState} from 'react';
import {Pressable, StyleSheet, Text, TextInput, View} from 'react-native';

const sources = {
  all: 'All history', message: 'Messages', run: 'Runs', decision: 'Decisions', transcript: 'Archived chats',
};
type Kind = keyof typeof sources;
type Hit = {
  id: string; at: number; snippet: string; kind: string; agent: string;
  session?: string; job?: string; project?: string; conversation?: string; partial?: boolean;
};
type Decision = {
  id: string; topic: string; text: string; createdAt: number; current: boolean;
  author: {name: string}; scope: 'all' | {sessions: string[]} | {project: string};
};
type Results = {hits: Hit[]; migration?: {notice: string}};
type Revisions = {decisions: Decision[]};
type Transcript = {records: {id: number; text: string; foreignHome?: boolean}[]; next: number | null; migration?: {notice: string}};

const date = (at: number) => new Date(at).toLocaleString();
function scopeLabel(scope: Decision['scope']) {
  return scope === 'all' ? 'All sessions' : 'project' in scope ? scope.project : scope.sessions.join(', ');
}

// Fetch only on submission or when a record opens. Ignore late responses after navigation.
function useRead<T>(path: string) {
  const [attempt, retry] = useState(0);
  const [state, setState] = useState<{path: string; data?: T; error?: string}>();
  useEffect(() => {
    if (!path) return;
    const controller = new AbortController();
    setState({path});
    async function load() {
      try {
        const response = await fetch(path, {
          credentials: 'same-origin', cache: 'no-store',
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(10000)]),
        });
        if (!response.ok) throw new Error(String(response.status));
        const data = await response.json() as T;
        if (!controller.signal.aborted) setState({path, data});
      } catch (error) {
        if (!controller.signal.aborted) setState({path, error: error instanceof Error && error.message === '404'
          ? 'This record is unavailable.' : 'Could not read history. Check your connection and try again.'});
      }
    }
    void load();
    return () => controller.abort();
  }, [path, attempt]);
  return {...(state?.path === path ? state : {}), reload: () => retry(n => n + 1)};
}

function Action({label, onPress, selected, primary}: {
  label: string; onPress: () => void; selected?: boolean; primary?: boolean;
}) {
  return <Pressable accessibilityRole="button" accessibilityState={{selected}} onPress={onPress}
    style={[styles.button, selected && styles.selected, primary && styles.primary]}>
    <Text style={[styles.label, primary && {color: 'var(--bridge-panel, #171717)'}]}>{label}</Text>
  </Pressable>;
}

function Pending({error, reload}: {error?: string; reload: () => void}) {
  return error ? <View style={styles.row}>
    <Text accessibilityRole="alert" style={styles.warning}>{error}</Text>
    <Action label="Retry" onPress={reload}/>
  </View> : <Text accessibilityLiveRegion="polite" style={styles.muted}>Loading…</Text>;
}

function Conversation({id}: {id: string}) {
  const [pages, setPages] = useState([0]);
  const page = useRead<Transcript>('/api/conversations/' + encodeURIComponent(id) + '?after=' + pages[pages.length - 1]);
  if (!page.data) return <Pending {...page}/>;
  const {records, next, migration} = page.data;
  return <View style={styles.stack}>
    <Text style={styles.label}>Archived records · Page {pages.length}</Text>
    {migration && <Text style={styles.warning}>{migration.notice}</Text>}
    {!records.length && <Text style={styles.muted}>No saved records on this page.</Text>}
    {records.map(record => <View key={record.id} style={styles.card}>
      {record.foreignHome && <Text style={styles.warning}>Record from a different Bridge home</Text>}
      <Text selectable style={styles.body}>{record.text}</Text>
    </View>)}
    <View style={styles.row}>
      {pages.length > 1 && <Action label="Previous records" onPress={() => setPages(pages.slice(0, -1))}/>}
      {next != null && <Action label="Next records" onPress={() => setPages([...pages, next])}/>}
    </View>
  </View>;
}

function Source({hit}: {hit: Hit}) {
  const source = useRead<{body: string}>('/api/history/' + encodeURIComponent(hit.id));
  const [thread, setThread] = useState(false);
  return <>
    <Text selectable style={styles.muted}>{[hit.project, hit.session, hit.job, hit.id].filter(Boolean).join(' · ')}</Text>
    {source.data ? <Text selectable style={styles.body}>{source.data.body}</Text> : <Pending {...source}/>}
    {!!hit.conversation && <>
      <Action label={thread ? 'Hide conversation' : 'Read conversation from start'} onPress={() => setThread(!thread)}/>
      {thread && <Conversation id={hit.conversation}/>}
    </>}
  </>;
}

function RevisionsView({decision}: {decision: Decision}) {
  // URL normalization removes dot-only segments, even when percent-encoded.
  const valid = decision.topic !== '.' && decision.topic !== '..';
  const revisions = useRead<Revisions>(valid ? '/api/decisions/' + encodeURIComponent(decision.topic) + '/history' : '');
  return <>
    <Text selectable style={styles.body}>{decision.text}</Text>
    <Text style={styles.label}>Topic history across scopes</Text>
    {!valid ? <Text style={styles.warning}>Revision history is unavailable for this topic.</Text> : !revisions.data ? <Pending {...revisions}/> : revisions.data.decisions.length === 0
      ? <Text style={styles.muted}>No saved revisions.</Text>
      : revisions.data.decisions.map(item => <View key={item.id} style={styles.card}>
        <Text style={styles.meta}>{item.current ? 'Current' : 'Superseded'} · {date(item.createdAt)} · {item.author.name}</Text>
        <Text selectable style={styles.muted}>{scopeLabel(item.scope)}</Text>
        <Text selectable style={styles.body}>{item.text}</Text>
      </View>)}
  </>;
}

function Result({title, summary, children}: {title: string; summary: string; children: React.ReactNode}) {
  const [open, setOpen] = useState(false);
  const card = useRef<View>(null);
  const trigger = useRef<View>(null);
  function close() {
    setOpen(false);
    trigger.current?.focus();
  }
  useEffect(() => {
    const element = card.current as unknown as HTMLElement | null;
    if (!open || !element) return;
    function escape(event: KeyboardEvent) {
      if (event.key === 'Escape' && !event.defaultPrevented) close();
    }
    element.addEventListener('keydown', escape);
    return () => element.removeEventListener('keydown', escape);
  }, [open]);
  return <View ref={card} style={styles.card}>
    <Pressable ref={trigger} accessibilityRole="button" accessibilityState={{expanded: open}}
      onPress={open ? close : () => setOpen(true)} style={styles.stack}>
      <Text style={styles.meta}>{title}</Text>
      <Text numberOfLines={3} style={styles.body}>{summary}</Text>
      <Text style={styles.label}>{open ? 'Close record' : 'Open record'}</Text>
    </Pressable>
    {open && <>{children}<Action label="Back to results" onPress={close}/></>}
  </View>;
}

function Decisions() {
  const [topic, setTopic] = useTabState('history-topic','');
  const [text, setText] = useTabState('history-text','');
  const [limit, setLimit] = useTabState('history-limit',25);
  const list = useRead<Revisions>('/api/decisions');
  const rows = list.data?.decisions.filter(item => item.topic.toLowerCase().includes(topic.trim().toLowerCase())
    && item.text.toLowerCase().includes(text.trim().toLowerCase()));
  return <View style={styles.stack}>
    <View style={styles.row}>
      <TextInput style={styles.input} accessibilityLabel="Filter by topic" placeholder="Filter by topic" placeholderTextColor="#a3a3a3"
        value={topic} onChangeText={v => {setTopic(v); setLimit(25);}}/>
      <TextInput style={styles.input} accessibilityLabel="Filter decision text" placeholder="Filter decision text" placeholderTextColor="#a3a3a3"
        value={text} onChangeText={v => {setText(v); setLimit(25);}}/>
      <Action label="Refresh decisions" onPress={list.reload}/>
    </View>
    {!rows ? <Pending {...list}/> : <>
      <Text accessibilityLiveRegion="polite" style={styles.muted}>{rows.length ? 'Current decisions · ' + rows.length
        : topic || text ? 'No matching decisions.' : 'No decisions recorded.'}</Text>
      {rows.slice(0, limit).map(row => <Result key={row.id} title={[row.topic, date(row.createdAt), row.author.name, scopeLabel(row.scope)].join(' · ')}
        summary={row.text}><RevisionsView decision={row}/></Result>)}
      {limit < rows.length && <Action label="Show more decisions" onPress={() => setLimit(limit + 25)}/>}
    </>}
  </View>;
}

function Search() {
  const [query, setQuery] = useTabState('history-query','');
  const [kind, setKind] = useTabState<Kind>('history-kind','all');
  const [submitted, setSubmitted] = useTabState('history-submitted','');
  const [invalid, setInvalid] = useState(false);
  const params = new URLSearchParams({q: submitted, limit: '50'});
  if (kind !== 'all') params.set('kind', kind);
  const results = useRead<Results>(submitted ? '/api/search?' + params : '');
  function submit() {
    const term = query.trim();
    setInvalid(!term);
    if (!term) return;
    if (term === submitted) results.reload();
    else setSubmitted(term);
  }
  return <View style={styles.stack}>
    <View style={styles.row}>
      <TextInput style={styles.input} accessibilityLabel="Search history" placeholder="Search local history" placeholderTextColor="#a3a3a3"
        maxLength={1000} returnKeyType="search" value={query} onChangeText={v => {setQuery(v); setInvalid(false);}} onSubmitEditing={submit}/>
      <Action primary label="Search" onPress={submit}/>
    </View>
    {invalid && <Text accessibilityRole="alert" style={styles.warning}>Enter search words.</Text>}
    <View style={styles.row}>
      {(Object.keys(sources) as Kind[]).map(key => <Action key={key} label={sources[key]} selected={kind === key} onPress={() => setKind(key)}/>)}
    </View>
    {!submitted ? <Text style={styles.muted}>Search indexed messages, run logs, decisions and saved CLI conversations.</Text>
      : !results.data ? <Pending {...results}/> : <>
        {results.data.migration && <Text style={styles.warning}>{results.data.migration.notice}</Text>}
        <Text accessibilityLiveRegion="polite" style={styles.muted}>{results.data.hits.length === 50 ? 'Top 50 matches'
          : results.data.hits.length ? 'Matches · ' + results.data.hits.length : 'No indexed matches'} for “{submitted}”</Text>
        {results.data.hits.map(hit => <Result key={hit.id}
          title={[hit.partial && 'Partial match', hit.kind, hit.agent, hit.job || hit.session, date(hit.at)].filter(Boolean).join(' · ')}
          summary={hit.snippet}><Source hit={hit}/></Result>)}
      </>}
  </View>;
}

export function History({decisions = false}: {decisions?: boolean}) {
  return decisions ? <Decisions/> : <Search/>;
}

const styles = StyleSheet.create({
  stack: {gap: 12, minWidth: 0},
  row: {flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8},
  card: {borderWidth: 1, borderColor: 'var(--bridge-edge, #404040)', backgroundColor: 'var(--bridge-panel, #171717)', borderRadius: 12, padding: 14, gap: 12},
  button: {minHeight: 44, justifyContent: 'center', alignItems: 'center', borderRadius: 8, borderWidth: 1, borderColor: 'var(--bridge-edge, #525252)', paddingHorizontal: 14},
  primary: {backgroundColor: 'var(--bridge-text, #fafafa)'},
  selected: {borderColor: 'var(--bridge-action, #7dd3fc)', backgroundColor: 'var(--bridge-active, #082f49)'},
  input: {flexBasis: 190, flexGrow: 1, flexShrink: 1, minWidth: 0, minHeight: 44, paddingHorizontal: 12, borderRadius: 8, borderWidth: 1, borderColor: 'var(--bridge-edge, #525252)', color: 'var(--bridge-text, #fafafa)', fontSize: 16},
  meta: {color: 'var(--bridge-action, #7dd3fc)', fontSize: 13, lineHeight: 19},
  label: {color: 'var(--bridge-text, #fafafa)', fontWeight: '600'},
  body: {color: 'var(--bridge-text, #e5e5e5)', fontSize: 15, lineHeight: 22},
  muted: {color: 'var(--bridge-muted, #bdbdbd)', lineHeight: 20},
  warning: {color: 'var(--bridge-warning, #fcd34d)', lineHeight: 20},
});
