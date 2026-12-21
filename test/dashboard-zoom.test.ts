import {mkdirSync, writeFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {expect, it} from 'vitest';
import {chromium, type BrowserContext} from 'playwright';
import {makeEnv} from './helpers.js';
import {startUi} from '../src/cli/ui.js';
import {nullLogger} from '../src/core/logger.js';

// Requires full Chromium. The headless shell lacks the tab zoom API.
it.runIf(!!process.env.AB_ZOOM_BROWSER_BIN)('reflows the exported dashboard under native Chromium tab zoom',async()=>{
 const env=makeEnv();
 let ui:Awaited<ReturnType<typeof startUi>>|undefined;
 let browser:BrowserContext|undefined;
 try {
  const extension=resolve(env.home,'zoom-fixture');
  mkdirSync(extension);
  writeFileSync(resolve(extension,'manifest.json'),JSON.stringify({
   manifest_version:3,name:'Isolated zoom fixture',version:'1.0',background:{service_worker:'zoom.js'}
  }));
  writeFileSync(resolve(extension,'zoom.js'),`
   self.zoomTab=async factor=>{
    const tabs=await chrome.tabs.query({});
    if(tabs.length!==1)throw Error('Expected a single isolated test tab');
    await chrome.tabs.setZoom(tabs[0].id,factor);
    return chrome.tabs.getZoom(tabs[0].id);
   };
  `);
  const peer=env.node('fixture-session','codex');
  await peer.setSessionId('fixture-native');
  await peer.start();
  ui=await startUi({home:env.home,pipe:env.pipe,port:0,log:nullLogger,dashboardAssets:resolve('node_modules/.cache/dashboard-web'),models:async()=>[],usage:async()=>[]});
  browser=await chromium.launchPersistentContext(resolve(env.home,'profile'),{
   executablePath:process.env.AB_ZOOM_BROWSER_BIN,headless:true,viewport:null,
   args:['--window-size=1280,960','--force-device-scale-factor=1','--disable-extensions-except='+extension,'--load-extension='+extension]
  });
  const worker=browser.serviceWorkers()[0]??await browser.waitForEvent('serviceworker',{timeout:8000});
  const page=browser.pages()[0]!;
  page.setDefaultTimeout(6000);
  await page.goto(ui.url);
  await page.getByText('Active work',{exact:false}).first().waitFor();
  const viewport=await page.evaluate(()=>innerWidth);
  // Native window borders can consume part of the requested width.
  expect(viewport).toBeGreaterThanOrEqual(1200);
  expect(viewport).toBeLessThanOrEqual(1280);
  const issues:string[]=[];
  for(const factor of [2,4]){
   const applied=await worker.evaluate(async value=>(globalThis as unknown as {zoomTab:(n:number)=>Promise<number>}).zoomTab(value),factor);
   expect(applied).toBeCloseTo(factor);
   await page.waitForFunction(({viewport,factor})=>Math.abs(innerWidth*factor-viewport)<=factor && Math.abs(devicePixelRatio-factor)<0.01,{viewport,factor});
   for(const route of ['home','agents','messages','context','context/activity','context/files','jobs','settings']){
    await page.goto(new URL('/#/'+route,ui.url).href);
    if(route==='home')await page.getByText('Active work',{exact:false}).first().waitFor();
    else await page.locator('a[aria-current="page"][href="#/'+route+'"]').first().waitFor();
    await page.locator('a[href="#/home"]').first().focus();
    const visited=new Set<string>();
    for(let i=0;i<30&&visited.size<5;i++){
     await page.keyboard.press('Tab');
     const target=await page.evaluate(()=>{
      const el=document.activeElement;
      if(!el?.matches('.bridge-navigation a'))return null;
      const rect=el.getBoundingClientRect();
      const x=rect.left+rect.width/2,y=rect.top+rect.height/2;
      return {href:el.getAttribute('href')!,visible:el.contains(document.elementFromPoint(x,y))};
     });
     if(target){
      visited.add(target.href);
      if(!target.visible)issues.push(factor+'x '+route+' hidden keyboard target '+target.href);
     }
    }
    if(visited.size!==5)issues.push(factor+'x '+route+' navigation links reached '+visited.size);
    const clipped=await page.evaluate(()=>{
     const results:string[]=[];
     if(document.documentElement.scrollWidth>innerWidth+1)results.push('document overflow');
     for(const el of document.querySelectorAll('a,button,select,textarea,input,summary,[role=button]')){
      const rect=el.getBoundingClientRect();
      if(rect.width>0 && (rect.left < -1 || rect.right>innerWidth+1))results.push(el.outerHTML.slice(0,90));
     }
     return results;
    });
    for(const issue of clipped)issues.push(factor+'x '+route+' '+issue);
   }
  }
  expect(issues).toEqual([]);
 } finally {await browser?.close();await ui?.close();await env.cleanup();}
},60000);
