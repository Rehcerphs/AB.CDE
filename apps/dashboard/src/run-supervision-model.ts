export type Run = {
  name: string; agent: string; startedAt: number; status: string; job?: string; jobStartedAt?: number;
  owner?: string | null; by?: string; rootName?: string; rootSession?: string; parentJob?: string;
  host?: string; remote?: {host: string; name: string}; hasLog?: boolean; prompt?: string;
  model?: string | null; permission?: string; effort?: string | null; access?: string;
};
type Peer = {
  name: string; id: string; sessionId?: string | null; agent: string; host?: string; jobAgent?: string;
  subagent?: boolean; unavailable?: boolean; startedAt: number; projectGroup?: string;
};
export type State = {
  runs: Run[]; runsNext?: string | null; remoteRuns?: Record<string, {next?: string | null}>;
  peers: Peer[]; jobs: Record<string, {status?: string; remote?: unknown; next?: Record<string, unknown>}>;
  brokerState: string; rosterConfirmed?: boolean;
};

export function runKey(r: Run) {
  return JSON.stringify([r.host, r.remote?.host, r.remote?.name, r.name, r.agent, r.startedAt,
    r.job, r.jobStartedAt, r.by, r.owner, r.rootName, r.rootSession, r.parentJob]);
}
export function peerKey(p: Peer) {
  return JSON.stringify([p.name, p.id, p.sessionId, p.startedAt, p.agent, p.projectGroup, !!p.unavailable]);
}
export function sameLocation(a: Run, b: Run) {
  return a.host === b.host && a.remote?.host === b.remote?.host && a.remote?.name === b.remote?.name;
}
export function validAddress(name: string, host?: string) {
  const local = host ? name.slice(host.length + 1) : name;
  return (!host || (/^[\w.-]+$/.test(host) && name.startsWith(host + '/')))
    && /^[\w.-]+$/.test(local) && local !== '.' && local !== '..';
}
function master(p: Peer) {
  return p.id && !p.host && !p.subagent && !p.jobAgent && validAddress(p.name)
    && ['claude','codex','opencode','antigravity','muse','dsh'].includes(p.agent);
}

// Only the newest, unambiguous local turn may operate on the continuing job.
export function authority(run: Run, state: State) {
  if (!run.job || !run.by || !run.rootSession || run.parentJob || run.remote || run.host ||
      !validAddress(run.name) || !validAddress(run.job) || !state.jobs[run.job] || state.jobs[run.job]?.remote ||
      (state.rosterConfirmed ?? state.brokerState==='running') !== true || !['running','slow'].includes(state.brokerState)) return;
  const turns = state.runs.filter(r => r.job === run.job && r.startedAt >= run.startedAt);
  if (turns.length !== 1 || runKey(turns[0]!) !== runKey(run) || turns[0]!.status !== run.status) return;
  const owner = run.owner || run.by;
  if (run.rootName && run.rootName !== owner) return;
  const peers = state.peers.filter(p => master(p) && state.peers.filter(other => other.name === p.name).length === 1);
  const source = peers.find(p => p.name === owner && (p.id === run.rootSession || p.sessionId === run.rootSession));
  if (!source) return;
  return {source, targets: peers.filter(p => p.id !== source.id && !p.unavailable), job: run.job,
    status: state.jobs[run.job]?.status, next: state.jobs[run.job]?.next};
}
export type Authority = NonNullable<ReturnType<typeof authority>>;
export type Command =
  | {kind: 'message'; body: string}
  | {kind: 'settings'; settings: Record<string, string | boolean | number>}
  | {kind: 'handoff'; target: string; note: string}
  | {kind: 'availability'};

export async function read<T>(path: string, signal?: AbortSignal): Promise<T> {
  const timeout = AbortSignal.timeout(12000);
  const response = await fetch(path, {credentials: 'same-origin', cache: 'no-store',
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout});
  if (!response.ok) throw new Error('Read unavailable (HTTP ' + response.status + ').');
  return response.json();
}

export async function submit(run: Run, expected: Authority, command: Command, signal: AbortSignal) {
  const state = await read<State>('/api/state', signal);
  const now = authority(run, state);
  if (!now || peerKey(now.source) !== peerKey(expected.source) || now.status !== expected.status ||
      JSON.stringify(now.next) !== JSON.stringify(expected.next)) throw new Error('Supervision or settings changed. Refresh before trying again.');
  let endpoint = '/api/subagents/' + command.kind;
  let payload: object;
  switch (command.kind) {
    case 'handoff': {
      const target = now.targets.find(p => peerKey(p) === command.target);
      if (!target || !expected.targets.some(p => peerKey(p) === command.target)) throw new Error('Target changed. Refresh before choosing a supervisor.');
      payload = {from: now.source.name, to: target.name, jobs: [now.job], note: command.note.trim() || undefined};
      break;
    }
    case 'availability':
      endpoint = '/api/coordinator/availability';
      payload = {name: now.source.name, unavailable: !now.source.unavailable};
      break;
    case 'message':
      if (!command.body.trim() || now.status === 'paused') throw new Error('A message and an unpaused job are required.');
      payload = {run: run.name, body: command.body.trim()};
      break;
    case 'settings': payload = {run: run.name, settings: command.settings}; break;
  }
  signal.throwIfAborted();
  // Once submitted, never retry automatically or treat a lost reply as a rejection.
  const uncertain = new Error('Outcome unknown. Check current supervision and job activity before repeating this request.');
  const response = await fetch(endpoint, {method: 'POST', credentials: 'same-origin',
    headers: {'x-agent-bridge': '1', 'content-type': 'application/json'}, body: JSON.stringify(payload),
    signal: AbortSignal.timeout(35000)}).catch(() => {throw uncertain;});
  const result = await response.json().catch(() => null);
  if (!result || response.status >= 500) throw uncertain;
  if (!response.ok || result.isError) throw new Error(result.error || result.text || 'Request declined.');
  if (command.kind === 'availability') {
    if (result.id !== now.source.id || result.name !== now.source.name || !!result.unavailable !== !now.source.unavailable) throw uncertain;
    return result.unavailable ? 'Coordinator marked unavailable.' : 'Coordinator marked available.';
  }
  if (typeof result.text !== 'string' || !result.outcome) throw uncertain;
  return result.outcome + ' · ' + result.text;
}

export function splitLog(raw: string) {
  const marker = /\r?\n *---\r?\n(?=\d\d:\d\d:\d\d started )/.exec(raw);
  if (!marker) return {prompt: '', steps: raw, answer: ''};
  const prompt = raw.slice(0, marker.index).replace(/^[^\n]*\n/, '').replace(/^ {9}/gm, '');
  const entries = raw.slice(marker.index + marker[0].length).split(/\n(?=\d\d:\d\d:\d\d )/);
  const answer = entries.findLastIndex(line => /^\d\d:\d\d:\d\d answer: /.test(line));
  return {prompt, answer: answer < 0 ? '' : entries.splice(answer, 1)[0]!.slice(17).replace(/^ {9}/gm, ''), steps: entries.join('\n')};
}
