import { readFileSync, realpathSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { build } from 'esbuild';
import { chromium } from 'playwright';
import { expect, it, vi } from 'vitest';
import { inspectCatalog, inspectRows } from '../src/core/db-inspect.js';
import { encodeText } from '../src/core/history-codec.js';
import { makeEnv } from './helpers.js';
import { devices, network, phoneStatus, rows } from '../apps/dashboard/src/diagnostics-data.js';

it('limits device results to display fields and refuses ambiguous paired state',async()=>{
  const signal = new AbortController().signal;
  const request = vi.fn()
    .mockResolvedValueOnce(Response.json({devices:[{name:'A',revoked:false,id:'private'}],csrfToken:'private-fixture',pending:['private-fixture']}))
    .mockResolvedValueOnce(Response.json({devices:[{name:'A'}]}))
    .mockResolvedValueOnce(Response.json({enabled:false,discovered:[]}))
    .mockResolvedValueOnce(new Response(null,{status:403}));
  vi.stubGlobal('fetch',request);
  try {
    await expect(devices(signal)).resolves.toStrictEqual([{name:'A',revoked:false}]);
    await expect(devices(signal)).rejects.toThrow();
    await expect(network(signal)).rejects.toThrow();
    await expect(phoneStatus(signal)).resolves.toMatch(/local desktop/);
    for (const [,init] of request.mock.calls) {
      expect(init).toMatchObject({method:'GET',credentials:'same-origin',redirect:'error',cache:'no-store'});
    }
  } finally { vi.unstubAllGlobals(); }
});

it('encodes row filters as data and rejects malformed results',async()=>{
  const request = vi.fn().mockResolvedValueOnce(Response.json({columns:['name'],rows:[[]]}));
  vi.stubGlobal('fetch',request);
  try {
    await expect(rows(new AbortController().signal,{
      db:'history',table:'messages',offset:25,raw:false,filter:'&raw=true#'
    })).rejects.toThrow();
    const params = new URL(request.mock.calls[0]![0],'http://test.invalid').searchParams;
    expect(params.getAll('raw')).toEqual(['false']);
    expect(params.get('filter')).toBe('&raw=true#');
    expect(params.get('offset')).toBe('25');
  } finally { vi.unstubAllGlobals(); }
});

it.runIf(process.env.AB_DIAGNOSTICS_BROWSER==='1')('recovers phone status and inspects isolated SQLite records without writes',async()=>{
  const bundle = await build({
    stdin:{ contents:`
      import { createRoot } from 'react-dom/client';
      import { Diagnostics } from './apps/dashboard/src/Diagnostics';
      createRoot(document.getElementById('app')).render(<Diagnostics/>);
    `, loader:'tsx',resolveDir:process.cwd() },
    nodePaths:[realpathSync('node_modules')],jsx:'automatic',bundle:true,write:false,
    define:{'process.env.NODE_ENV':'"production"'}
  });
  const browser = await chromium.launch({executablePath:process.env.AB_BROWSER_BIN,headless:true});
  const env = makeEnv();
  try {
    const db = new DatabaseSync(env.db);
    const body = '<script>unsafe()</script> & '+ 'a'.repeat(320);
    const {value,codec} = encodeText(body);
    try {
      db.exec('CREATE TABLE demo (body, body_codec INTEGER)');
      const insert = db.prepare('INSERT INTO demo VALUES(?,?)');
      insert.run(value,codec);
      for (let i=1;i<26;i++) insert.run('sample '+i,0);
    } finally { db.close(); }
    const before = readFileSync(env.db);
    const page = await browser.newPage();
    page.setDefaultTimeout(3000);
    const errors:string[] = [];
    const calls:string[] = [];
    let ready = false;
    let unavailable = true;
    page.on('pageerror',error=>errors.push(error.message));
    await page.route('**/*',route=>{
      const request = route.request();
      const {pathname,searchParams} = new URL(request.url());
      if (pathname==='/') return route.fulfill({contentType:'text/html',body:'<div id="app"></div>'});
      calls.push(request.method()+' '+pathname);
      switch(pathname) {
        case '/api/network': return route.fulfill({json:{
          enabled:true,ready:true,paired:[{id:'a',name:'Remote',connected:false}],
          discovered:[{id:'a',name:'Remote'},{id:'b',name:'Nearby'}],
        }});
        case '/api/mobile/status': return ready ? route.fulfill({json:{state:'ready'}}) : route.fulfill({status:404});
        case '/api/mobile/phones': return route.fulfill({json:{
          devices:[{name:'Test phone',revoked:false},{name:'Old phone',revoked:true}],csrfToken:'private-fixture',pending:['private-fixture']
        }});
        case '/api/db/tables': return route.fulfill({json:inspectCatalog(env.home)});
        case '/api/db/rows': {
          if (unavailable) return route.fulfill({status:503});
          const data = inspectRows(env.home,{
            db:searchParams.get('db')!,table:searchParams.get('table')!,filter:searchParams.get('filter')??undefined,
            raw:searchParams.get('raw')==='true',limit:Number(searchParams.get('limit')),offset:Number(searchParams.get('offset')),
          });
          return route.fulfill({json:{...data,note:'Bounded filter fixture'}});
        }
        default: return route.abort();
      }
    });
    await page.goto('http://diagnostics.invalid/');
    await page.addScriptTag({content:bundle.outputFiles[0]!.text});
    const button = (name:string)=>page.getByRole('button',{name,exact:true});
    await page.getByText('Pairing unavailable on this host').waitFor();
    await page.getByText('Remote · Paired · Disconnected').waitFor();
    await page.getByText('Nearby · Discovered').waitFor();
    expect(await page.locator('a[href*="phones"]').count()).toBe(0);
    expect(calls.slice().sort()).toEqual(['GET /api/mobile/status','GET /api/network']);
    ready = true;
    await button('Refresh connections').click();
    await button('Show phones').click();
    await page.getByText('Test phone · Paired').waitFor();
    await page.getByText('Old phone · Revoked').waitFor();
    expect(await page.locator('a[href*="phones"]').getAttribute('href')).toBe('/classic/#/phones');
    expect(await page.locator('body').innerText()).not.toContain('private-fixture');
    ready = false;
    await button('Refresh connections').click();
    await page.getByText('Pairing unavailable on this host').waitFor();
    expect(await page.getByText('Test phone · Paired').count()).toBe(0);
    await button('List tables').click();
    await page.getByLabel('Table or view').selectOption(JSON.stringify(['bridge','demo']));
    await button('Read rows').click();
    await page.getByText('Read failed. Try again.').waitFor();
    unavailable = false;
    await button('Read rows').click();
    await page.getByText(body).waitFor();
    await page.getByText('Bounded filter fixture').waitFor();
    await button('Next').click();
    await page.getByText('Rows 26–26 · Decoded').waitFor();
    await page.getByLabel('Filter rows').fill('script> &');
    expect(await page.locator('td').count()).toBe(0);
    await page.getByLabel('Raw values').check();
    await button('Read rows').click();
    await page.getByText('Rows 1–1 · Raw').waitFor();
    expect(await page.locator('td').innerText()).toBe(JSON.stringify({codec,bytes:value.length}));
    for (const width of [320,390,1024,1440]) {
      await page.setViewportSize({width,height:800});
      expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    }
    await button('Clear rows').click();
    expect(await page.locator('td').count()).toBe(0);
    expect(errors).toEqual([]);
    expect(calls.every(call=>call.startsWith('GET '))).toBe(true);
    expect(readFileSync(env.db).equals(before)).toBe(true);
  } finally {
    await browser.close();
    await env.cleanup();
  }
},30000);
