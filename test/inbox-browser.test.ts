import {it,expect} from 'vitest';
import {chromium} from 'playwright';
import {resolve} from 'node:path';
import {makeEnv,until} from './helpers.js';
import {startUi} from '../src/cli/ui.js';
import {saveConfigValue} from '../src/core/config.js';
import {nullLogger} from '../src/core/logger.js';
it.runIf(process.env.AB_INBOX_BROWSER==='1')('shows saved folder warning and filters incoming messages in the exported dashboard',async()=>{
 const browser=await chromium.launch({executablePath:process.env.AB_BROWSER_BIN,headless:true});
 const env=makeEnv();
 let ui:Awaited<ReturnType<typeof startUi>>|undefined;
 try{
  saveConfigValue(env.home,'antigravityWakeBin',env.home);
  const a=env.node('inbox-a','codex'),b=env.node('inbox-b','dsh');
  await a.setSessionId('test-a'); await b.setSessionId('test-b');
  await a.start(); await b.start();
  await b.send({to:a.name,body:'incoming-only'}); await a.send({to:b.name,body:'outgoing-only'});
  await until(()=>a.unread().length===1);
  ui=await startUi({home:env.home,pipe:env.pipe,port:0,log:nullLogger,embeddedCompatibility:true,dashboardAssets:resolve('node_modules/.cache/dashboard-web'),models:async()=>[],usage:async()=>[]});
  const page=await browser.newPage();
  page.setDefaultTimeout(8000);
  await page.goto(ui.url);
  await page.goto(new URL('/#/settings',ui.url).href);
  const frame=page.frameLocator('iframe[title="Agent settings"]');
  await frame.locator('#sessionParticipation > summary').click();
  await frame.getByText('This is a folder.',{exact:false}).waitFor();
  expect(await frame.getByText('Save transport path').isDisabled()).toBe(true);
  await frame.locator('#sessionParticipation a').click();
  await page.getByRole('button',{name:'Show inbox messages'}).click();
  await page.getByLabel('Filter conversation by session').selectOption(a.name);
  await page.getByText('incoming-only',{exact:true}).waitFor();
  expect(await page.getByText('outgoing-only',{exact:true}).count()).toBe(0);
  expect(a.unread()).toHaveLength(1);
 } finally {await browser.close();await ui?.close();await env.cleanup();}
},35000);
