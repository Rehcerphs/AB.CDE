import {it,expect} from 'vitest';
import {chromium} from 'playwright';
import {resolve} from 'node:path';
import {makeEnv} from './helpers.js';
import {startUi} from '../src/cli/ui.js';

import {nullLogger} from '../src/core/logger.js';

it.runIf(process.env.AB_INBOX_BROWSER==='1')('recovers from a failed stream and a hidden page without dropping local edits',async()=>{
 const browser=await chromium.launch({executablePath:process.env.AB_BROWSER_BIN,headless:true});
 const env=makeEnv();
 let ui:Awaited<ReturnType<typeof startUi>>|undefined;
 try{
  ui=await startUi({home:env.home,pipe:env.pipe,port:0,log:nullLogger,dashboardAssets:resolve('node_modules/.cache/dashboard-web'),models:async()=>[],usage:async()=>[]});
  const page=await browser.newPage();
  page.setDefaultTimeout(5000);
  await page.clock.install();
  let streams=0;
  let phase='initial';
  let status='running';
  let reads=0;
  await page.route('**/api/events',route=>{
   streams++;
   return route.abort();
  });
  await page.route('**/api/state',route=>{
   reads++;
   return route.fulfill({json:{rosterConfirmed:true,brokerState:'running',
    peers:[{name:'A',agent:'codex',id:'peer-a',sessionId:'fixture-A',startedAt:1}],
    runs:[{name:'task',agent:'codex',startedAt:1,status}],runsTotal:1,runsNext:null,
    messages:[{id:phase,from_agent:'codex',from_name:'A',to_target:'B',recipients:'B',body:phase,created_at:12345}]}});
  });
  await page.goto(ui.url);
  const nav=page.getByRole('navigation',{name:'Main navigation'});
  await nav.locator('a[href="#/messages"]').click();
  await page.getByText('initial',{exact:true}).waitFor();
  const recipient=page.getByLabel('Message recipient');
  await recipient.selectOption('A');
  const input=page.getByLabel('Message text');
  await input.fill('unsent local edit');
  phase='fallback message';
  await page.clock.fastForward(16000);
  await page.getByText(phase,{exact:true}).waitFor();
  expect(streams).toBeGreaterThan(1);
  const hide=(hidden:boolean)=>page.evaluate(value=>{
   Object.defineProperty(document,'hidden',{configurable:true,value});
   document.dispatchEvent(new Event('visibilitychange'));
  },hidden);
  await hide(true);
  const before=reads;
  phase='after return';
  await page.clock.fastForward(60000);
  expect(reads).toBe(before);
  await hide(false);
  await page.getByText(phase,{exact:true}).waitFor();
  expect(await input.inputValue()).toBe('unsent local edit');
  expect(await recipient.inputValue()).toBe('A');
  await nav.locator('a[href="#/jobs"]').click();
  const task=page.getByRole('button',{name:'Details for task'});
  await task.filter({hasText:/running/i}).waitFor();
  status='done';
  await page.clock.fastForward(16000);
  await task.filter({hasText:/done/i}).waitFor();
  await nav.locator('a[href="#/messages"]').click();
  expect(await input.inputValue()).toBe('unsent local edit');
 }finally{await browser.close();await ui?.close();await env.cleanup();}
},30000);
