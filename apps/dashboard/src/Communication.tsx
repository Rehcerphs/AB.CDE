import { HarnessIcon } from './HarnessIcon';
import { useEffect, useRef, useState } from 'react';
import { View, Text, Pressable, ScrollView, TextInput } from 'react-native';
import { ChatBubble } from './ChatBubble';
import { isDashboardMessage, messageKind, messageTimestamp, visibleMessages, type Message } from './communication-model';

type Peer={id:string;name:string;agent:string;jobAgent?:boolean;host?:string};
type ComposerProps={
 recipient:string;draft:string;onRecipient:(recipient:string)=>void;
 onDraft:(recipient:string,draft:string,expected?:string)=>void;
};
export function Communication({recipient,draft,onRecipient,onDraft}:ComposerProps) {
 const [messages,setMessages]=useState<Message[]>([]),[peers,setPeers]=useState<Peer[]>([]),[filter,setFilter]=useState<'all'|'inbox'|'chat'|'system'>('all');
 const [session,setSession]=useState(''),[busy,setBusy]=useState(false),[notice,setNotice]=useState(''),[copied,setCopied]=useState('');
 const mounted=useRef(true),scroll=useRef<ScrollView>(null);
 async function load(){
  setBusy(true);
  try {const r=await fetch('/api/state',{credentials:'same-origin',signal:AbortSignal.timeout(10000)});if(!r.ok)throw Error();const data=await r.json();if(!mounted.current)return;
   setMessages(Array.isArray(data.messages)?data.messages:[]);setPeers(Array.isArray(data.peers)?data.peers.filter((p:Peer)=>!p.jobAgent&&!p.host&&p.agent!=='other'):[]);
  }catch{if(mounted.current)setNotice('Messages could not be refreshed. The last snapshot is retained.');}finally{if(mounted.current)setBusy(false);}
 }
 useEffect(()=>{mounted.current=true;void load();return()=>{mounted.current=false;};},[]);
 const shown=visibleMessages(messages,filter,session);
 async function send(){
  if(!peers.some(peer=>peer.name===recipient)||!draft.trim()||busy)return;setBusy(true);setNotice('');
  try {const r=await fetch('/api/send',{method:'POST',credentials:'same-origin',headers:{'content-type':'application/json','x-agent-bridge':'1'},body:JSON.stringify({to:recipient,body:draft.trim()}),signal:AbortSignal.timeout(10000)});
   if(r.status===403){setNotice('The dashboard refused the send. Reopen the dashboard and try again. Your draft is retained.');return;}
   if(r.status===400){setNotice('Bridge rejected this message. Check the recipient and message before retrying. Your draft is retained.');return;}
   if(!r.ok)throw Error();
   const receipt=await r.json();
   if(typeof receipt.id!=='string')throw Error();
   onDraft(recipient,'',draft);setNotice(receipt.queuedFor?.length?'Stored. Recipient is offline; delivery is queued.':'Stored by Bridge. Delivery is not a read receipt.');await load();
  }catch{setNotice('Send outcome is unknown. Your draft is retained. Refresh and check before sending again.');}finally{setBusy(false);}
 }
 return <View className="overflow-hidden rounded-xl border border-neutral-800 bg-[#171717]">
  <View className="flex-row flex-wrap items-center justify-between gap-3 border-b border-neutral-800 p-4">
   <View className="flex-row flex-wrap gap-1 rounded-lg bg-neutral-900 p-1">{(['all','inbox','chat','system'] as const).map(key=><Pressable key={key} accessibilityRole="button" accessibilityLabel={'Show '+key+' messages'} accessibilityState={{selected:filter===key}} onPress={()=>setFilter(key)} className={`rounded-md px-4 py-2 ${filter===key?'bg-neutral-700':'hover:bg-neutral-800'}`}><Text className={filter===key?'text-sm font-semibold text-white':'text-sm text-neutral-400'}>{key==='all'?'All':key==='inbox'?'Inbox':key==='chat'?'Chat':'System'}</Text></Pressable>)}</View>
   <View className="flex-row flex-wrap items-center gap-3"><select aria-label="Filter conversation by session" value={session} onChange={e=>setSession(e.target.value)} style={{maxWidth:220,padding:9,borderRadius:7,border:'1px solid #555',background:'#222',color:'#eee'}}><option value="">{filter==='inbox'?'Choose a session':'All conversations'}</option>{session&&!peers.some(p=>p.name===session)&&<option value={session}>{session} (offline)</option>}{peers.map(p=><option key={p.id} value={p.name}>{p.name}</option>)}</select><Pressable accessibilityRole="button" disabled={busy} onPress={()=>void load()} className="rounded-lg border border-neutral-600 px-4 py-2"><Text className="text-sm text-neutral-200">{busy?'Working…':'Refresh'}</Text></Pressable></View>
  </View>
  {filter==='inbox'&&<Text accessibilityLiveRegion="polite" className="px-4 pt-3 text-sm text-neutral-300">{session
   ? 'Recent messages addressed to '+session+' · '+shown.length+' shown · Viewing leaves read status unchanged.'
   : 'Choose a session above to see its incoming messages.'}</Text>}
  <ScrollView ref={scroll} className="max-h-[580px] min-h-[250px]" contentContainerClassName="p-5 md:p-7" onContentSizeChange={()=>scroll.current?.scrollToEnd({animated:false})}>
   {!shown.length&&(filter!=='inbox'||!!session)&&<View className="items-center py-16"><Text className="text-base font-semibold text-neutral-300">No {filter==='all'?'':filter+' '}messages in this view</Text><Text className="mt-3 max-w-sm text-center text-sm leading-6 text-neutral-400">{session?'Try All or select another connected session.':'Send a first message from the session you want involved. Refresh when you return.'}</Text></View>}
   {shown.map(message=>{const system=messageKind(message)==='system',own=isDashboardMessage(message),light=own&&!system;
    return <ChatBubble key={message.id} own={own} system={system}>
     <View className="mb-3 flex-row flex-wrap items-center gap-2">{!own&&<HarnessIcon agent={message.from_agent} size={18}/>}<Text className={`text-xs font-semibold ${light?'text-neutral-700':'text-neutral-400'}`}>{system?'SYSTEM · ':''}{message.from_name} → {message.recipients||message.to_target}</Text><Text className={`text-xs ${light?'text-neutral-600':'text-neutral-400'}`}>{messageTimestamp(message.created_at)}</Text></View>
     <Text selectable className={`text-sm leading-6 ${light?'text-neutral-950':'text-neutral-100'}`}>{message.body}</Text>
     <View className="mt-3 flex-row justify-end"><Pressable accessibilityRole="button" accessibilityLabel={'Copy message from '+message.from_name} onPress={()=>{void navigator.clipboard.writeText(message.body).then(()=>setCopied(message.id),()=>setNotice('Clipboard unavailable. Select the message text and copy it manually.'));}}><Text className={`text-xs ${light?'text-neutral-600':'text-neutral-400'}`}>{copied===message.id?'Copied':'Copy text'}</Text></Pressable></View>
    </ChatBubble>;
   })}
  </ScrollView>
  <View className="border-t border-neutral-800 bg-[#1b1b1b] p-4">
   <View className="mb-3 flex-row flex-wrap items-center gap-3"><Text className="text-xs text-neutral-400">To</Text><select aria-label="Message recipient" value={recipient} onChange={e=>onRecipient(e.target.value)} style={{maxWidth:'100%',minWidth:180,padding:9,borderRadius:7,border:'1px solid #555',background:'#252525',color:'#eee'}}><option value="">Choose a connected session</option>{recipient&&!peers.some(peer=>peer.name===recipient)&&<option value={recipient}>{recipient} · unavailable</option>}{peers.map(p=><option key={p.id} value={p.name}>{p.name} · {p.agent}</option>)}</select><Text className="text-xs text-sky-300/60">Direct message · no automatic broadcast</Text></View>
   <View className="flex-row items-end gap-3"><TextInput multiline accessibilityLabel="Message text" placeholder="Write a message…" placeholderTextColor="#a3a3a3" value={draft} onChangeText={value=>onDraft(recipient,value)} className="min-h-16 min-w-0 flex-1 rounded-lg border border-neutral-600 bg-neutral-900 p-3 text-sm text-white"/><Pressable accessibilityRole="button" accessibilityLabel="Send message" disabled={busy||!peers.some(peer=>peer.name===recipient)||!draft.trim()} onPress={()=>void send()} className={`rounded-lg bg-neutral-100 px-5 py-3 ${busy||!recipient||!draft.trim()?'opacity-40':''}`}><Text className="text-sm font-semibold text-neutral-950">Send</Text></Pressable></View>
   {!!notice&&<Text accessibilityLiveRegion="polite" className={`mt-3 text-xs leading-5 ${notice.startsWith('Stored')?'text-emerald-400':'text-red-300'}`}>{notice}</Text>}
   <Text className="mt-3 text-xs leading-5 text-sky-300/60">Filters change this view only. They do not mark mail read, mute alerts or change routing.</Text>
  </View>
 </View>;
}
