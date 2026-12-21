import {afterEach, beforeEach, expect, it, vi} from 'vitest';
import {build} from 'esbuild';
import {realpathSync} from 'node:fs';
import {chromium} from 'playwright';
import {activityIdentity, assignments, assignmentKey, filterRows, key, loadActivity, ordered, wakeNotes, type Activity} from '../apps/dashboard/src/project-activity.js';

const start = Date.UTC(2026,9,5,12);
const hour = 3600000;
const project = 'W:/Project';
const base: Activity = {project,id:'first',at:start,agent:'antigravity',session:'native-1',peer:'reg-1',recipient:'assistant',kind:'delivery'};
const failure = {...base,stage:'wake_failed',reason:'app'};
const missing = {...base,at:start+hour,id:'second',stage:'wake_requested'};
const recovered = {...base,at:start+7*hour,id:'third',peer:'reg-new',stage:'wake_accepted'};
const events: Activity[] = [
  recovered, missing, failure, {...base,stage:'wake_requested'}, {...failure,project:'w:\\PROJECT\\'},
  {...base,id:'connect',kind:'connection',at:start-100,label:'Connected'},
  {...base,id:'assigned',kind:'assignment',at:start-50,label:'Assigned to Project'},
  {...base,kind:'message',at:start-1,label:'Stored'},
  {...recovered,project:'W:/Project2',at:start+2*hour,label:'Other project'},
  {...recovered,session:'native-2',at:start+3*hour,label:'Another session'},
];
const collision = {...recovered,agent:'codex',peer:'other-reg',label:'Unrelated harness'};
const feed = {events:[...events,collision],gaps:[],limits:['Seven days of receipts']};
const turns = {runs:[{name:'turn',metadataVersion:1,agent:'codex',startedAt:start,workdir:project,job:'task',rootSession:'new-owner',status:'done'}],
  peers:[{name:'assistant',sessionId:'native-1',projectRoot:'W:/Project2'}]};
const decisions = {decisions:[{id:'d',topic:'Design',scope:{project},text:'Use green',createdAt:start+hour},{id:'global',scope:'all',createdAt:start}]};
beforeEach(() => {vi.stubGlobal('localStorage',{getItem:() => null});});
afterEach(() => vi.unstubAllGlobals());

it('retains both browser assignments without reclassifying previous messages or accepting fabricated transport rows', () => {
  const before = {...base,kind:'assignment',id:'a',at:start-1};
  const after = {...before,id:'b',project:'W:/Project2',at:start+1};
  vi.stubGlobal('localStorage',{getItem:(name:string) => name === assignmentKey ? JSON.stringify([before,after,recovered]) : null});
  const data = assignments();
  expect(data.gaps).toHaveLength(1);
  expect(filterRows(ordered([...data.events,failure]),{project}).map(row=>row.id)).toEqual(['a','first']);
  expect(filterRows(data.events,{project:after.project}).map(row=>row.id)).toEqual(['b']);
  vi.stubGlobal('localStorage',{getItem:() => '{broken'});
  expect(assignments().gaps).toEqual(['Browser assignment history unavailable.']);
});

