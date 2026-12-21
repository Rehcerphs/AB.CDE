import type { Peer } from './directory.js';

export type Child = {id:string; title:string};
export type Destination = {via:'session'} | {via:'child'|'parent'; child:Child};
export type Delivery = {
  state:'delivered'|'queued'|'not-supported'|'unconfirmed';
  transport:'native-prompt'|'bridge'|'parent';
  text:string;
  receipt?:string;
};

const childId = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;
const receiptId = /^[0-9a-f-]{36}$/;
export const maxOwnerLength = 199400;

export function unavailable(peer:Peer & {unavailable?:boolean}) {
  if (peer.host || peer.name.includes('/')) return 'Paired PC · Conversations are view only. Send from the owning PC.';
  if (peer.jobAgent) return 'Delegated job · Use its job controls to contact the owning session.';
  if (peer.unavailable) return 'This session is marked unavailable.';
  if (!['codex','claude','opencode','antigravity','muse'].includes(peer.agent)) return 'This harness does not support owner chat.';
  if (!/^[\w.-]+$/.test(peer.name) || peer.name==='.' || peer.name==='..' || !peer.id?.trim() ||
      !peer.sessionId?.trim() || !Number.isSafeInteger(peer.startedAt) || Number(peer.startedAt)<=0)
    return 'A complete local registration with a native session ID is required.';
}

export function registration({id,agent,sessionId,startedAt}:Peer) {
  return {id,agent,sessionId,startedAt};
}

export function ownerPayload(peer:Peer,target:Destination,text:string) {
  const body = text.trim();
  if (unavailable(peer) || !body || body.length>maxOwnerLength ||
      (target.via!=='session' && !childId.test(target.child.id)) ||
      (target.via==='child' && peer.agent!=='codex')) throw Error('Invalid owner destination');
  return {body,registration:registration(peer),
    ...(target.via==='session'?{}:{child:target.child.id}),
    ...(target.via==='parent'?{target:'parent'}:{})};
}

function get(path:string, signal:AbortSignal) {
  return fetch(path,{credentials:'same-origin',cache:'no-store',redirect:'error',
    signal:AbortSignal.any([signal,AbortSignal.timeout(12000)])});
}

async function assertCurrent(peer:Peer,signal:AbortSignal) {
  if (unavailable(peer)) throw Error('Unavailable');
  const response = await get('/api/state',signal);
  if (!response.ok) throw Error('Roster unavailable');
  const snapshot = await response.json();
  const matches = Array.isArray(snapshot.peers)
    ? snapshot.peers.filter((p:Peer)=>!p.host && p.name===peer.name) : [];
  if ((snapshot.rosterConfirmed ?? snapshot.brokerState==='running')!==true || matches.length!==1 ||
      unavailable(matches[0]) || JSON.stringify(registration(matches[0]))!==JSON.stringify(registration(peer)))
    throw Error('Registration changed');
}

const endpoint = (peer:Peer)=>'/api/sessions/'+encodeURIComponent(peer.name);

export async function listChildren(peer:Peer,signal:AbortSignal):Promise<Child[]> {
  await assertCurrent(peer,signal);
  const response = await get(endpoint(peer)+'/subagents',signal);
  if (!response.ok) throw Error('Children unavailable');
  const {subagents,importing} = await response.json();
  if (importing || !Array.isArray(subagents) ||
      !subagents.every((s:Child)=>typeof s?.id==='string' && childId.test(s.id) && typeof s.title==='string') ||
      new Set(subagents.map(s=>s.id)).size!==subagents.length) throw Error('Ambiguous child list');
  return subagents.map(({id,title}:Child)=>({id,title}));
}

export async function sendOwner(peer:Peer,target:Destination,text:string,signal:AbortSignal):Promise<Delivery> {
  const payload = ownerPayload(peer,target,text);
  await assertCurrent(peer,signal);
  signal.throwIfAborted();
  const unknown:Delivery = {state:'unconfirmed',transport:target.via==='parent'?'parent':'bridge',
    text:'Delivery unknown. Check the target chat before retrying to avoid a duplicate.'};
  try {
    const response = await fetch(endpoint(peer)+'/message',{
      method:'POST',credentials:'same-origin',redirect:'error',cache:'no-store',
      headers:{'content-type':'application/json','x-agent-bridge':'1'},
      body:JSON.stringify(payload),signal:AbortSignal.any([signal,AbortSignal.timeout(30000)]),
    });
    const data = await response.json();
    if ([400,403,404,409].includes(response.status)) return {
      ...unknown,state:'not-supported',text:data.state==='not-supported' && typeof data.text==='string'
        ?data.text:'Owner message rejected. Check the session, selected child and dashboard version.',
    };
    if (!response.ok || !['queued','delivered'].includes(data.state) ||
        !['native-prompt','bridge','parent'].includes(data.transport) || typeof data.text!=='string') return unknown;
    return {state:data.state,transport:data.transport,text:data.text,
      receipt:typeof data.receipt==='string' && receiptId.test(data.receipt)?data.receipt:undefined};
  } catch { return unknown; }
}

export async function checkReceipt(delivery:Delivery,signal:AbortSignal):Promise<Delivery> {
  if (!delivery.receipt || !receiptId.test(delivery.receipt)) throw Error('Missing receipt');
  const response = await get('/api/chat-delivery/'+delivery.receipt,signal);
  if (!response.ok) throw Error('Receipt unavailable');
  const {state,text} = await response.json();
  if (!['delivered','queued'].includes(state) || typeof text!=='string') throw Error('Invalid receipt');
  return {...delivery,state,text};
}
