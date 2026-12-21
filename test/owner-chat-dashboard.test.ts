import { realpathSync } from 'node:fs';
import { build } from 'esbuild';
import { chromium } from 'playwright';
import { expect, it, vi } from 'vitest';
import { ownerPayload, sendOwner, unavailable } from '../apps/dashboard/src/owner-chat-data.js';

const peer = {id:'peer-a',agent:'codex',name:'local',sessionId:'native-a',startedAt:128};
const child = {id:'child-a',title:'Research'};
const session = {via:'session'} as const;

it('rejects remote, incomplete, unsupported and broadcast destinations',()=>{
  for (const patch of [{host:'remote'},{sessionId:null},{startedAt:undefined},{name:'*'},{name:'../local'},
    {name:'..'},{agent:'dsh'},{jobAgent:true},{unavailable:true}]) {
    expect(unavailable({...peer,...patch})).toBeTruthy();
    expect(()=>ownerPayload({...peer,...patch},session,'test')).toThrow();
  }
  const local = {...peer,agent:'claude'};
  expect(()=>ownerPayload(local,{via:'child',child},'test')).toThrow();
  expect(ownerPayload(local,{via:'parent',child},'test')).toMatchObject({target:'parent',child:'child-a'});
});

it('fails closed on ambiguous, stale or replaced registrations before posting',async()=>{
  const signal = new AbortController().signal;
  const request = vi.fn();
  vi.stubGlobal('fetch',request);
  try {
    for (const snapshot of [
      {peers:[peer],rosterConfirmed:false,brokerState:'running'}, {peers:[peer],brokerState:'slow'},
      {peers:[peer,peer],rosterConfirmed:true}, {peers:[],rosterConfirmed:true},
      ...[{startedAt:129},{id:'peer-b'},{sessionId:'other'},{agent:'claude'},{unavailable:true}]
        .map(patch=>({peers:[{...peer,...patch}],rosterConfirmed:true})),
    ]) {
      request.mockResolvedValueOnce(Response.json(snapshot));
      await expect(sendOwner(peer,session,'test',signal)).rejects.toThrow();
    }
    expect(request.mock.calls.every(([path])=>path==='/api/state')).toBe(true);
  } finally { vi.unstubAllGlobals(); }
});