it('orders tied events and deduplicates receipts without moving history across projects after reassignment', () => {
  const rows = ordered(events);
  const relevant = filterRows(rows,{project,identity:activityIdentity(base)!.id,kind:'delivery',start,end:start+7*hour});
  expect(relevant.map(r => r.stage)).toEqual(['wake_requested','wake_failed','wake_requested','wake_accepted']);
  expect(filterRows(rows,{project:'W:/Project2'}).map(r=>r.label)).toEqual(['Other project']);
  expect(filterRows(rows,{project:'W:/Proj'})).toEqual([]);
  expect(filterRows([{...base,project:'/Path'}],{project:'/path'})).toEqual([]);
  expect(filterRows(rows,{project, start:start+1, end:start+hour})).toEqual([missing]);
});
it('reconstructs seven hours between wake failure and acceptance and leaves a missing confirmation unresolved', () => {
  const notes = wakeNotes(ordered(events));
  expect(notes.get(key(recovered))).toContain('7 h 0 min after first observed failure');
  expect(notes.get(key(recovered))).toContain('Model turn unconfirmed');
  expect(notes.get(key(missing))).toContain('No matching wake outcome');
  expect(notes.has(key({...base,stage:'wake_requested'}))).toBe(false);
});
it('avoids inferring wake status from inbox reads, another agent, or ambiguous identities', () => {
  const rows = ordered([failure,missing,{...missing,stage:'read'}, {...recovered,agent:'other'}, {...recovered,session:null,peer:null}]);
  const notes = wakeNotes(rows);
  expect(notes.get(key(missing))).toContain('No matching');
  expect([...notes.values()].join(' ')).not.toContain('after first observed');
});
it('uses registration evidence only when harness identity is missing',()=>{
  const unknown={...failure,agent:null};
  const rows=[unknown,{...recovered,agent:null},failure,collision];
  expect(filterRows(rows,{project,identity:activityIdentity(unknown)!.id})).toEqual([unknown]);
  expect(activityIdentity({...unknown,peer:null})).toBeUndefined();
  expect([...wakeNotes(ordered(rows)).values()].join(' ')).not.toContain('after first observed');
});
it.each([
  {stage:'wake_skipped',reason:'disabled'},
  {stage:'wake_failed',reason:'preflight'},
  {stage:'wake_accepted',peer:'another-registration'},
])('keeps an earlier unconfirmed request open after unrelated evidence %o',outcome=>{
  const notes=wakeNotes(ordered([missing,{...missing,at:missing.at+10,...outcome}]));

  expect(notes.get(key(missing))).toContain('No matching wake outcome');
});
it('keeps project-scoped decisions and recorded tasks if the activity API is unavailable', async () => {
  vi.stubGlobal('fetch',vi.fn(async (url:string) => url === '/api/project-activity' ? new Response('',{status:404}) :
    Response.json(url === '/api/state' ? turns : decisions)));
  const data = await loadActivity(new AbortController().signal);
  expect(data.gaps).toEqual(['Project events unavailable.']);
  expect(data.events.map(e=>e.id)).toEqual(['turn','d']);
  expect(data.events[0]?.session).toBeUndefined();
});
it('preserves partial coverage and skips remote, inferred and recovered rows', async () => {
  const turn = turns.runs[0]!;
  const partial = {...feed,gaps:['No earlier connections']};
  vi.stubGlobal('fetch',vi.fn(async (url:string) => url === '/api/decisions' ? new Response('',{status:503}) :
    Response.json(url === '/api/state' ? {runs:[{...turn,host:'remote'},{...turn,recovered:true},{...turn,metadataVersion:undefined}]} : partial)));
  const data = await loadActivity(new AbortController().signal);
  expect(data.events.every(e=>e.kind!=='task')).toBe(true);
  expect(data.gaps).toEqual(['No earlier connections','Decisions unavailable.']);
  expect(data.limits).toContain('Seven days of receipts');
});

it.runIf(process.env.AB_ACTIVITY_BROWSER === '1')('filters a simulated incident, opens receipt details and returns to the chosen filter', async () => {
  const bundle = await build({
    stdin: {contents: `import {createRoot} from 'react-dom/client';
      import {ProjectActivity} from './apps/dashboard/src/ProjectActivity';
      createRoot(document.body).render(<ProjectActivity/>);`, loader:'tsx',resolveDir:process.cwd()},
    nodePaths:[realpathSync('node_modules')],bundle:true,write:false,jsx:'automatic',define:{'process.env.NODE_ENV':'"production"'},
  });
  const browser = await chromium.launch({executablePath:process.env.AB_BROWSER_BIN});
  try {
    const page = await browser.newPage();
    page.setDefaultTimeout(3500);
    await page.route('**/*',route => {
      const path = new URL(route.request().url()).pathname;
      if (path === '/') return route.fulfill({contentType:'text/html',body:'<body></body>'});
      return route.fulfill({json:path==='/api/state' ? turns : path==='/api/decisions' ? decisions : feed});
    });
    await page.goto('http://dashboard.invalid/');
    await page.addScriptTag({content:bundle.outputFiles[0]!.text});
    await page.getByRole('combobox',{name:'Project',exact:true}).selectOption(project);
    await page.getByRole('combobox',{name:'Session',exact:true}).selectOption({label:'antigravity · native-1'});
    await page.getByRole('combobox',{name:'Event type'}).selectOption('delivery');
    await page.getByText(/7 h 0 min after/).waitFor();
    await page.getByText(/No matching wake outcome/).waitFor();
    expect(await page.getByRole('listitem').count()).toBe(4);
    expect(await page.getByText('Unrelated harness').count()).toBe(0);
    await page.getByRole('button',{name:/Trace session/}).first().press('Enter');
    await page.getByRole('button',{name:'Back to filtered activity'}).waitFor();
    expect(await page.getByText('Unrelated harness').count()).toBe(0);
    await page.getByText(/7 h 0 min after/).waitFor();
    await page.getByRole('button',{name:'Back to filtered activity'}).press('Enter');
    await page.getByRole('button',{name:'Trace receipt second'}).press('Enter');
    await page.getByText('View source · second').press('Enter');
    await page.getByText('reg-1',{exact:true}).waitFor();
    await page.getByRole('button',{name:'Back to filtered activity'}).press('Enter');
    await page.getByText(/7 h 0 min after/).waitFor();
    expect(await page.getByText('Other project').count()).toBe(0);
  } finally {await browser.close();}
},30000);
