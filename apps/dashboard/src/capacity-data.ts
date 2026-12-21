type Limit = { name:string; usedPercent:number | null; resets:string | null };
export type Usage = {
  agent:string; limits:Limit[]; lines:string[]; maxUsedPercent:number | null;
  credits?:{ balance:string; unlimited:boolean; inUse:boolean } | null;
};
export type Models = { agent:string; defaultModel:string | null; models:string[] };
type Owner = { id:string; pid:number; ticket:number };
export type Resource = { resource:string; capacity:number | null; held:Owner[]; waiting:Owner[] };
type Snapshot<T> = { items:T[]; at:number | null };

export function remaining(used:unknown):number | null {
  return typeof used === 'number' && Number.isFinite(used) && used >= 0 && used <= 100
    ? Number((100-used).toFixed(10)) : null;
}

function validAgent(row:Usage | Models) {
  return typeof row?.agent === 'string' && !!row.agent;
}

function validOwners(rows:Owner[]) {
  return Array.isArray(rows) && rows.every(row => typeof row?.id === 'string' &&
    Number.isInteger(row.ticket) && Number.isInteger(row.pid));
}

export async function readUsage(signal:AbortSignal):Promise<Snapshot<Usage>> {
  const { reports, at } = await read('/api/usage?refresh=1',signal);
  if (!Array.isArray(reports) || !reports.every((row:Usage) => validAgent(row) &&
    Array.isArray(row.lines) && row.lines.every(line => typeof line === 'string') &&
    Array.isArray(row.limits) && row.limits.every(limit => typeof limit?.name === 'string' &&
      (limit.resets == null || typeof limit.resets === 'string')) &&
    (row.credits == null || typeof row.credits.balance === 'string'))) throw Error('Invalid usage');
  return { items:reports, at:Number.isFinite(at) && at > 0 && at <= 8.64e15 ? at : null };
}

export async function readModels(signal:AbortSignal):Promise<Snapshot<Models>> {
  const { reports } = await read('/api/models',signal);
  if (!Array.isArray(reports) || !reports.every((row:Models) => validAgent(row) &&
    (row.defaultModel == null || typeof row.defaultModel === 'string') &&
    Array.isArray(row.models) && row.models.every(model => typeof model === 'string'))) throw Error('Invalid models');
  return { items:reports, at:Date.now() };
}

export async function readSlots(signal:AbortSignal):Promise<Snapshot<Resource>> {
  const { resources } = await read('/api/resource-slots',signal,10000);
  if (!Array.isArray(resources) || !resources.every((row:Resource) => typeof row?.resource === 'string' &&
    validOwners(row.held) && validOwners(row.waiting))) throw Error('Invalid resources');
  return { items:resources, at:Date.now() };
}

async function read(path:string, signal:AbortSignal, timeout=65000) {
  const response = await fetch(path,{ credentials:'same-origin', cache:'no-store',
    signal:AbortSignal.any([signal,AbortSignal.timeout(timeout)]) });
  if (!response.ok) throw Error('Capacity read failed');
  return response.json();
}
