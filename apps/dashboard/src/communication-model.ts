export function wakeDetail(reason?: string | null) {
  switch (reason) {
    case 'app_body': return 'App · message body attached';
    case 'app_notice': return 'App · inbox notice only';
    case 'agentapi_body': return 'agentapi · message body attached';
    case 'agentapi_notice': return 'agentapi · inbox notice only';
    default: return reason;
  }
}
export type Evidence = {at:number;stage:string;recipient:string;reason:string|null;session:string|null;peer:string|null;agent:string|null};
export type Message = {id:string;reply_to?:string|null;from_id?:string;reads?:{recipient:string;at:number}[];events?:Evidence[];from_name:string;from_agent:string;to_target:string;recipients:string;body:string;created_at:number;conversation_id?:string};
export type MessageKind='chat'|'system';
export function messageTimestamp(value:number, now=new Date()) {
 const date=new Date(value);
 const sameYear=date.getFullYear()===now.getFullYear();
 const isToday=sameYear&&date.getMonth()===now.getMonth()&&date.getDate()===now.getDate();
 const time=date.toLocaleTimeString([], {hour:'2-digit',minute:'2-digit'});
 if(isToday)return time;
 return date.toLocaleDateString([], {month:'short',day:'numeric',year:sameYear?undefined:'numeric'})+' · '+time;
}
export const isDashboardMessage=(message:Message)=>message.from_name==='you'||/^dashboard(?:-|$)/.test(message.from_name);
export function messageKind(message:Message):MessageKind {
 // Presentation only. Text inside messages never becomes policy or an approval.
 return message.from_agent==='other'&&!isDashboardMessage(message)||message.from_name==='agent-bridge'||/^(?:codex|claude|opencode|antigravity|muse|dsh)-(?:job|ask)-/.test(message.from_name)?'system':'chat';
}
export function visibleMessages(messages:Message[],filter:'all'|'inbox'|MessageKind,session:string,peer?:{id:string;sessionId?:string|null;agent:string}) {
 return messages.filter(m=>{
  const destinations=m.events?.filter(e=>e.recipient===session&&e.peer);
  const matches=!peer||!destinations?.length||destinations.some(e=>e.peer===peer.id||
   (peer.sessionId&&e.session===peer.sessionId&&e.agent===peer.agent));
  const sent=m.from_name===session&&(!peer||!m.from_id||peer.id===m.from_id);
  const addressed=matches&&session && (m.to_target===session || m.recipients.split(',').some(name=>name.trim()===session));
  if(filter==='inbox')return !!addressed;
  return (filter==='all'||messageKind(m)===filter)&&(!session||sent||addressed);
 }).sort((a,b)=>a.created_at-b.created_at||a.id.localeCompare(b.id));
}

export function timeline(message:Message,recent:Message[]){
 const stages:Record<string,string>={
  queued:'Queued for an offline recipient',delivered:'Delivered to inbox',
  wake_requested:'Wake requested',wake_accepted:'Transport accepted · model turn unconfirmed',
  wake_unknown:'Wake outcome unknown · check the chat before retrying',
  wake_failed:'Wake unavailable · check the App transport and session options',
  wake_skipped:'Wake skipped',
 };
 const rows=[{at:message.created_at,label:'Stored',detail:message.recipients||message.to_target}];
 for(const e of message.events??[]){
  rows.push({at:e.at,label:stages[e.stage]??e.stage,detail:[e.recipient,e.agent,e.session,wakeDetail(e.reason)].filter(Boolean).join(' · ')});
 }
 for(const read of message.reads??[])rows.push({at:read.at,label:'Marked read · consumption unconfirmed',detail:read.recipient});
 const recipients=(message.recipients||message.to_target).split(',').map(n=>n.trim());
 for(const reply of recent.filter(m=>m.reply_to===message.id)){
  const peers=(message.events??[]).filter(e=>e.recipient===reply.from_name&&e.peer);
  const exact=reply.from_id&&peers.some(e=>e.peer===reply.from_id&&e.agent===reply.from_agent);
  const mismatch=!recipients.includes(reply.from_name)||(reply.from_id&&peers.length>0);
  rows.push({at:reply.created_at,label:exact?'Replied':mismatch?'Reply from another registration':'Reply · registration unknown',
   detail:[reply.from_name,reply.from_agent,reply.from_id].filter(Boolean).join(' · ')});
 }
 return rows.sort((a,b)=>a.at-b.at);
}
