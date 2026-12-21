import {it,expect} from 'vitest';
import {chromium} from 'playwright';
import {execFileSync} from 'node:child_process';
import {mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {makeEnv,until} from './helpers.js';
import {startUi} from '../src/cli/ui.js';
import {saveConfigValue} from '../src/core/config.js';
import {nullLogger} from '../src/core/logger.js';
it.runIf(process.env.AB_INBOX_BROWSER==='1')('keeps decisions, session assignment, inbox and exact sends separate in the exported dashboard',async()=>{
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
  await page.getByText('Active work',{exact:false}).first().waitFor();
  for(const width of [320,390,1024,1440]){
   await page.setViewportSize({width,height:850});
   expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBe(true);
  }
  if(process.env.AB_REVIEW_CAPTURE)await page.screenshot({path:resolve(process.env.AB_REVIEW_CAPTURE,'overview.png'),fullPage:true});
  const menu=page.getByRole('navigation',{name:'Main navigation'});
  const labels=await menu.locator('a').allTextContents();
  await page.locator('a[href^="#/agents?target="]').filter({hasText:a.name}).first().click({timeout:2200});
  await page.getByRole('button',{name:'Details for '+a.name}).waitFor();
  expect(await menu.locator('a').allTextContents()).toEqual(labels);
  expect(await page.getByRole('button',{name:'Details for '+b.name}).count()).toBe(0);
  const ownerText=page.getByLabel('Owner message',{exact:true});
  await ownerText.fill('owner draft for A');
  await menu.locator('a[href="#/messages"]').click();
  await page.getByLabel('Message text').waitFor();
  await page.goBack();
  await ownerText.waitFor();
  expect(await ownerText.inputValue()).toBe('owner draft for A');
  await page.reload();
  await page.getByRole('button',{name:'Details for '+a.name}).waitFor();
  await page.goBack();
  await page.locator('a[href^="#/messages?target="]').filter({hasText:'incoming-only'}).click();
  await page.getByText('incoming-only',{exact:true}).waitFor();
  expect(await page.getByText('outgoing-only',{exact:true}).count()).toBe(0);
  expect(a.unread()).toHaveLength(1);
  await page.getByRole('link',{name:'Overview',exact:true}).click();
  await page.locator('a[href="#/search"]').click({timeout:1800});
  const search=page.getByRole('textbox',{name:'Search history'});
  await search.fill('incoming-only');
  await search.press('Enter');
  await page.locator('a[href="#/decisions"]').click();
  await page.getByRole('heading',{name:'Decisions',exact:true}).waitFor();
  await page.goBack();
  await search.waitFor();
  expect(await search.inputValue()).toBe('incoming-only');
  await page.locator('a[href="#/context"]').click();
  await page.getByRole('link',{name:'Files and folders',exact:true}).click();
  await page.getByLabel('Local project folder path').waitFor();
  await page.getByRole('link',{name:'Branches and worktrees',exact:true}).click();
  await page.getByLabel('Local project folder path').waitFor({state:'detached'});
  await page.goto(new URL('/#/overview',ui.url).href);
  await page.getByLabel('Local project folder path').waitFor();
  const requests=[
   {kind:'question',id:'ask',title:'Which layout?',context:'Test context'},
   {kind:'permission',id:'tool',tool:'Read fixture',command:'fixture',deadline:Date.now()+60000},
   {kind:'permission',id:'single',tool:'One-time fixture',command:'fixture',deadline:Date.now()+60000},
   {kind:'job-question',id:'worker',job:'worker',recipient:'parent',body:'Question for parent'},
  ];
  const actions:{path:string;body:unknown}[]=[];
  await page.route('**/api/approvals',route=>route.fulfill({json:{approvals:requests}}));
  await page.route(/\/api\/(questions\/ask|approvals\/tool|approvals\/single\/once)$/,route=>{
   const path=new URL(route.request().url()).pathname;
   actions.push({path,body:route.request().postDataJSON()});
   requests.splice(requests.findIndex(q=>path.split('/')[3]===q.id),1);
   return route.fulfill({json:{outcome:'answered'}});
  });
  await page.locator('a[href="#/waiting"]').click();
  await page.getByText('3 waiting',{exact:true}).waitFor();
  await page.locator('summary').filter({hasText:'One-time fixture'}).click();
  await page.getByRole('button',{name:'Allow once',exact:true}).click();
  await page.getByText('2 waiting',{exact:true}).waitFor();
  await page.locator('summary').filter({hasText:'Which layout?'}).click();
  await page.getByLabel('Answer or dismissal reason').fill('Compact');
  await menu.locator('a[href="#/agents"]').click();
  await page.getByLabel('Harness',{exact:true}).waitFor();
  await page.goBack();
  await page.locator('summary').filter({hasText:'Which layout?'}).click();
  expect(await page.getByLabel('Answer or dismissal reason').inputValue()).toBe('Compact');
  await page.getByRole('button',{name:'Answer',exact:true}).click();
  await page.getByText('1 waiting',{exact:true}).waitFor();
  await page.locator('summary').filter({hasText:'Read fixture'}).click();
  await page.getByRole('button',{name:'Deny',exact:true}).click();
  await page.getByText('0 waiting',{exact:true}).waitFor();
  expect(actions).toEqual([{path:'/api/approvals/single/once',body:{decision:'allow'}},{path:'/api/questions/ask',body:{text:'Compact'}},{path:'/api/approvals/tool',body:{decision:'deny'}}]);
  await page.goto(new URL('/#/settings',ui.url).href);
  await page.getByText('This is a folder.',{exact:false}).waitFor();
  expect(await page.getByRole('button',{name:'Save transport path'}).isDisabled()).toBe(true);
  const command=page.getByLabel('Absolute agentapi executable path');
  const savePath=page.getByRole('button',{name:'Save transport path'});
  const missing=resolve(env.home,'missing','agentapi.bat');
  await command.fill(missing);
  await page.getByText('Unsaved path',{exact:false}).first().waitFor();
  const refreshed=page.waitForResponse(r=>r.url().endsWith('/api/extensions/participation'));
  await page.getByRole('button',{name:'Refresh sessions',exact:true}).click();
  await refreshed;
  await command.click();
  expect(await command.inputValue()).toBe(missing);
  await savePath.click();
  await page.getByText('File unavailable',{exact:false}).first().waitFor();
  expect(await command.inputValue()).toBe(missing);
  expect(await page.getByLabel('Choose a session').isVisible()).toBe(true);
  await page.getByRole('button',{name:'Discard path edit'}).click();
  expect(await command.inputValue()).toBe(env.home);
  expect(await savePath.isDisabled()).toBe(true);
  const participation='**/api/extensions/participation';
  const writes:string[]=[];
  await page.route(participation,route=>{
   if(route.request().method()!=='GET')writes.push(route.request().method());
   return route.fulfill({json:{rosterConfirmed:true,antigravityWake:{bin:missing,fileStatus:'found'},
    sessions:[{agent:'antigravity',name:'agy-test',nativeSessionId:'test',peerId:'fake-peer',
     connected:true,automaticHandling:true,inboxAlerts:true,acceptingJobs:false,appReceiver:true,
     appOptIn:true,fileStatus:'found',wakeMode:'direct',wakeAvailable:true,wakeOnDirect:true}]}});
  });
  await page.getByRole('button',{name:'Refresh sessions',exact:true}).click();
  await page.getByLabel('Choose a session').selectOption({label:'agy-test · antigravity · test · Connected'});
  await page.getByText('Session settings · agy-test',{exact:true}).click();
  await page.getByLabel('Wake mode').selectOption('notice');
  await page.getByText('Notice only cannot wake this App receiver.',{exact:false}).waitFor();
  expect(await page.getByLabel('Automatic message handling').isChecked()).toBe(true);
  expect(await page.getByLabel('Inbox alerts').isChecked()).toBe(true);
  await page.getByLabel('Wake mode').selectOption('direct');
  expect(await page.getByText('Notice only cannot wake this App receiver.',{exact:false}).count()).toBe(0);
  expect(writes).toEqual([]);
  await page.unroute(participation);
  await page.goto(new URL('/classic/',ui.url).href);
  const frame=page;
  await frame.locator('#sessionParticipation > summary').click();
  await frame.getByText('This is a folder.',{exact:false}).waitFor();
  expect(await frame.getByText('Save transport path').isDisabled()).toBe(true);
  await frame.locator('#sessionParticipation a').click();
  await page.getByRole('button',{name:'Show inbox messages'}).click();
  await page.getByLabel('Filter conversation by session').selectOption(a.name);
  await page.getByText('incoming-only',{exact:true}).waitFor();
  expect(await page.getByText('outgoing-only',{exact:true}).count()).toBe(0);
  expect(a.unread()).toHaveLength(1);
  const recipient=page.getByLabel('Message recipient');
  const composer=page.getByLabel('Message text');
  await recipient.selectOption(a.name);
  await composer.fill('retain for A');
  await page.evaluate(()=>localStorage.setItem('abcde.workspace.groups',JSON.stringify([
   {id:'one',name:'First',projects:[]},{id:'two',name:'Second',projects:[]},
  ])));
  await page.locator('a[href="#/agents"]').first().click();
  await page.getByRole('button',{name:'Message '+b.name,exact:true}).waitFor();
  await page.route('**/api/local/antigravity/chats?*',route=>route.fulfill({json:{chats:[{id:'saved-only',title:'Historical example',projects:['Example']}]}}));
  await page.getByText('Find saved sessions',{exact:true}).click();
  await page.getByRole('button',{name:'Search local records'}).click();
  await page.getByText('Historical example',{exact:false}).waitFor();
  expect(await page.getByRole('button',{name:'Message Historical example'}).count()).toBe(0);
  const history=await page.evaluate(async()=> (await fetch('/api/project-activity')).json());
  expect(history.events.some((e:any)=>e.session==='test-b'&&e.kind==='message'&&e.project)).toBe(true);
  expect(JSON.stringify(history)).not.toContain('incoming-only');
  const options=page.locator('details').filter({hasText:'Session settings · '+b.name});
  await options.locator('summary').click({timeout:1800});
  await options.getByLabel('Inbox alerts').check();
  await options.getByRole('button',{name:'Save session settings'}).click();
  await options.getByText('Saved and verified.',{exact:true}).waitFor();
  const savedAlerts=await page.evaluate(async()=>{
   const data=await (await fetch('/api/extensions/participation')).json();
   return data.sessions.filter((s:{inboxAlerts:boolean})=>s.inboxAlerts).map((s:{nativeSessionId:string})=>s.nativeSessionId);
  });
  expect(savedAlerts).toEqual(['test-b']);
  await options.locator('summary').click();
  let mode='timeout';
  await page.route('**/api/state',async route=>{
   const response=await route.fetch();
   const data=await response.json();
   if(mode==='timeout'){data.rosterConfirmed=false;data.brokerState='slow';data.peers=[];}
   if(mode==='gone')data.peers=data.peers.filter((p:{name:string})=>p.name!==b.name);
   await route.fulfill({response,json:data});
  });
  const refresh=page.getByText('Refresh agents',{exact:true});
  await refresh.click();
  await page.getByText(/Roster stale/).waitFor();
  expect(await page.getByRole('button',{name:'Details for '+b.name,exact:true}).isVisible()).toBe(true);
  expect(await page.getByRole('button',{name:'Message '+b.name,exact:true}).count()).toBe(0);
  expect(await page.getByText(/Disconnected since/).count()).toBe(0);
  mode='recovered';
  await refresh.click();
  await page.getByRole('button',{name:'Message '+b.name,exact:true}).waitFor();
  mode='gone';
  await refresh.click();
  await page.getByText(/Disconnected since/).waitFor();
  await page.unroute('**/api/state');
  await refresh.click();
  await page.locator('details').filter({has:page.getByLabel('Assign '+b.name)}).locator('summary').click();
  await page.getByLabel('Assign '+b.name).selectOption('one');
  await page.getByText('Link to First',{exact:true}).click();
  await page.getByText('Saved in this browser.').waitFor();
  await page.getByLabel('Assign '+b.name).selectOption('two');
  await page.getByText('Move to Second only').click();
  await page.getByText('Groups · Second',{exact:true}).waitFor();
  await page.getByRole('button',{name:'Message '+b.name,exact:true}).click();
  expect(await recipient.inputValue()).toBe(b.name);
  expect(await page.getByLabel('Filter conversation by session').inputValue()).toBe(b.name);
  expect(await composer.inputValue()).toBe('');
  await composer.fill('only for B');
  const response=page.waitForResponse(r=>r.url().endsWith('/api/send/direct'));
  await page.getByRole('button',{name:'Send message'}).click();
  const sent=await response;
  expect(sent.status(),await sent.text()).toBe(200);
  await until(()=>b.unread().some(m=>m.body==='only for B'));
  expect(a.unread()).toHaveLength(1);
  await page.locator('details.delivery-record').filter({hasText:'Delivered to inbox'}).first().locator('summary').click();
  await page.getByText(/Delivered to inbox.*test-b/).first().waitFor();
  await recipient.selectOption(a.name);
  expect(await composer.inputValue()).toBe('retain for A');
  await page.route('**/api/state',async route=>{
   const response=await route.fetch();
   const data=await response.json();
   data.runs=[{name:'Example run',owner:b.name,rootSession:'test-b',startedAt:123456789,status:'running',agent:'codex'}];
   await route.fulfill({response,json:data});
  });
  await page.getByRole('link',{name:'Overview',exact:true}).click();
  await page.locator('a[href^="#/jobs?target="]').filter({hasText:'Example run'}).click();
  expect(await page.getByRole('button',{name:'Details for Example run'}).getAttribute('aria-expanded')).toBe('true');
  await page.getByText('Message owner',{exact:true}).click();
  expect(await recipient.inputValue()).toBe(b.name);
  expect(await page.getByLabel('Filter conversation by session').inputValue()).toBe(b.name);
  await page.unroute('**/api/state');
  await recipient.selectOption(a.name);
  const rejected=await page.evaluate(async name=>{
   const state=await (await fetch('/api/state')).json();
   const target=state.peers.find((p:{name:string})=>p.name===name);
   const result=await fetch('/api/send/direct',{method:'POST',headers:{'content-type':'application/json','x-agent-bridge':'1'},
    body:JSON.stringify({to:name,body:'must not arrive',target:{...target,sessionId:'old-chat'}})});
   return result.status;
  },a.name);
  expect(rejected).toBe(400);
  expect(a.unread()).toHaveLength(1);
  await b.send({to:a.name,body:'live refresh'});
  await page.getByText('live refresh',{exact:true}).waitFor({timeout:19000});
  expect(await composer.inputValue()).toBe('retain for A');
 } finally {await browser.close();await ui?.close();await env.cleanup();}
},60000);

