// Keep exact historical paths. Preserve drive roots and POSIX case, and never resolve present-day aliases.
export function activityProjectKey(path: string) {
  const normal = /^(?:[a-z]:[\\/]|\\\\|\/\/)/i.test(path) ? path.replaceAll('\\','/').toLowerCase() : path;
  return /^(?:[a-z]:)?\/+$/i.test(normal) ? normal : normal.replace(/\/+$/, '');
}

export const kinds = {
  assignment: 'Assignment', message: 'Message', decision: 'Decision', task: 'Task',
  connection: 'Connection', delivery: 'Delivery',
};
export type Kind = keyof typeof kinds;
export type Activity = {
  id: string; kind: Kind; project: string; at: number; label?: string; detail?: string;
  agent?: string | null; session?: string | null; peer?: string | null; recipient?: string;
  stage?: string; reason?: string | null; task?: string; receipt?: string;
};
export type HistoryData = {events: Activity[]; gaps: string[]; limits: string[]};
type Turn = {
  name: string; job?: string; agent: string; metadataVersion?: number; jobStartedAt?: number;
  workdir?: string; repoRoot?: string; host?: string; remote?: unknown; recovered?: boolean;
  startedAt: number; finishedAt?: number; status: string; by?: string;
};
type Decision = {id: string; scope: 'all' | {sessions: string[]} | {project: string}; topic: string; text: string; createdAt: number};

const stages: Record<string,string> = {
  delivered: 'Delivered to inbox', queued: 'Queued', wake_requested: 'Wake requested',
  wake_failed: 'Wake failed', wake_unknown: 'Wake outcome unknown', wake_skipped: 'Wake skipped',
  wake_accepted: 'Wake accepted by transport', read: 'Bridge read receipt', replied: 'Reply recorded',
};
export function heading(row: Activity) {
  return row.label || (row.stage && Object.hasOwn(stages,row.stage) && stages[row.stage]) || row.stage || kinds[row.kind];
}
export function receipt(row: Activity) {
  return row.receipt || (row.kind === 'delivery' || row.kind === 'message' ? row.id : undefined);
}
export function key(row: Activity) {
  return JSON.stringify([activityProjectKey(row.project),row.kind,row.id,row.at,row.agent,row.session,row.peer,
    row.task,receipt(row),row.stage,row.recipient,row.reason]);
}
const rank = ['stored','queued','delivered','wake_requested','wake_failed','wake_unknown','wake_skipped','wake_accepted','read','replied'];
export function ordered(rows: Activity[]) {
  const unique = new Map<string,Activity>();
  for (const row of rows) {
    if (typeof row?.project !== 'string' || !row.project.trim() || !row.id || !Object.hasOwn(kinds,row.kind)
      || !Number.isSafeInteger(row.at) || row.at <= 0 || row.at > 8640000000000000) continue;
    unique.set(key(row), row);
  }
  return Array.from(unique.values()).sort((a,b) => a.at - b.at ||
    rank.indexOf(a.stage || '') - rank.indexOf(b.stage || '') || key(a).localeCompare(key(b)));
}
// Activity sources are local. Only a known harness and native chat can span registrations.
export function activityIdentity(row: Activity) {
  if (row.agent && row.agent !== 'other' && row.session) {
    return {id:JSON.stringify(['session',row.agent,row.session]), label:row.agent+' · '+row.session};
  }
  if (row.peer) {
    return {id:JSON.stringify(['registration',row.agent,row.peer]), label:(row.agent||'Unknown harness')+' · registration '+row.peer};
  }
  return undefined;
}
export type Filter = {project: string; kind?: string; identity?: string; start?: number; end?: number};
export function filterRows(rows: Activity[], filter: Filter) {
  const project = activityProjectKey(filter.project);
  return rows.filter(row => activityProjectKey(row.project) === project &&
    (!filter.kind || row.kind === filter.kind) && (!filter.identity || activityIdentity(row)?.id === filter.identity) &&
    row.at >= (filter.start ?? 0) && row.at <= (filter.end ?? Infinity));
}

