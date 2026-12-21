type Machine = {id:string; name:string; connected?:boolean};
type Device = {name:string; revoked:boolean};
type Table = {name:string; kind:'table'|'view'; rows?:number};
type Database = {db:string; tables:Table[]};
export type Query = {db:string; table:string; filter:string; raw:boolean; offset:number};
type Page = {columns:string[]; rows:unknown[][]; note?:string; total?:number};
export const pageSize = 25;

async function get(path:string, signal:AbortSignal) {
  return fetch(path, {method:'GET', credentials:'same-origin', redirect:'error', cache:'no-store',
    signal:AbortSignal.any([signal,AbortSignal.timeout(15000)])});
}

async function json(response:Response) {
  if (!response.ok) throw Error('Read unavailable');
  return response.json();
}

export async function network(signal:AbortSignal) {
  const {enabled,ready,paired,discovered} = await json(await get('/api/network',signal));
  const valid = (pc:Machine)=>typeof pc?.id==='string' && typeof pc.name==='string';
  if (typeof enabled!=='boolean' || !Array.isArray(paired) || !Array.isArray(discovered) ||
      !paired.every(valid) || !discovered.every(valid)) throw Error('Invalid network status');
  const known = new Set(paired.map(pc=>pc.id));
  return {
    state: !enabled ? 'Disabled' : ready===true ? 'Ready' : ready===false ? 'Not ready' : 'Enabled · readiness unknown',
    paired:paired.map(({id,name,connected}:Machine)=>({id,name,connected})),
    nearby:discovered.filter(pc=>!known.has(pc.id)).map(({id,name}:Machine)=>({id,name})),
  };
}

const phoneStates = new Map([
  ['ready','Ready'], ['preparing','Preparing'], ['restart_required','Restart required'],
  ['config_invalid','Invalid configuration'], ['material_unavailable','Pairing material unavailable'],
  ['bind_invalid','Invalid network binding'], ['tls_invalid','TLS unavailable'],
]);

export async function phoneStatus(signal:AbortSignal) {
  const response = await get('/api/mobile/status',signal);
  if (response.status===404) return 'Pairing unavailable on this host';
  if (response.status===403) return 'Open the local desktop dashboard to check pairing';
  return phoneStates.get((await json(response)).state) ?? 'Pairing unavailable';
}

export async function devices(signal:AbortSignal) {
  // Never put the owner token, pending claims or session catalog into component state.
  const {devices} = await json(await get('/api/mobile/phones',signal));
  if (!Array.isArray(devices) || !devices.every((d:Device)=>typeof d?.name==='string' && typeof d.revoked==='boolean'))
    throw Error('Invalid phone roster');
  return devices.map(({name,revoked}:Device)=>({name,revoked}));
}

export async function catalog(signal:AbortSignal) {
  const {dbs} = await json(await get('/api/db/tables',signal));
  if (!Array.isArray(dbs) || !dbs.every((db:Database)=>typeof db?.db==='string' && Array.isArray(db.tables) &&
      db.tables.every(t=>typeof t?.name==='string' && (t.kind==='table' || t.kind==='view'))))
    throw Error('Invalid catalog');
  return (dbs as Database[]).flatMap(({db,tables})=>tables.map(({name,kind,rows})=>({db,table:name,kind,rows})));
}

export async function rows(signal:AbortSignal, query:Query):Promise<Page> {
  const {db,table,filter,raw,offset} = query;
  const params = new URLSearchParams({db,table,raw:String(raw),offset:String(offset),limit:String(pageSize)});
  if (filter.trim()) params.set('filter',filter.trim());
  const page:Page = await json(await get('/api/db/rows?'+params,signal));
  if (!Array.isArray(page.columns) || !page.columns.every(c=>typeof c==='string') ||
      !Array.isArray(page.rows) || !page.rows.every(row=>Array.isArray(row) && row.length===page.columns.length) ||
      (page.note!==undefined && typeof page.note!=='string') ||
      (page.total!==undefined && !Number.isSafeInteger(page.total))) throw Error('Invalid rows');
  return page;
}
