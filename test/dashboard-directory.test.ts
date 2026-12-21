import {it,expect} from 'vitest';
import {assign,identity,memberships,uniquePeer} from '../apps/dashboard/src/directory.js';

const a={id:'p1',agent:'codex',sessionId:'chat-a',name:'alice',cwd:'W:/repo'};
const b={...a,id:'p2',sessionId:'chat-b'};
const groups=['one','two','three'].map((id,i)=>({id,name:id,projects:i?[]:[a.cwd]}));
it('distinguishes chats even with reused labels and paths',()=>{
 expect(identity(a)).not.toBe(identity(b));
 expect(identity(a)).toBe(identity({...a,id:'reconnected',name:'new'}));
 expect(identity(a)).not.toBe(identity({...a,host:'other'}));
 expect(identity(a)).not.toBe(identity({...a,agent:'dsh'}));
 expect(uniquePeer([a,b],a.name)).toBeUndefined();
 expect(uniquePeer([a,{...b,host:'remote'}],a.name)).toBe(a);
 expect(uniquePeer([{...a,jobAgent:true}],a.name)).toBeUndefined();
});
it('preserves inherited membership, scopes exclusive changes and survives reload',()=>{
 const linked=assign(groups,a,'two',false);
 expect(assign(linked,a,'two',false)).toBe(linked);
 expect(memberships(linked,a).map(g=>g.id)).toEqual(['one','two']);
 const moved=assign(linked,a,'three',true);
 expect(memberships(moved,b).map(g=>g.id)).toEqual(['one']);
 expect(memberships(JSON.parse(JSON.stringify(moved)),{...a,id:'reconnected'}).map(g=>g.id)).toEqual(['three']);
 expect(memberships(assign(moved,a,'two',false),a).map(g=>g.id)).toEqual(['two','three']);
 expect(groups[0]?.projects).toEqual([a.cwd]);
 expect(()=>assign(groups,{...a,sessionId:null},'two',true)).toThrow();
 expect(()=>assign(groups,a,'missing',true)).toThrow();
});

it('keeps original Classic owner, group and PC on follow-up turns',async()=>{
 const {classicRunLinks,runKey}=await import('../apps/dashboard/src/object-links.js');
 const first={agent:'codex',name:'first',owner:'A',session:'same',startedAt:1,status:'done'};
 const remote={...first,name:'PC/first',owner:'PC/A',host:'PC'};
 const follow={...remote,name:'PC/second',session:'next',continues:'same',owner:'PC/B',startedAt:2};
 const links=classicRunLinks([follow,remote,first]);
 expect(links.get(runKey(follow))).toBe('/classic/#/s/PC%2FA/PC%2Ffirst');
 expect(links.get(runKey(first))).toBe('/classic/#/s/A/first');
 expect(classicRunLinks([first,follow]).has(runKey(follow))).toBe(false);
});