it.runIf(process.env.AB_INBOX_BROWSER==='1')('inspects a real project and removes only local references after reload',async()=>{
 const browser=await chromium.launch({executablePath:process.env.AB_BROWSER_BIN,headless:true});
 const env=makeEnv();
 let ui:Awaited<ReturnType<typeof startUi>>|undefined;
 try{
  const repo=resolve(env.home,'demo project'),plain=resolve(env.home,'plain'),file=resolve(repo,'fixture.txt');
  mkdirSync(repo);mkdirSync(plain);
  const git=(...args:string[])=>execFileSync('git',args,{cwd:repo,windowsHide:true,encoding:'utf8'}).trim();
  git('init','-q','-b','fixture-branch');
  git('-c','user.name=Fixture','-c','user.email=test@localhost','-c','commit.gpgsign=false','-c','core.hooksPath='+plain,'commit','-q','--allow-empty','-m','fixture');
  const head=git('rev-parse','HEAD');
  writeFileSync(file,'keep me');
  ui=await startUi({home:env.home,pipe:env.pipe,port:0,log:nullLogger,embeddedCompatibility:true,dashboardAssets:resolve('node_modules/.cache/dashboard-web'),models:async()=>[],usage:async()=>[]});
  const page=await browser.newPage();
  page.setDefaultTimeout(6000);
  await page.goto(ui.url);
  await page.goto(new URL('/#/context/files',ui.url).href);
  const add=async(path:string)=>{
   await page.getByLabel('Local project folder path').fill(path);
   await page.getByRole('button',{name:'Add project folder',exact:true}).click();
  };
  const card=(path:string)=>page.locator('details').filter({has:page.getByText(path,{exact:true})});
  await add(resolve(env.home,'missing'));
  await page.getByText('No accessible local file or folder at that path.').waitFor();
  for(const path of [repo,plain]){
   await add(path);
   await card(path).waitFor();
  }
  const open=async(path:string)=>{
   const details=card(path);
   if(await details.getAttribute('open')===null)await details.locator('summary').first().click();
   return details;
  };
  const project=await open(repo);
  for(const path of [file,plain]){
   await project.getByLabel(/Local file or folder path/).fill(path);
   await project.getByRole('button',{name:'Add path'}).click();
   await project.getByLabel('Remove reference to '+path).waitFor();
  }
  await page.reload();
  await open(repo);
  await project.getByLabel('Remove reference to '+file).click();
  expect(readFileSync(file,'utf8')).toBe('keep me');
  await page.getByRole('link',{name:'Git changes',exact:true}).click();
  await (await open(repo)).getByRole('button',{name:'View Git overview'}).click();
  await project.getByText(/fixture.txt/).waitFor();
  const nonGit=await open(plain);
  await nonGit.getByRole('button',{name:'View Git overview'}).click();
  await nonGit.getByText(/Git information is unavailable/).waitFor();
  await page.getByRole('link',{name:'Branches and worktrees',exact:true}).click();
  await open(repo);
  await project.getByRole('button',{name:/Git overview/}).click();
  await project.getByText(new RegExp('fixture-branch · '+head.slice(0,12))).waitFor();
  await page.getByRole('link',{name:'Files and folders',exact:true}).click();
  await open(repo);
  const remove=project.getByRole('button',{name:'Remove saved project'});
  page.once('dialog',dialog=>dialog.dismiss());
  await remove.click();
  await project.getByLabel('Remove reference to '+plain).waitFor();
  page.once('dialog',dialog=>dialog.accept());
  await remove.click();
  await project.waitFor({state:'detached'});
  await page.reload();
  await card(plain).waitFor();
  expect(await project.count()).toBe(0);
  expect(readFileSync(file,'utf8')).toBe('keep me');
  expect(git('rev-parse','HEAD')).toBe(head);
 }finally{await browser.close();await ui?.close();await env.cleanup();}
},60000);