it.runIf(process.env.AB_OWNER_CHAT_BROWSER==='1')('isolates owner drafts, explicit child and parent targets, and queued delivery receipts',async()=>{
  const bundle = await build({
    stdin:{ contents:`
      import { createRoot } from 'react-dom/client';
      import { TabState } from './apps/dashboard/src/tab-state';
      import { OwnerChat } from './apps/dashboard/src/OwnerChat';
      const root = createRoot(document.getElementById('app'));
      const local = ${JSON.stringify(peer)};
      window.renderPeer = patch=>root.render(<TabState><OwnerChat peer={{...local,...patch}}/></TabState>);
      window.renderPeer({});
    `,loader:'tsx',resolveDir:process.cwd()},
    nodePaths:[realpathSync('node_modules')],jsx:'automatic',bundle:true,write:false,
    define:{'process.env.NODE_ENV':'"production"'}
  });
  const browser = await chromium.launch({executablePath:process.env.AB_BROWSER_BIN,headless:true});
  try {
    const page = await browser.newPage();
    page.setDefaultTimeout(3000);
    const errors:string[] = [];
    const writes:unknown[] = [];
    const receipt = '00000000-0000-4000-8000-000000000000';
    let checkFails = true;
    let children = [child];
    let disconnected = false;
    page.on('pageerror',error=>errors.push(error.message));
    await page.route('**/*',route=>{
      const request = route.request();
      const path = new URL(request.url()).pathname;
      if (request.method()==='POST') {
        const headers = request.headers();
        if (headers['x-agent-bridge']!=='1' || headers['content-type']!=='application/json') errors.push('Missing headers');
        if (path!=='/api/sessions/local/message') errors.push(path);
        writes.push(request.postDataJSON());
        if (writes.length===1) return route.fulfill({json:{state:'queued',transport:'bridge',text:'Queued for hook',receipt}});
        if (writes.length===2) return route.fulfill({json:{state:'queued',transport:'native-prompt',text:'Queued until idle'}});
        return route.fulfill({status:502,json:{state:'unconfirmed'}});
      }
      switch(path) {
        case '/': return route.fulfill({contentType:'text/html',body:'<div id="app"></div>'});
        case '/api/state': return route.fulfill({json:{peers:disconnected?[]:[peer],rosterConfirmed:true}});
        case '/api/sessions/local/subagents': return route.fulfill({json:{subagents:children}});
        case '/api/chat-delivery/'+receipt: return checkFails ? route.fulfill({status:404}) :
          route.fulfill({json:{state:'delivered',text:'Consumed by hook'}});
        default: errors.push(path);return route.abort();
      }
    });
    await page.goto('http://owner.invalid/');
    await page.addScriptTag({content:bundle.outputFiles[0]!.text});
    const button = (name:string)=>page.getByRole('button',{name,exact:true});
    const draft = page.getByLabel('Owner message');
    const target = page.getByLabel('Owner destination');
    await draft.fill('session test');
    await button('Find native children').click();
    await button('Refresh children').waitFor();
    expect(writes).toEqual([]);
    await button('Send as owner').click();
    await page.getByText('Queued for hook',{exact:false}).waitFor();
    expect(await draft.inputValue()).toBe('');
    await page.evaluate(()=> (window as any).renderPeer({id:'new-registration'}));
    await page.getByText('Queued for hook',{exact:false}).waitFor({state:'detached'});
    await page.evaluate(()=> (window as any).renderPeer({}));
    await page.getByText('Queued for hook',{exact:false}).waitFor();
    expect(writes).toHaveLength(1);
    await button('Check delivery').click();
    await page.getByText('Last known status retained.',{exact:false}).waitFor();
    await page.getByText('Queued for hook',{exact:false}).waitFor();
    checkFails = false;
    await button('Check delivery').click();
    await page.getByText('Consumed by hook',{exact:false}).waitFor();
    // A remount retains text and receipts, but requires a fresh child list.
    expect(await target.locator('option').count()).toBe(1);
    await button('Find native children').click();
    await target.selectOption(JSON.stringify(['parent',child.id]));
    await draft.fill('parent test');
    await target.selectOption(JSON.stringify(['child',child.id]));
    expect(await draft.inputValue()).toBe('');
    await draft.fill('child test');
    await button('Send to native child').click();
    await page.getByText('Queued until idle',{exact:false}).waitFor();
    await target.selectOption(JSON.stringify(['parent',child.id]));
    expect(await draft.inputValue()).toBe('parent test');
    await button('Send note to parent').click();
    await page.getByText('Delivery unknown.',{exact:false}).waitFor();
    expect(await draft.inputValue()).toBe('parent test');
    const registration = {id:peer.id,agent:peer.agent,sessionId:peer.sessionId,startedAt:peer.startedAt};
    expect(writes).toEqual([{registration,body:'session test'},{registration,body:'child test',child:child.id},
      {registration,body:'parent test',child:child.id,target:'parent'}]);
    children = [];
    await button('Refresh children').click();
    await page.getByText('No native children reported.').waitFor();
    expect(await draft.isDisabled()).toBe(true);
    await target.selectOption(JSON.stringify(['session',null]));
    await draft.fill('do not route');
    disconnected = true;
    await button('Send as owner').click();
    await page.getByText('Nothing sent.',{exact:false}).waitFor();
    await page.evaluate(()=> (window as any).renderPeer({id:'peer-b'}));
    await page.waitForFunction(()=>document.querySelector('textarea')?.value==='');
    for (const width of [320,390,1024,1440]) {
      await page.setViewportSize({width,height:800});
      expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    }
    await page.evaluate(()=> (window as any).renderPeer({host:'remote',name:'remote/local'}));
    await page.getByText('view only',{exact:false}).waitFor();
    expect(await draft.count()).toBe(0);
    await page.evaluate(()=> (window as any).renderPeer({}));
    await draft.waitFor();
    expect(await draft.inputValue()).toBe('do not route');
    expect(writes).toHaveLength(3);
    expect(errors).toEqual([]);
  } finally { await browser.close(); }
},30000);