// Correlate only matching native identities, or the same registration when a native ID was absent.
// A successful transport request says nothing about model consumption or an intervening silent period.
export function wakeNotes(rows: Activity[]) {
  const notes = new Map<string,string>();
  const failures = new Map<string,Activity>();
  const pending = new Map<string,Activity>();
  for (const row of rows) {
    if (row.kind !== 'delivery' || !row.stage?.startsWith('wake_')) continue;
    const identity = activityIdentity(row);
    if (!identity) {
      notes.set(key(row),'No session or registration identity for correlation.');
      continue;
    }
    const target = JSON.stringify([activityProjectKey(row.project),identity.id]);
    // A reconnect can show recovery for the chat, but cannot settle an earlier registration's send.
    const attempt = JSON.stringify([target,row.peer,receipt(row),row.recipient]);
    if (row.stage === 'wake_requested') {
      pending.set(attempt,row);
      notes.set(key(row),'No matching wake outcome in these records.');
    }
    if (['wake_accepted','wake_unknown'].includes(row.stage) || (row.stage === 'wake_failed' && row.reason !== 'preflight')) {
      const request = pending.get(attempt);
      if (request) notes.delete(key(request));
      pending.delete(attempt);
    }
    if (row.stage === 'wake_failed' && !failures.has(target)) failures.set(target,row);
    if (row.stage === 'wake_accepted') {
      const first = failures.get(target);
      const elapsed = first && row.at > first.at ? (row.at - first.at) / 60000 : 0;
      const interval = first && elapsed ? Math.floor(elapsed / 60) + ' h ' + Math.floor(elapsed % 60) + ' min after first observed failure (' + receipt(first) + '). ' : '';
      notes.set(key(row), interval + 'Transport acceptance only. Model turn unconfirmed.');
      failures.delete(target);
    }
  }
  return notes;
}

function turns(input: {runs: Turn[]}): HistoryData {
  const events: Activity[] = [];
  for (const run of input.runs) {
    // Legacy headers infer folders from display text. Never apply the current owner or current project to an old turn.
    if (!run.metadataVersion || run.host || run.remote || run.recovered || !(run.repoRoot || run.workdir)) continue;
    const row: Activity = {kind:'task', id:run.name, project:run.repoRoot || run.workdir!,
      task:run.job || run.name, at:run.jobStartedAt ?? run.startedAt, agent:run.agent, label:'Turn started',
      detail:[run.name,run.by && 'Started by ' + run.by,'Last reported status · ' + run.status].filter(Boolean).join(' · ')};
    events.push(row);
    if (run.finishedAt && run.finishedAt > row.at) events.push({...row,at:run.finishedAt,label:'Turn finished'});
  }
  return {events,gaps:[],limits:['Tasks use the newest dashboard page and recorded repository or working folders. Remote, recovered and unverified turns are omitted.']};
}
function decisions(input: {decisions: Decision[]}): HistoryData {
  const events: Activity[] = [];
  for (const d of input.decisions) {
    if (d.scope !== 'all' && 'project' in d.scope) events.push({kind:'decision',id:d.id,project:d.scope.project,at:d.createdAt,label:d.topic,detail:d.text});
  }
  return {events,gaps:[],limits:['Only current project-scoped decisions are included. Earlier revisions are available in Decisions.']};
}

export const assignmentKey = 'ab-cde:assignments:v1';
export function assignments(): HistoryData {
  const limits = ['Assignments come from this browser only. Up to 500 changes are retained. Records older than seven days expire on the next assignment.'];
  try {
    const records: unknown = JSON.parse(localStorage.getItem(assignmentKey) ?? '[]');
    if (!Array.isArray(records)) throw new Error();
    const events: Activity[] = [];
    for (const item of records) {
      if (item?.kind !== 'assignment' || typeof item.id !== 'string' || !item.id ||
          typeof item.project !== 'string' || !item.project.trim() || !Number.isSafeInteger(item.at) || item.at <= 0 ||
          ['peer','session','agent','label','detail'].some(field => item[field] != null && typeof item[field] !== 'string')) continue;
      const {id,project,at,session,peer,agent,label,detail} = item;
      events.push({kind:'assignment',id,project,at,session,peer,agent,label,detail});
    }
    return {events:ordered(events).slice(-500),limits,
      gaps:events.length === records.length ? [] : ['Some browser assignment records were invalid.']};
  } catch {
    return {events:[],limits,gaps:['Browser assignment history unavailable.']};
  }
}

export async function loadActivity(signal: AbortSignal): Promise<HistoryData> {
  const sources: [string,string,(data: unknown) => HistoryData][] = [
    ['/api/project-activity','Project events', data => data as HistoryData],
    ['/api/state','Task history',data => turns(data as {runs:Turn[]})],
    ['/api/decisions','Decisions',data => decisions(data as {decisions:Decision[]})],
  ];
  const pages = await Promise.all(sources.map(async ([url,name,parse]) => {
    try {
      const response = await fetch(url,{credentials:'same-origin',cache:'no-store',signal:AbortSignal.any([signal,AbortSignal.timeout(12000)])});
      if (!response.ok) throw new Error();
      const page = parse(await response.json());
      if (![page.events,page.gaps,page.limits].every(Array.isArray)) throw new Error();
      return page;
    } catch {
      return {events:[],gaps:[name + ' unavailable.'],limits:[]};
    }
  }));
  pages.push(assignments());
  return {events:ordered(pages.flatMap(p => p.events)),gaps:pages.flatMap(p => p.gaps),limits:pages.flatMap(p => p.limits)};
}
