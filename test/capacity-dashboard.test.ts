import { realpathSync } from 'node:fs';
import { describeResourceSlots } from '../src/core/resource-slots.js';
import { readUsage, remaining } from '../apps/dashboard/src/capacity-data.js';
import { build } from 'esbuild';
import { chromium } from 'playwright';
import { expect, it, vi } from 'vitest';

it('distinguishes unknown quota from confirmed exhaustion and preserves fractional percentages',()=>{
  expect([null,undefined,'0',NaN,Infinity,-1,101,0,100,10.1].map(remaining))
    .toEqual([null,null,null,null,null,null,null,100,0,89.9]);
});

it('keeps missing observation times unknown and rejects malformed reports',async()=>{
  const request = vi.fn().mockResolvedValueOnce(Response.json({reports:[]}))
    .mockResolvedValueOnce(Response.json({reports:[{agent:'codex'}]}));
  vi.stubGlobal('fetch',request);
  try {
    await expect(readUsage(new AbortController().signal)).resolves.toEqual({items:[],at:null});
    await expect(readUsage(new AbortController().signal)).rejects.toThrow('Invalid usage');
  } finally {
    vi.unstubAllGlobals();
  }
});

it.runIf(process.env.AB_CAPACITY_BROWSER==='1')('renders real Capacity with isolated browser fixtures and independent refreshes',async()=>{
  const bundle = await build({
    stdin:{ contents:`
      import {createRoot} from 'react-dom/client';
      import {Capacity} from './apps/dashboard/src/Capacity';
      createRoot(document.getElementById('app')).render(<Capacity compact={location.search==='?compact'}/>);
    `, loader:'tsx',resolveDir:process.cwd() },
    nodePaths:[realpathSync('node_modules')], alias:{'react-native':'react-native-web'}, jsx:'automatic', bundle:true, write:false,
    define:{'process.env.NODE_ENV':'"production"',__DEV__:'false'}
  });
  const browser = await chromium.launch({executablePath:process.env.AB_BROWSER_BIN,headless:true});
  try {
    const page = await browser.newPage();
    page.setDefaultTimeout(3000);
    const errors:string[] = [];
    page.on('pageerror',err=>errors.push(err.message));
    const calls:string[] = [];
    const at = Date.UTC(2025,3,1);
    const resources = describeResourceSlots(['second','first','holder'].map((id,index)=>({
      id,resource:'build',pid:index+1,ticket:3-index,held:id==='holder',expiresAt:at,
    })),{build:1});
    const reports = [
      {agent:'codex',lines:['Unusable: included usage is unavailable.'],limits:[{name:'Weekly',usedPercent:22,resets:'Friday'}]},
      {agent:'claude',lines:[],limits:[],maxUsedPercent:null},
      {agent:'muse',lines:['As of Monday, the last Muse job; may be out of date.'],limits:[],maxUsedPercent:100},
    ];
    let fail = false;
    await page.route('**/*',route=>{
      const url = new URL(route.request().url());
      if (url.pathname==='/') return route.fulfill({contentType:'text/html',body:'<div id="app"></div>'});
      calls.push(url.pathname+url.search);
      switch(url.pathname) {
        case '/api/resource-slots': return route.fulfill({json:{resources}});
        case '/api/usage': return fail ? route.fulfill({status:503}) : route.fulfill({json:{reports,at}});
        case '/api/models': return route.fulfill({json:{reports:[{agent:'codex',defaultModel:'alpha',models:['alpha','long'.repeat(80)]}]}});
        default: return route.abort();
      }
    });
    for (const suffix of ['', '?compact']) {
      calls.length = 0;
      fail = false;
      await page.goto('http://capacity.invalid/'+suffix);
      await page.addScriptTag({content:bundle.outputFiles[0]!.text});
      await page.getByText('Holder · holder').waitFor();
      expect(await page.locator('li').allTextContents()).toEqual(['first PID 2','second PID 1']);
      expect(calls).toEqual(['/api/resource-slots']);
      const usage = page.getByRole('button',{name:'Refresh Provider usage'});
      await page.getByRole('button',{name:'Check Provider usage'}).click();
      await page.getByText('78% left').waitFor();
      await page.getByText('Included usage is restricted.').waitFor();
      await page.getByText('0% left',{exact:true}).waitFor();
      await page.getByText('Unknown',{exact:true}).waitFor();
      await page.getByText('may be out of date',{exact:false}).waitFor();
      expect(await page.locator('body').innerText()).toContain(await page.evaluate(ms=>new Date(ms).toLocaleString(),at));
      await page.getByRole('button',{name:'Check Models'}).click();
      await page.getByText('2 listed').click();
      await page.getByText('long'.repeat(80)).waitFor();
      fail = true;
      await usage.click();
      await page.getByText('Refresh failed.',{exact:false}).waitFor();
      expect(await page.getByText('78% left').isVisible()).toBe(true);
      expect(calls).toEqual(['/api/resource-slots','/api/usage?refresh=1','/api/models','/api/usage?refresh=1']);
      for (const width of [320,390,1024,1440]) {
        await page.setViewportSize({width,height:800});
        expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      }
    }
    expect(errors).toEqual([]);
  } finally { await browser.close(); }
},30000);
