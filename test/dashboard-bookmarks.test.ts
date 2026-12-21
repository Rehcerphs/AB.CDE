import {it,expect} from 'vitest';
import {chromium} from 'playwright';
import {resolve} from 'node:path';
import {makeEnv} from './helpers.js';
import {startUi} from '../src/cli/ui.js';

import {nullLogger} from '../src/core/logger.js';

it.runIf(process.env.AB_INBOX_BROWSER==='1')('opens exact bookmarks, retains encoded targets and never substitutes a missing job',async()=>{
 const browser=await chromium.launch({executablePath:process.env.AB_BROWSER_BIN,headless:true});
 const env=makeEnv();
 let ui:Awaited<ReturnType<typeof startUi>>|undefined;
 try{
  ui=await startUi({home:env.home,pipe:env.pipe,port:0,log:nullLogger,dashboardAssets:resolve('node_modules/.cache/dashboard-web'),models:async()=>[],usage:async()=>[]});
  const page=await browser.newPage();
  page.setDefaultTimeout(4500);
  await page.goto(ui.url);
  await page.route('**/api/state',async route=>{
   const response=await route.fetch();
   const data=await response.json();
   data.runs=[{name:'first',owner:'PC/Alice',job:'PC/first',startedAt:1,status:'done',agent:'codex'}];
   await route.fulfill({response,json:data});
  });
  const cases=[
   ['s/PC%2FAlice/PC%2Fmissing','#chat','Unavailable job'],
   ['s/Alice','#sHead','Alice'],
   ['approvals','#approvals',''],
   ['network','#network',''],
   ['db','#db',''],
   ['phones','#phones','Phone access is unavailable'],
   ['search','main, [role="main"]','Search history'],
   ['decisions','main, [role="main"]','Decisions'],
  ] as const;
  for(const [hash,selector,expected] of cases){
   await page.goto(new URL('/#/home',ui.url).href);
   await page.getByText('Active work',{exact:false}).first().waitFor();
   await page.evaluate(h=>{location.hash='#/'+h;},hash);
   for(let i=0;i<2;i++){
    const target=page.locator(selector).first();
    await target.filter({hasText:expected}).waitFor();
    expect(new URL(page.url()).hash).toBe('#/'+hash);
    if(!i)await page.reload();
   }
   await page.goBack();
   await page.getByText('Active work',{exact:false}).first().waitFor();
  }
 }finally{await browser.close();await ui?.close();await env.cleanup();}
},60000);
