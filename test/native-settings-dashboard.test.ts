import { realpathSync } from 'node:fs';
import { build } from 'esbuild';
import { chromium } from 'playwright';
import { expect, it, vi } from 'vitest';
import { DEFAULT_EXTENSION_SETTINGS } from '../src/extensions/config.js';
import { changes, defaults, featureKeys, flags, networkSettings } from '../apps/dashboard/src/native-settings-data.js';

const enabled = {...DEFAULT_EXTENSION_SETTINGS.enabled,hardwareStatus:true};
const network = {enabled:false,name:'Test-PC',bind:'10.0.0.1',port:8877,discovery:false};
const limits = {codexSubagents:3,defaultCodexSubagents:2,maxCodexSubagents:8};

it('covers the global flag contract and patches only edited flags',()=>{
  expect([...featureKeys].sort()).toEqual(Object.keys(enabled).sort());
  expect(changes(enabled,{...enabled,dsh:true})).toEqual({dsh:true});
});

it('rejects malformed and unconfirmed responses instead of reporting a successful save',async()=>{
  const signal = new AbortController().signal;
  vi.stubGlobal('fetch',vi.fn()
    .mockResolvedValueOnce(Response.json(limits))
    .mockResolvedValueOnce(Response.json({enabled:{}}))
    .mockResolvedValueOnce(Response.json({enabled}))
    .mockResolvedValueOnce(Response.json({config:network})));
  try {
    await expect(defaults(signal,{codexSubagents:5})).rejects.toThrow();
    await expect(flags(signal)).rejects.toThrow();
    await expect(flags(signal,{dsh:true})).rejects.toThrow();
    await expect(networkSettings(signal,{enabled:true})).rejects.toThrow();
  } finally { vi.unstubAllGlobals(); }
});

it.runIf(process.env.AB_NATIVE_SETTINGS_BROWSER==='1')('saves only explicit settings with owner headers and requires network review',async()=>{
  const bundle = await build({
    stdin:{ contents:`
      import { createRoot } from 'react-dom/client';
      import { NativeSettings } from './apps/dashboard/src/NativeSettings';
      createRoot(document.getElementById('app')).render(<NativeSettings section={location.search.slice(1)}/>);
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
    let modelReads = 0;
    let fail = true;
    page.on('pageerror',error=>errors.push(error.message));
    await page.route('**/*',route=>{
      const request = route.request();
      const path = new URL(request.url()).pathname;
      const patch = request.postDataJSON();
      if (request.method()==='POST') {
        const headers = request.headers();
        if (headers['x-agent-bridge']!=='1' || headers['content-type']!=='application/json') errors.push('Missing headers');
        writes.push({path,patch});
      }
      switch(path) {
        case '/': return route.fulfill({contentType:'text/html',body:'<div id="app"></div>'});
        case '/api/config/codex-subagents': return route.fulfill({json:{...limits,...patch}});
        case '/api/models':
          modelReads++;
          return route.fulfill({json:{reports:[{agent:'codex',defaultModel:'demo',lines:['Efforts available']}] }});
        case '/api/extensions/settings': return route.fulfill({json:{enabled:{...enabled,...patch?.enabled}}});
        case '/api/extensions/status': return route.fulfill({json:{capabilities:{sealedSecrets:false},operations:[]}});
        case '/api/network': return route.fulfill({json:{enabled:false,config:{...network,remoteJobs:{enabled:true}}}});
        case '/api/network/configure': return fail ? route.fulfill({status:409}) :
          route.fulfill({json:{enabled:true,ready:false,config:{...network,...patch}}});
        default: errors.push(path); return route.abort();
      }
    });
    const open = async (section:string)=>{
      await page.goto('http://settings.invalid/?'+section);
      await page.addScriptTag({content:bundle.outputFiles[0]!.text});
      await page.locator('.ab-settings').waitFor();
      for (const width of [320,390,1024,1440]) {
        await page.setViewportSize({width,height:800});
        expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      }
    };
    const button = (name:string)=>page.getByRole('button',{name,exact:true});
    await open('general');
    const limit = page.getByLabel('Maximum native subagents');
    await limit.fill('9');
    await button('Save default').click();
    expect(writes).toEqual([]);
    await limit.fill('0');
    expect(modelReads).toBe(0);
    await button('Save default').click();
    await page.getByText('Saved.').waitFor();
    expect(writes).toEqual([{path:'/api/config/codex-subagents',patch:{codexSubagents:0}}]);
    await button('Check models').click();
    await page.getByText('codex · Default demo').click();
    await page.getByText('Efforts available').waitFor();
    await open('features');
    await page.getByText('Unsupported on this host').waitFor();
    await page.getByLabel('DeepSeek Harness').check();
    expect(writes).toHaveLength(1);
    await button('Save tools').click();
    await page.getByText('Saved.').waitFor();
    expect(writes[1]).toEqual({path:'/api/extensions/settings',patch:{enabled:{dsh:true}}});
    expect(await page.getByLabel('Hardware status').isChecked()).toBe(true);
    await open('connections');
    const name = page.getByLabel('PC name');
    await name.fill('bad name!');
    await button('Review network changes').click();
    expect(await button('Apply network changes').count()).toBe(0);
    await name.fill('Test-PC');
    await page.getByLabel('Enable networking').check();
    await button('Review network changes').click();
    await page.getByText('Remote jobs are configured.',{exact:false}).waitFor();
    await button('Back to editing').click();
    expect(writes).toHaveLength(2);
    await button('Review network changes').click();
    await button('Apply network changes').click();
    await page.getByText('Save outcome unknown.',{exact:false}).waitFor();
    expect(await button('Apply network changes').count()).toBe(0);
    fail = false;
    await button('Reload network').click();
    await page.getByLabel('Enable networking').check();
    await button('Review network changes').click();
    await button('Apply network changes').click();
    await page.getByText('Listener · Not ready').waitFor();
    await page.getByText('Saved.').waitFor();
    const expected = {path:'/api/network/configure',patch:{enabled:true,confirm:true}};
    expect(writes.slice(2)).toEqual([expected,expected]);
    expect(errors).toEqual([]);
  } finally { await browser.close(); }
},30000);
