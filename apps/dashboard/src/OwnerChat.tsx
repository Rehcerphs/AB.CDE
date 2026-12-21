import { useEffect, useRef, useState } from 'react';
import { useTabState } from './tab-state';
import type { Peer } from './directory';
import { checkReceipt, listChildren, maxOwnerLength, registration, sendOwner, unavailable,
  type Child, type Delivery, type Destination } from './owner-chat-data';

type Entry = {draft:string; delivery?:Delivery};
const destinationKey = (target:Destination)=>JSON.stringify([target.via,target.via==='session'?null:target.child.id]);

export function OwnerChat({peer}:{peer:Peer}) {
  const reason = unavailable(peer);
  const address = peer.host && !peer.name.includes('/') ? peer.host+'/'+peer.name : peer.name;
  return <section className="ab-owner" aria-label="Owner chat">
    <style>{styles}</style>
    <strong>Owner chat · {address}</strong>
    {reason?<p>{reason}</p>:<Composer key={JSON.stringify([peer.name,registration(peer)])} peer={peer}/>}
    {!peer.jobAgent && !['.','..','*',''].includes(peer.name) &&
      <a href={'/classic/#/s/'+encodeURIComponent(address)+'/~chat'}>View conversation by name in Classic ↗</a>}
  </section>;
}

function Composer({peer}:{peer:Peer}) {
  const [children,setChildren] = useState<Child[]>();
  const key = JSON.stringify(['owner',peer.host,peer.name,registration(peer)]);
  const [selected,setSelected] = useTabState(key+'-selected',destinationKey({via:'session'}));
  const [entries,setEntries] = useTabState(key+'-entries',new Map<string,Entry>());
  const [notice,setNotice] = useTabState(key+'-notice','');
  const [busy,setBusy] = useTabState(key+'-busy',false);
  const request = useRef<AbortController|null>(null);
  useEffect(()=>()=>request.current?.abort(),[]);
  const choices:Destination[] = [{via:'session'}];
  for (const child of children??[]) {
    if (peer.agent==='codex') choices.push({via:'child',child});
    choices.push({via:'parent',child});
  }
  const target = choices.find(t=>destinationKey(t)===selected);
  const entry = entries.get(selected) ?? {draft:''};
  const receipt = entry.delivery;
  function store(value:Entry) {
    setEntries(previous=>new Map(previous).set(selected,value));
  }
  async function act(action:'list'|'send'|'check') {
    if (busy || request.current) return;
    const job = request.current = new AbortController();
    setBusy(true);
    setNotice('');
    try {
      if (action==='list') {
        setChildren(await listChildren(peer,job.signal));
      } else if (action==='send' && target && entry.draft.trim()) {
        const delivery = await sendOwner(peer,target,entry.draft,job.signal);
        store({draft:['queued','delivered'].includes(delivery.state)?'':entry.draft,delivery});
      } else if (action==='check' && receipt) {
        store({...entry,delivery:await checkReceipt(receipt,job.signal)});
      }
    } catch {
      if (action==='list') setChildren(undefined);
      setNotice(action==='check'?'Receipt unavailable. Last known status retained.':
        action==='list'?'Cannot verify this session or its native children. Refresh and try again.':
        'Nothing sent. Refresh and reselect a uniquely registered local session.');
    } finally {
      request.current=null;
      setBusy(false);
    }
  }
  return <>
    <small>{peer.agent} · Native session {peer.sessionId}</small>
    <p>Send as the owner. Direct mail uses a separate composer.</p>
    <div className="owner-row">
      <select aria-label="Owner destination" value={selected} disabled={busy}
        onChange={event=>{setSelected(event.target.value);setNotice('');}}>
        {!target && <option value={selected} disabled>Previous child unavailable</option>}
        {choices.map(choice=><option key={destinationKey(choice)} value={destinationKey(choice)}>
          {choice.via==='session'?'Session · '+peer.name:
            (choice.via==='child'?'Native child · ':'Parent note about ')+choice.child.title+' · '+choice.child.id}
        </option>)}
      </select>
      <button type="button" disabled={busy} onClick={()=>void act('list')}>{children?'Refresh children':'Find native children'}</button>
    </div>
    {children?.length===0 && <small>No native children reported.</small>}
    {children?.length && peer.agent!=='codex' ? <small>This harness supports parent notes only for native children.</small> : null}
    {target && <small>{target.via==='parent'?'The parent receives a request to relay or handle this message about '+target.child.id+'.':
      target.via==='child'?'Native queue for '+target.child.id+'. No automatic relay to the parent.':
      peer.agent==='codex'?'Queued as a native prompt until idle. If unsupported, Bridge uses a labeled owner message.':
      'Bridge sends a labeled owner message. Wake settings apply.'}</small>}
    <textarea aria-label="Owner message" rows={3} maxLength={maxOwnerLength} value={entry.draft}
      disabled={busy || !target} onChange={e=>store({...entry,draft:e.target.value})}/>
    <div className="owner-row">
      <button type="button" disabled={busy || !target || !entry.draft.trim()} onClick={()=>void act('send')}>
        {target?.via==='child'?'Send to native child':target?.via==='parent'?'Send note to parent':'Send as owner'}
      </button>
      {receipt?.receipt && receipt.state==='queued' && <button type="button" disabled={busy} onClick={()=>void act('check')}>Check delivery</button>}
    </div>
    <div role="status">
      {receipt && <div>{receipt.state==='queued' || receipt.state==='delivered' ?
        (receipt.transport==='native-prompt'?'Native prompt':receipt.transport==='parent'?'Parent note':'Bridge inbox')+' · ':''}
        {receipt.text}{receipt.receipt && <small>Receipt · {receipt.receipt}</small>}</div>}
      {busy?'Working…':notice}
    </div>
  </>;
}

const styles = `
.ab-owner { min-width:0; background:#181b21; border:1px solid #343a44; padding:14px; border-radius:14px; color:#edf1f7; font:14px/1.5 system-ui,sans-serif; overflow-wrap:anywhere }
.ab-owner small { color:#bdc7d6; display:block; font-size:13px }
.ab-owner .owner-row { display:flex; align-items:center; flex-wrap:wrap; gap:8px; margin:8px 0 }
.ab-owner button,.ab-owner textarea,.ab-owner select { background:#202733; color:#edf1f7; border:1px solid #475770; border-radius:8px; padding:8px; box-sizing:border-box; font:inherit; min-width:0; max-width:100%; min-height:44px }
.ab-owner select { flex:1 1 230px }
.ab-owner textarea { width:100%; resize:vertical; margin-top:8px }
.ab-owner a,.ab-owner button { color:#a9d4ff; cursor:pointer }
.ab-owner a { display:inline-block; padding:12px 0 }
.ab-owner button:disabled { opacity:.55; cursor:default }
.ab-owner [role=status] { color:#ffcf95 }
`;
