import { SessionPicker } from './SessionPicker';
import { HarnessIcon } from './HarnessIcon';
import { useEffect, useRef, useState } from 'react';
import { View, Text, Pressable, ScrollView, TextInput } from 'react-native';
import { ChatBubble } from './ChatBubble';
import { isDashboardMessage, messageKind, messageTimestamp, timeline, visibleMessages, type Message } from './communication-model';

import { directPeers, identity, memberships, uniquePeer, type Peer } from './directory';
import { readGroups } from './Workspace';
import type { Dashboard } from './dashboard-state';
type ComposerProps={
 targetId?:string|null;dashboard:Dashboard;session:string;setSession:(session:string)=>void;
 recipient?:Peer;draft:string;onRecipient:(recipient?:Peer)=>void;
 onDraft:(recipient:string,draft:string,expected?:string)=>void;
};
export function Communication({targetId,dashboard,session,setSession,recipient,draft,onRecipient,onDraft}:ComposerProps) {
 const [filter,setFilter]=useState<'all'|'inbox'|'chat'|'system'>('all');
 const [busy,setBusy]=useState(false),[copied,setCopied]=useState('');
 const [notices,setNotices]=useState(()=>new Map<string,string>());
 const [group,setGroup]=useState('');
 const groups=readGroups();
 const peers=directPeers(dashboard.data?.peers??[]);
 const current=recipient&&uniquePeer(peers,recipient.name);
 const key=recipient?identity(recipient):'';
 const available=current&&identity(current)===key&&!dashboard.error;
 const messages=dashboard.data?.messages??[];
 const notice=notices.get(key);
 function setNotice(text:string){setNotices(old=>new Map(old).set(key,text));}
 const scroll=useRef<ScrollView>(null);
 const atEnd=useRef(true);
 useEffect(()=>{atEnd.current=true;scroll.current?.scrollToEnd({animated:false});},[session,filter]);
 useEffect(()=>{if(recipient&&group&&!memberships(groups,recipient).some(g=>g.id===group))setGroup('');},[recipient,group]);
 const options=peers.filter(p=>!group||memberships(groups,p).some(g=>g.id===group));
 const shown=targetId!=null?messages.filter(m=>m.id===targetId):visibleMessages(messages,filter,session,uniquePeer(peers,session));
 async function send(){
  if(!available||!current||!draft.trim()||busy)return;setBusy(true);setNotice('');
  try {const r=await fetch('/api/send/direct',{method:'POST',credentials:'same-origin',headers:{'content-type':'application/json','x-agent-bridge':'1'},body:JSON.stringify({to:current.name,target:{id:current.id,sessionId:current.sessionId,agent:current.agent,startedAt:current.startedAt},body:draft.trim()}),signal:AbortSignal.timeout(10000)});
   if(r.status===409||r.status===404){setNotice('Update the dashboard and broker together for exact delivery. Your draft is retained.');return;}
   if(r.status===403){setNotice('The dashboard refused the send. Reopen the dashboard and try again. Your draft is retained.');return;}
   if(r.status===400){void dashboard.refresh();setNotice('Bridge rejected this message. Refresh and verify the session before retrying. Your draft is retained.');return;}
   if(!r.ok)throw Error();
   const receipt=await r.json();
   if(typeof receipt.id!=='string')throw Error();
   onDraft(key,'',draft);
   const delivery=receipt.queuedFor?.includes(current.name)?'Queued':receipt.deliveredTo?.includes(current.name)?'Routed to live registration':'Delivery unconfirmed';
   setNotice('Stored · '+delivery+' · '+messageTimestamp(Date.now())+' · Check Delivery details · '+receipt.id);
   await dashboard.refresh();
  }catch{setNotice('Send outcome is unknown. Your draft is retained. Refresh and check before sending again.');}finally{setBusy(false);}
 }
 return <View className="overflow-hidden rounded-xl border border-neutral-800 bg-[#171717]">
  {targetId!=null?<p className="object-path">{shown.length?'Selected message':dashboard.loading?'Checking message…':'Message unavailable in recent history.'} · <a href="#/messages">All messages</a></p>:<>
  <SessionPicker peers={dashboard.data?.peers??[]} runs={dashboard.data?.runs??[]} groups={groups}
    session={session} disabled={busy||dashboard.error} choose={peer=>{setSession(peer.name);onRecipient(peer);}}/>
  <View className="flex-row flex-wrap items-center justify-between gap-3 border-b border-neutral-800 p-4">
   <View className="flex-row flex-wrap gap-1 rounded-lg bg-neutral-900 p-1">{(['all','inbox','chat','system'] as const).map(key=><Pressable key={key} accessibilityRole="button" accessibilityLabel={'Show '+key+' messages'} accessibilityState={{selected:filter===key}} onPress={()=>setFilter(key)} className={`rounded-md px-4 py-2 ${filter===key?'bg-neutral-700':'hover:bg-neutral-800'}`}><Text className={filter===key?'text-sm font-semibold text-white':'text-sm text-neutral-400'}>{key==='all'?'All':key==='inbox'?'Inbox':key==='chat'?'Chat':'System'}</Text></Pressable>)}</View>
   <View className="flex-row flex-wrap items-center gap-3"><select aria-label="Filter conversation by session" value={session} onChange={e=>setSession(e.target.value)} style={{maxWidth:220,padding:9,borderRadius:7,border:'1px solid #555',background:'#222',color:'#eee'}}><option value="">{filter==='inbox'?'Choose a session':'All conversations'}</option>{session&&!peers.some(p=>p.name===session)&&<option value={session}>{session} (offline)</option>}{peers.map(p=><option key={p.id} value={p.name}>{p.name}</option>)}</select><Pressable accessibilityRole="button" disabled={busy} onPress={()=>void dashboard.refresh()} className="rounded-lg border border-neutral-600 px-4 py-2"><Text className="text-sm text-neutral-200">{busy?'Working…':'Refresh'}</Text></Pressable></View>
  </View>
  {filter==='inbox'&&<Text accessibilityLiveRegion="polite" className="px-4 pt-3 text-sm text-neutral-300">{session
   ? 'Recent messages addressed to '+session+' · '+shown.length+' shown · Viewing leaves read status unchanged.'
   : 'Choose a session above to see its incoming messages.'}</Text>}
  {!!session&&<Text className="px-4 pt-2 text-xs text-neutral-400">Older records without registration evidence match by name and may include a previous chat.</Text>}
  </>}
  <ScrollView ref={scroll} className="max-h-[580px] min-h-[250px]" contentContainerClassName="p-5 md:p-7" onScroll={({nativeEvent:e})=>{atEnd.current=e.contentSize.height-e.layoutMeasurement.height-e.contentOffset.y<45;}} scrollEventThrottle={100} onContentSizeChange={()=>{if(atEnd.current)scroll.current?.scrollToEnd({animated:false});}}>
   {targetId==null&&!shown.length&&(filter!=='inbox'||!!session)&&<View className="items-center py-16"><Text className="text-base font-semibold text-neutral-300">No {filter==='all'?'':filter+' '}messages in this view</Text><Text className="mt-3 max-w-sm text-center text-sm leading-6 text-neutral-400">{session?'Try All or select another connected session.':'Send a first message from the session you want involved. Refresh when you return.'}</Text></View>}
   {shown.map(message=>{const system=messageKind(message)==='system',own=isDashboardMessage(message),light=own&&!system;
    return <ChatBubble key={message.id} own={own} system={system}>
     <View className="mb-3 flex-row flex-wrap items-center gap-2">{!own&&<HarnessIcon agent={message.from_agent} size={18}/>}<Text className={`text-xs font-semibold ${light?'text-neutral-700':'text-neutral-400'}`}>{system?'SYSTEM · ':''}{message.from_name} → {message.recipients||message.to_target}</Text><Text className={`text-xs ${light?'text-neutral-600':'text-neutral-400'}`}>{messageTimestamp(message.created_at)}</Text></View>
     <Text selectable className={`text-sm leading-6 ${light?'text-neutral-950':'text-neutral-100'}`}>{message.body}</Text>
     <details className="delivery-record" style={{color:light?'#252525':'#e5e5e5'}}>
      <summary>Delivery details</summary>
      <ol>{timeline(message,messages).map((entry,index)=><li key={index}><time>{messageTimestamp(entry.at)}</time> · {entry.label}<br/>{entry.detail}</li>)}</ol>
      <p>Recent evidence only. Missing events are unknown. A reply does not prove that the selected chat read the message.</p>
     </details>
     <View className="mt-3 flex-row justify-end"><Pressable accessibilityRole="button" accessibilityLabel={'Copy message from '+message.from_name} onPress={()=>{void navigator.clipboard.writeText(message.body).then(()=>setCopied(message.id),()=>setNotice('Clipboard unavailable. Select the message text and copy it manually.'));}}><Text className={`text-xs ${light?'text-neutral-600':'text-neutral-400'}`}>{copied===message.id?'Copied':'Copy text'}</Text></Pressable></View>
    </ChatBubble>;
   })}
  </ScrollView>
  <View style={targetId!=null?{display:"none"}:undefined} className="border-t border-neutral-800 bg-[#1b1b1b] p-4">
   <View className="mb-3 flex-row flex-wrap items-center gap-3"><Text className="text-xs text-neutral-400">To</Text>{!!groups.length&&<select aria-label="Recipient project group" value={group} onChange={e=>{setGroup(e.target.value);onRecipient(undefined);}} style={{maxWidth:'100%',padding:8,background:'#222',color:'#eee'}}><option value="">All projects</option>{groups.map(g=><option key={g.id} value={g.id}>{g.name}</option>)}</select>}
    <select aria-label="Message recipient" value={recipient?.name??''} onChange={e=>{const p=uniquePeer(peers,e.target.value);onRecipient(p);if(p)setSession(p.name);}} style={{maxWidth:'100%',minWidth:180,padding:9,borderRadius:7,border:'1px solid #555',background:'#252525',color:'#eee'}}><option value="">Choose a connected session</option>{recipient&&!available&&<option value={recipient.name}>{recipient.name} · unavailable</option>}{options.filter(p=>available||p.name!==recipient?.name).map(p=><option key={p.id} disabled={!uniquePeer(peers,p.name)} value={p.name}>{p.name} · {p.agent}</option>)}{available&&!options.includes(current)&&<option value={current.name}>{current.name} · outside filter</option>}</select>
   <Text className="text-sm text-neutral-200">{recipient?'Sending only to '+recipient.name+' · '+recipient.agent:'Select a recipient'}</Text></View>
   {!!recipient&&session!==recipient.name&&<Text className="mb-2 text-amber-300">Viewing {session||'all conversations'} · Send goes to {recipient.name}</Text>}
   {!!recipient&&!available&&<Text className="mb-2 text-amber-300">Session unavailable or changed. Clear the recipient and select a connected chat.</Text>}
   {dashboard.error&&<Text accessibilityRole="alert" className="text-red-300">Messages may be stale. Refresh before sending.</Text>}
   <View className="flex-row items-end gap-3"><TextInput multiline accessibilityLabel="Message text" placeholder="Write a message…" placeholderTextColor="#a3a3a3" value={draft} onChangeText={value=>onDraft(key,value)} className="min-h-16 min-w-0 flex-1 rounded-lg border border-neutral-600 bg-neutral-900 p-3 text-sm text-white"/><Pressable accessibilityRole="button" accessibilityLabel="Send message" disabled={busy||!available||!draft.trim()} onPress={()=>void send()} className={`rounded-lg bg-neutral-100 px-5 py-3 ${busy||!recipient||!draft.trim()?'opacity-40':''}`}><Text className="text-sm font-semibold text-neutral-950">Send</Text></Pressable></View>
   {!!notice&&<Text accessibilityLiveRegion="polite" className={`mt-3 text-xs leading-5 break-all ${notice.startsWith('Stored')?'text-emerald-400':'text-red-300'}`}>{recipient?.name} · {notice}</Text>}
   <Text className="mt-3 text-xs leading-5 text-sky-300/60">Filters change this view only. They do not mark mail read, mute alerts or change routing.</Text>
  </View>
 </View>;
}
