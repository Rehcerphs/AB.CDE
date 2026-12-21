import { realpathSync } from 'node:fs';
import { build } from 'esbuild';
import { chromium } from 'playwright';
import { expect, it } from 'vitest';

it.runIf(process.env.AB_SESSION_PICKER_BROWSER==='1')('searches nested workers and projects inside Messages without rerouting drafts or sending',async()=>{
  const bundle = await build({
    stdin:{ contents:`
      import { createRoot } from 'react-dom/client';
      import { useState } from 'react';
      import { Communication } from './apps/dashboard/src/Communication';
      const a = {name:'Alice',id:'alice',agent:'codex',sessionId:'native-a',projectRoot:'C:/Example',chatTitle:'Planning'};
      const b = {name:'Ben',id:'ben',agent:'claude',sessionId:'native-b',cwd:'C:/Elsewhere'};
      const peers = [a,b,{...b,id:'dup1',name:'Dup'},{...b,id:'dup2',name:'Dup'},
        {...a,id:'live',name:'LiveWorker',jobAgent:'codex',rootName:'Alice',rootSession:'native-a',parentJob:'child',jobTitle:'Live helper'},
        {...a,id:'rem',name:'Remote',host:'PC2'}];
      const jobs = [
        {job:'child',parentJob:'parent'},{job:'parent'},{job:'parent',startedAt:1},
        {job:'other',remote:{host:'Remote'}},{job:'orphan',rootSession:'retired'},
        {job:'circle',parentJob:'cycle'},{job:'cycle',parentJob:'circle'}
      ].map(j=>({name:j.job+'-run',agent:'codex',rootName:'Alice',rootSession:'native-a',status:'done',startedAt:2,...j}));
      localStorage.setItem('abcde.workspace.groups',JSON.stringify([{id:'g',name:'Research',projects:['C:/Example']}]));
      function Fixture(){
        const [thread,select] = useState('Alice');
        const [recipient,setRecipient] = useState(a);
        const [error,setError] = useState(false);
        window.setStale = setError;
        return <Communication dashboard={{data:{peers,runs:jobs,messages:[]},error}} session={thread} setSession={select}
          recipient={recipient} onRecipient={setRecipient} draft={recipient===a?'draft A':'draft B'} onDraft={()=>{}}/>;
      }
      createRoot(document.getElementById('app')).render(<Fixture/>);
    `,loader:'tsx',resolveDir:process.cwd()},
    nodePaths:[realpathSync('node_modules')],alias:{'react-native':'react-native-web'},
    resolveExtensions:['.web.tsx','.web.ts','.web.js','.tsx','.ts','.js','.json'],
    jsx:'automatic',bundle:true,write:false,
    define:{'process.env.NODE_ENV':'"production"',__DEV__:'false'}
  });
  const browser = await chromium.launch({executablePath:process.env.AB_BROWSER_BIN,headless:true});
  try {
    const page = await browser.newPage();
    page.setDefaultTimeout(3000);
    const errors:string[] = [];
    page.on('pageerror',error=>errors.push(error.message));
    await page.route('**/*',route=>{
      if (route.request().url()==='http://picker.invalid/') return route.fulfill({contentType:'text/html',body:'<div id="app"></div>'});
      errors.push(route.request().url());return route.abort();
    });
    await page.goto('http://picker.invalid/');
    await page.addScriptTag({content:bundle.outputFiles[0]!.text});
    const conversation = page.getByLabel('Filter conversation by session');
    const recipient = page.getByLabel('Message recipient');
    const draft = page.getByLabel('Message text');
    const picker = page.locator('.ab-picker');
    const search = page.getByLabel('Find a session');
    const summary = picker.locator('summary');
    await summary.click(); await search.waitFor();
    expect(await picker.getByText('Ambiguous name').count()).toBe(2);
    expect(await picker.getByRole('button',{name:'Message Dup'}).count()).toBe(0);
    expect(await picker.getByText('Remote',{exact:true}).count()).toBe(0);
    await search.fill('Research Live helper');
    expect(await picker.locator('.picker-name span').allTextContents()).toEqual(['Alice','↳ parent','↳ child','↳ LiveWorker']);
    expect(await picker.getByRole('link',{name:'View worker LiveWorker'}).getAttribute('href')).toBe('/classic/#/s/Alice/LiveWorker');
    expect(await picker.getByRole('link',{name:'View worker LiveWorker'}).getAttribute('target')).toBe('_blank');
    for (const width of [320,390,1024,1440]) {
      await page.setViewportSize({width,height:800});
      expect(await picker.evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(1);
      expect(await picker.evaluate(el=>el.getBoundingClientRect().right)).toBeLessThanOrEqual(width);
    }
    await search.fill('unknown project');
    await picker.getByText('No matching sessions or workers.').waitFor();
    expect(await conversation.inputValue()).toBe('Alice');
    expect(await recipient.inputValue()).toBe('Alice');
    expect(await draft.inputValue()).toBe('draft A');
    await search.press('Escape');
    await search.waitFor({state:'detached',timeout:1500});
    expect(await summary.evaluate(el=>el===document.activeElement)).toBe(true);
    expect(await recipient.inputValue()).toBe('Alice');
    await summary.press('Enter');
    await search.waitFor();
    expect(await search.evaluate(el=>el===document.activeElement)).toBe(true);
    await search.fill('elsewhere CLAUDE Ben');
    await picker.getByRole('button',{name:'Message Ben'}).click();
    expect(await conversation.inputValue()).toBe('Ben');
    expect(await recipient.inputValue()).toBe('Ben');
    expect(await draft.inputValue()).toBe('draft B');
    await summary.click(); await search.waitFor();
    await search.fill('Planning');
    await page.evaluate(()=> (window as any).setStale(true));
    await page.waitForFunction(()=>document.querySelector('.ab-picker button:disabled'));
    await page.evaluate(()=> (window as any).setStale(false));
    await picker.getByRole('button',{name:'Message Alice'}).click();
    expect(await conversation.inputValue()).toBe('Alice');
    expect(await draft.inputValue()).toBe('draft A');
    expect(errors).toEqual([]);
  } finally { await browser.close(); }
},30000);
