export type Message = {id:string;from_name:string;from_agent:string;to_target:string;recipients:string;body:string;created_at:number;conversation_id?:string};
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
export function visibleMessages(messages:Message[],filter:'all'|'inbox'|MessageKind,session:string) {
 return messages.filter(m=>{
  const addressed=session && (m.to_target===session || m.recipients.split(',').some(name=>name.trim()===session));
  if(filter==='inbox')return !!addressed;
  return (filter==='all'||messageKind(m)===filter)&&(!session||m.from_name===session||addressed);
 }).sort((a,b)=>a.created_at-b.created_at||a.id.localeCompare(b.id));
}
