import {it,expect} from 'vitest';
import {chromium} from 'playwright';
import {resolve} from 'node:path';
import {makeEnv} from './helpers.js';
import {startUi} from '../src/cli/ui.js';

import {nullLogger} from '../src/core/logger.js';


it.runIf(process.env.AB_INBOX_BROWSER==='1')('keeps global Context separate from explicit project members and verifies snapshot identity',async()=>{
 const env=makeEnv();
 const browser=await chromium.launch({executablePath:process.env.AB_BROWSER_BIN});
 let ui:Awaited<ReturnType<typeof startUi>>|undefined;
 try{
  const a=env.node('member-a','codex'),b=env.node('member-b','antigravity'),other=env.node('outside','codex');
  for(const peer of [a,b,other]){await peer.setSessionId('native-'+peer.name);await peer.start();}
  ui=await startUi({home:env.home,pipe:env.pipe,port:0,log:nullLogger,dashboardAssets:resolve('node_modules/.cache/dashboard-web'),models:async()=>[],usage:async()=>[]});
  const page=await browser.newPage();
  page.setDefaultTimeout(6000);
  await page.goto(ui.url);
  await page.evaluate(()=>{
   const linked=[JSON.stringify(['','codex','native-member-a']),JSON.stringify(['','antigravity','native-member-b'])];
   localStorage.setItem('abcde.workspace.groups',JSON.stringify([{id:'example',name:'Example',projects:[],linked}]));
  });
  const button=(name:string)=>page.getByRole('button',{name,exact:true});
  const grants=()=>page.evaluate(async()=>{
   const data=await (await fetch('/api/extensions/context')).json();
   return data.sessions.filter((s:{granted:boolean})=>s.granted).map((s:{name:string})=>s.name).sort();
  });
  await page.locator('a[href="#/context"]').first().click();
  await page.getByText('Context is off across the dashboard').waitFor();
  const enable=button('Enable Context for Example');
  expect(await enable.isDisabled()).toBe(true);
  await button('Enable dashboard-wide Context').click();
  await page.getByText('Context is off across the dashboard').waitFor({state:'detached'});
  expect(await grants()).toEqual([]);
  await enable.click();
  await button('Disable Context for Example').waitFor();
  expect(await grants()).toEqual(['member-a','member-b']);
  await page.route('**/api/extensions/context/'+a.id,async route=>{
   const response=await route.fetch();
   const data=await response.json();
   data.session.nativeSessionId='wrong-chat';
   await route.fulfill({response,json:data});
  });
  await page.locator('a[href="#/context/sharing"]').first().click();
  await page.getByText('member-a',{exact:true}).first().click();
  await page.getByText('Session changed.',{exact:false}).waitFor();
  expect(await button('Copy redacted handoff').count()).toBe(0);
  await button('Revoke access for this session').click();
  await button('Enable access for this session').waitFor();
  expect(await grants()).toEqual(['member-b']);
 }finally{await browser.close();await ui?.close();await env.cleanup();}
},30000);
