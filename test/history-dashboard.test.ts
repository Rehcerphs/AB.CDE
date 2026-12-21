import {expect, it} from 'vitest';
import {realpathSync} from 'node:fs';
import {build} from 'esbuild';
import {chromium} from 'playwright';

// Exercise the real React Native Web controls without starting a bridge or reading a profile.
it.runIf(process.env.AB_HISTORY_BROWSER === '1')('searches saved sources and filters decisions with keyboard and narrow layouts', async () => {
  const bundle = await build({
    stdin: {
      contents: `import {createRoot} from 'react-dom/client';
        import {History} from './apps/dashboard/src/History';
        createRoot(document.body).render(<History decisions={location.pathname === '/decisions'}/>);`,
      loader: 'tsx', resolveDir: process.cwd(),
    },
    nodePaths: [realpathSync('node_modules')], bundle: true, write: false, alias: {'react-native': 'react-native-web'},
    jsx: 'automatic', define: {'process.env.NODE_ENV': '"production"', __DEV__: 'false'},
  });
  const browser = await chromium.launch({executablePath: process.env.AB_BROWSER_BIN});
  try {
    const page = await browser.newPage({viewport: {width: 320, height: 620}});
    page.setDefaultTimeout(4000);
    const requests: string[] = [];
    const errors: string[] = [];
    page.on('pageerror', error => errors.push(error.message));
    const decision = {id: 'one', topic: 'api/format', text: 'Use JSON', author: {name: 'owner'}, scope: 'all', createdAt: 10, current: true};
    await page.route('**/*', route => {
      const url = new URL(route.request().url());
      const path = url.pathname;
      if (path === '/' || path === '/decisions') return route.fulfill({contentType: 'text/html', body: '<body style="background:#111"></body>'});
      requests.push(path + url.search);
      if (path === '/api/search') {
        const kind = url.searchParams.get('kind') || 'message';
        const hit = {id: 'saved/1', kind, session: 'archived', at: 1, snippet: 'saved match', conversation: 'thread/1', partial: true};
        return route.fulfill({json: {hits: url.searchParams.get('q') === 'a & b' ? [hit, {...hit, id: 'gone', snippet: 'missing match'}] : []}});
      }
      if (path === '/api/history/saved%2F1') return route.fulfill({json: {body: 'source content'}});
      if (path === '/api/conversations/thread%2F1') {
        const first = url.searchParams.get('after') === '0';
        return route.fulfill({json: {records: [{id: 1, text: first ? 'first record' : 'last record'}], next: first ? 7 : null}});
      }
      if (path === '/api/decisions') return route.fulfill({json: {decisions: [decision, {...decision, id: 'two', topic: 'other'}, {...decision, id: 'three', text: 'Use XML'}]}});
      if (path === '/api/decisions/api%2Fformat/history') return route.fulfill({json: {decisions: [decision, {...decision, id: 'old', current: false, text: 'earlier revision'}]}});
      return route.fulfill({status: 404});
    });
    const button = (name: string | RegExp) => page.getByRole('button', {name});
    const open = async (path: string) => {
      await page.goto('http://dashboard.invalid' + path);
      await page.addScriptTag({content: bundle.outputFiles[0]!.text});
    };
    await open('/');
    const input = page.getByLabel('Search history');
    await input.fill('none');
    await input.press('Enter');
    await page.getByText(/No indexed matches/).waitFor();
    await input.fill('a & b');
    await input.press('Enter');
    await button(/Partial match · message.*saved match/).waitFor();
    for (const [name, kind] of [['Runs', 'run'], ['Decisions', 'decision'], ['Messages', 'message'], ['Archived chats', 'transcript']] as const) {
      await button(name).press('Enter');
      await button(new RegExp(kind + '.*saved match')).waitFor();
    }
    const hit = button(/saved match/);
    await hit.press('Enter');
    await page.getByText('source content').waitFor();
    await button('Read conversation from start').press('Enter');
    await page.getByText('first record').waitFor();
    await button('Next records').press('Enter');
    await page.getByText('last record').waitFor();
    await button('Back to results').press('Enter');
    await page.getByText('last record').waitFor({state: 'detached'});
    expect(await hit.evaluate(node => document.activeElement === node)).toBe(true);
    expect(await input.inputValue()).toBe('a & b');
    await button(/missing match/).press('Enter');
    await page.getByRole('alert').waitFor();
    await page.keyboard.press('Escape');
    await page.getByRole('alert').waitFor({state: 'detached'});
    expect(requests.filter(r => r.includes('kind=transcript'))).toHaveLength(1);
    expect(requests.some(r => r.includes('answer='))).toBe(false);
    expect(await page.evaluate(() => document.body.scrollWidth <= innerWidth)).toBe(true);
    await open('/decisions');
    await page.getByLabel('Filter by topic').fill('API');
    await page.getByLabel('Filter decision text').fill('json');
    await page.getByText('Current decisions · 1').waitFor();
    await button(/Open record/).press('Enter');
    await page.getByText('earlier revision').waitFor();
    expect(await page.evaluate(() => document.body.scrollWidth <= innerWidth)).toBe(true);
    await button('Back to results').press('Enter');
    await page.getByLabel('Filter decision text').fill('nope');
    await page.getByText('No matching decisions.').waitFor();
    expect(errors).toEqual([]);
  } finally { await browser.close(); }
}, 30000);
