import {afterEach, expect, it, vi} from 'vitest';
import {realpathSync} from 'node:fs';
import {build} from 'esbuild';
import {chromium} from 'playwright';
import {authority, peerKey, splitLog, submit, type Run, type State} from '../apps/dashboard/src/run-supervision-model.js';

const run: Run = {name: '2026-11-02-03-04-05-codex-xyz', job: 'codex-job-xyz', agent: 'codex', by: 'owner',
  startedAt: 20, status: 'done', rootSession: 'owner-thread', jobStartedAt: 19};
const owner = {name: 'owner', id: 'one', startedAt: 1, sessionId: 'owner-thread', agent: 'codex'};
const target = {name: 'target', id: 'two', startedAt: 2, sessionId: 'target-thread', agent: 'claude'};
const state: State = {brokerState: 'running', runs: [run], peers: [owner, target], jobs: {'codex-job-xyz': {status: 'done'}}};
const access = authority(run, state)!;
const raw = 'header\n         first prompt\n---\n10:00:00 started codex\n10:00:01 progress 10%\n10:00:03 answer: done\n         second line\n10:00:04 finished';
afterEach(() => vi.unstubAllGlobals());

it('keeps multiline answers, prompts and steps, including partial logs', () => {
  expect(splitLog(raw)).toEqual({prompt: 'first prompt', steps: '10:00:00 started codex\n10:00:01 progress 10%\n10:00:04 finished', answer: 'done\nsecond line'});
  expect(splitLog('partial').steps).toBe('partial');
});
it('requires unambiguous local ownership of the newest top-level turn', () => {
  expect(access.source).toEqual(owner);
  for (const patch of [{parentJob: 'parent'}, {remote: {host: 'other', name: 'a'}}, {host: 'other'}, {rootSession: 'stale'}, {rootSession: undefined}]) {
    const other = {...run, ...patch};
    expect(authority(other, {...state, runs: [other]})).toBeUndefined();
  }
  expect(authority(run, {...state, runs: [run, {...run, startedAt: 21}]})).toBeUndefined();
  expect(authority(run, {...state, brokerState:'slow'})).toBeUndefined();
  expect(authority(run, {...state, rosterConfirmed:false})).toBeUndefined();
  expect(authority(run, {...state, brokerState:'slow',rosterConfirmed:true})).toBeDefined();
  expect(authority(run, {...state, peers: [owner, owner]})).toBeUndefined();
  expect(authority(run, {...state, peers: [owner, {...target, subagent: true}]} )?.targets).toEqual([]);
});
it('stops before posting if either registration changes, including same-name replacements', async () => {
  for (const peers of [[{...owner,id:'changed'},target],[owner,{...target,sessionId:'changed'}]]) {
    const fetch = vi.fn().mockResolvedValue(Response.json({...state, peers}));
    vi.stubGlobal('fetch', fetch);
    await expect(submit(run, access, {kind:'handoff',target:peerKey(target),note:'ok'}, new AbortController().signal)).rejects.toThrow(/changed/);
    expect(fetch).toHaveBeenCalledTimes(1);
  }
});
it('reports rejection and uncertain delivery without retrials', async () => {
  for (const status of [409, 504]) {
    const fetch = vi.fn().mockResolvedValueOnce(Response.json(state)).mockResolvedValueOnce(Response.json({error:'denied'}, {status}));
    vi.stubGlobal('fetch', fetch);
    await expect(submit(run, access, {kind:'message',body:'hello'}, new AbortController().signal)).rejects.toThrow(status === 409 ? /denied/ : /unknown/);
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(fetch.mock.calls[1]![0]).toBe('/api/subagents/message');
    expect(JSON.parse(fetch.mock.calls[1]![1].body)).toEqual({run:run.name,body:'hello'});
  }
});
it('uses separate requests for coordinator availability and next-turn settings', async () => {
  const fetch = vi.fn().mockResolvedValueOnce(Response.json(state)).mockResolvedValueOnce(Response.json({...owner,unavailable:true}))
    .mockResolvedValueOnce(Response.json(state)).mockResolvedValueOnce(Response.json({outcome:'saved',text:'saved',isError:false}));
  vi.stubGlobal('fetch', fetch);
  await submit(run, access, {kind:'availability'}, new AbortController().signal);
  await submit(run, access, {kind:'settings',settings:{model:'basic'}}, new AbortController().signal);
  expect(fetch.mock.calls[1]![0]).toBe('/api/coordinator/availability');
  expect(JSON.parse(fetch.mock.calls[1]![1].body)).toEqual({name:'owner',unavailable:true});
  expect(fetch.mock.calls[3]![0]).toBe('/api/subagents/settings');
  expect(JSON.parse(fetch.mock.calls[3]![1].body)).toEqual({run:run.name,settings:{model:'basic'}});
});

it.runIf(process.env.AB_SUPERVISION_BROWSER === '1')('keeps activity available on partial failure and posts only a confirmed scoped handoff', async () => {
  const bundle = await build({
    stdin: {contents: `import {createRoot} from 'react-dom/client';
      import {RunSupervision} from './apps/dashboard/src/RunSupervision';
      createRoot(document.body).render(<RunSupervision run={${JSON.stringify(run)}}/>);`,
      loader: 'tsx', resolveDir: process.cwd()},
    nodePaths: [realpathSync('node_modules')], bundle: true, write: false, alias: {'react-native': 'react-native-web'},
    jsx: 'automatic', define: {'process.env.NODE_ENV': '"production"', __DEV__: 'false'},
  });
  const browser = await chromium.launch({executablePath: process.env.AB_BROWSER_BIN});
  try {
    const page = await browser.newPage({viewport: {width: 360, height: 700}});
    page.setDefaultTimeout(3500);
    const posts: unknown[] = [];
    await page.route('**/*', route => {
      const request = route.request();
      const path = new URL(request.url()).pathname;
      if (path === '/') return route.fulfill({contentType:'text/html',body:'<body></body>'});
      if (request.method() === 'POST') {
        posts.push([path, request.headers()['x-agent-bridge'], request.postDataJSON()]);
        return route.fulfill({json:{outcome:'transferred',text:'moved job',isError:false}});
      }
      if (path === '/api/state') return route.fulfill({json:{...state, runs:[run, {...run, name:'child-run', job:'helper',parentJob:run.job}]}});
      if (path === '/api/runs/' + run.name) return route.fulfill({json:{text:raw, next:raw.length, size:raw.length}});
      if (path.endsWith('/chat')) return route.fulfill({json:{items:[{kind:'assistant',text:'native answer'}],next:'0'}});
      return route.fulfill({status:409});
    });
    await page.goto('http://dashboard.invalid/');
    await page.addScriptTag({content: bundle.outputFiles[0]!.text});
    await page.getByText('Unavailable. Refresh to try again.').waitFor();
    await page.getByText(/child-run/).waitFor();
    await page.getByText('done second line').waitFor();
    const button = (name: string | RegExp) => page.getByRole('button',{name});
    await button('Read CLI transcript').press('Enter');
    await page.getByText('native answer').waitFor();
    await button('Handoff').press('Enter');
    await button(/target-thread/).press('Enter');
    await page.getByLabel('Handoff note (optional)').fill('take this job');
    expect(posts).toEqual([]);
    await button('Confirm job handoff').press('Enter');
    await page.getByText(/transferred · moved job/).waitFor();
    expect(posts).toEqual([['/api/subagents/handoff','1',{from:'owner',to:'target',jobs:[run.job],note:'take this job'}]]);
    expect(await button('Confirm job handoff').isDisabled()).toBe(true);
  } finally {await browser.close();}
}, 30000);
