import {it,expect} from 'vitest';
import {chromium} from 'playwright';
import type axe from 'axe-core';
import {resolve} from 'node:path';
import {makeEnv} from './helpers.js';
import {startUi} from '../src/cli/ui.js';
import {nullLogger} from '../src/core/logger.js';

it.runIf(process.env.AB_THEME_BROWSER==='1')('checks the exported dashboard in both themes with keyboard navigation and axe',async()=>{
 const browser=await chromium.launch({executablePath:process.env.AB_BROWSER_BIN,headless:true});
 const env=makeEnv();
 let ui:Awaited<ReturnType<typeof startUi>>|undefined;
 try{
  const peer=env.node('fixture-session','codex');
  await peer.setSessionId('fixture-native');
  await peer.start();
  ui=await startUi({home:env.home,pipe:env.pipe,port:0,log:nullLogger,dashboardAssets:resolve('node_modules/.cache/dashboard-web'),models:async()=>[],usage:async()=>[]});
  const page=await browser.newPage({reducedMotion:'reduce'});
  page.setDefaultTimeout(6000);
  await page.addInitScript({path:resolve('node_modules/axe-core/axe.min.js')});
  await page.goto(ui.url);
  await page.evaluate(()=>localStorage.setItem('abcde.development.workspace',JSON.stringify([
   {path:'W:/'+('long-project-name-'.repeat(12)),manual:true,items:[]}
  ])));
  await page.getByText('Active work',{exact:false}).first().waitFor();
  const failures=new Set<string>();
  for(const theme of ['dark','light']){
   await page.getByRole('combobox',{name:'Theme'}).selectOption(theme);
   await page.locator('html[data-bridge-theme="'+theme+'"]').waitFor();
   async function scan(){
    // Exercise reflow at 320 effective CSS pixels, including long folder names.
    await page.setViewportSize({width:640,height:850});
    const overflow=await page.evaluate(()=>{
     document.documentElement.style.zoom='2';
     const clipped=[...document.querySelectorAll('a,button,select,textarea,input,summary,[role=button]')].filter(el=>{
      const rect=el.getBoundingClientRect();
      return rect.width>0 && (rect.left < -1 || rect.right > innerWidth+1);
     }).map(el=>el.outerHTML.slice(0,100));
     if(document.documentElement.scrollWidth>innerWidth+1)clipped.push('page overflow');
     document.documentElement.style.zoom='';
     return clipped;
    });
    for(const issue of overflow)failures.add(page.url().split('#')[1]+' '+issue);
    await page.setViewportSize({width:1280,height:850});
    const issues=await page.evaluate(async()=>{
     const tool=(window as unknown as {axe:typeof axe}).axe;
     const result=await tool.run(document,{runOnly:{type:'tag',values:['wcag2a','wcag2aa','wcag21a','wcag21aa','wcag22aa']},resultTypes:['violations']});
     return result.violations.flatMap(v=>v.nodes.map(n=>v.id+' '+n.html.slice(0,105)+' '+n.failureSummary?.slice(-105)));
    });
    for(const issue of issues)failures.add(theme+' '+issue);
   }
   for(const key of ['home','agents','messages','context','jobs','settings']){
    const nav=page.getByRole('navigation',{name:key==='home'?'Dashboard':'Main navigation'});
    const link=nav.locator('a[href="#/'+key+'"]');
    await link.focus();
    await page.keyboard.press('Tab');
    await page.keyboard.press('Shift+Tab');
    expect(await link.evaluate(el=>document.activeElement===el && getComputedStyle(el).outlineWidth==='3px')).toBe(true);
    await link.press('Enter');
    if(key==='home')await page.getByText('Active work',{exact:false}).first().waitFor();
    else await nav.locator('a[aria-current="page"][href="#/'+key+'"]').waitFor();
    await scan();
    if(key==='settings'){
     for(const tab of ['features','connections']){
      await page.getByRole('tab',{selected:true}).press('ArrowRight');
      await page.locator('#config-tab-'+tab+'[aria-selected=true]:focus').waitFor();
      await scan();
     }
    }
    if(key==='context'){
     const tabs=page.getByRole('navigation',{name:'Project views'});
     for(const tab of ['sessions','activity','sharing','files','git','trees']){
      const link=tabs.locator('a[href="#/context/'+tab+'"]');
      await link.press('Enter');
      await tabs.locator('a[aria-current="page"][href="#/context/'+tab+'"]').waitFor();
      await scan();
     }
    }
   }
  }
  expect([...failures]).toEqual([]);
 }finally{await browser.close();await ui?.close();await env.cleanup();}
},90000);
