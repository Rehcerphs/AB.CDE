import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const browser = {
  INBOX: ['dashboard-bookmarks', 'dashboard-recovery', 'inbox-browser', 'project-context-browser'],
  ACTIVITY: ['project-activity'],
  CAPACITY: ['capacity-dashboard'],
  DIAGNOSTICS: ['diagnostics-dashboard', 'mobile-wiring', 'mobile-phones-dashboard'],
  HISTORY: ['history-dashboard'],
  NATIVE_SETTINGS: ['native-settings-dashboard'],
  OWNER_CHAT: ['owner-chat-dashboard'],
  SESSION_PICKER: ['session-picker'],
  SUPERVISION: ['run-supervision-dashboard'],
  THEME: ['theme-dashboard', 'dashboard-accessibility'],
};
const suites = [...Object.values(browser).flat(), 'dashboard-directory', 'dashboard-reserved-port', 'approval-reuse',
  'communication-view', 'extensions-dashboard', 'context-dashboard', 'antigravity-wake',
  'inbox-alert-policy'].map(name => 'test/' + name + '.test.ts');
if (process.env.AB_ZOOM_BROWSER_BIN) suites.push('test/dashboard-zoom.test.ts');
else console.log('Native tab zoom not tested. Set AB_ZOOM_BROWSER_BIN to full Chromium to include it.');
const env = {...process.env};
for (const group of Object.keys(browser)) env['AB_' + group + '_BROWSER'] = '1';
function run(...args) {
  const child = spawnSync(process.execPath, args, {cwd:root, env, stdio:'inherit', windowsHide:true});
  if (child.error) throw child.error;
  if (child.status !== 0) process.exit(child.status ?? 1);
}

const base = join(root, '.agent-bridge-test', 'dashboard-checks');
mkdirSync(base, {recursive:true});
const report = join(mkdtempSync(join(base, 'run-')), 'results.json');
console.log('Dashboard test report', report);
run('scripts/build-dashboard.mjs');
run('scripts/test.mjs', 'all', '--maxWorkers=3', '--reporter=default', '--reporter=json',
  '--outputFile.json=' + report, ...suites);

// A successful Vitest exit alone can include skipped browser fixtures.
const {testResults} = JSON.parse(readFileSync(report, 'utf8'));
for (const file of suites) {
  const suite = testResults.find(result => resolve(result.name) === resolve(root, file));
  if (!suite?.assertionResults.length || suite.assertionResults.some(test => test.status !== 'passed')) {
    throw new Error('Missing or incomplete dashboard checks in ' + file);
  }
}
console.log('All ' + suites.length + ' isolated suites ran without skips.');
