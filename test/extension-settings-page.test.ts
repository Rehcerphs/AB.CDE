import { expect, test } from "vitest";
import { runInNewContext, Script } from "node:vm";
import { extensionSettingsMarkup, extensionSettingsScript } from "../src/cli/extension-settings-page.js";

const keys = ['dsh','longCommands','artifactVerification','budgetGuards','workerGrading','stalledJobAlerts','localReasoner','sealedSecrets','hardwareStatus','windowsContainment','contextDashboard'];
const flags = (on = false) => Object.fromEntries(keys.map(k => [k, on]));
const script = () => extensionSettingsScript().replace(/^<script>\s*/, '').replace(/\s*<\/script>$/, '');

function harness() {
  const element = () => ({ disabled: false, textContent: '', checked: false, value: '', dataset: {} as Record<string,string>, handlers: {} as Record<string, (event: any) => any>,
    addEventListener(name: string, fn: (event: any) => any) { this.handlers[name] = fn; } });
  const globalFields = Object.fromEntries(keys.map(k => [k, element()]));
  const sessionFields = Object.fromEntries(keys.map(k => [k, element()]));
  const globalFieldset = element(), sessionFieldset = element(), actionFieldset = element(), result = element();
  const form = { ...element(), elements: { namedItem: (key: string) => globalFields[key] }, querySelector: () => globalFieldset };
  const sessionForm = { ...element(), elements: { namedItem: (key: string) => sessionFields[key] }, querySelector: () => sessionFieldset };
  const selector = { ...element(), options: [] as any[], replaceChildren(...options: any[]) { this.options = options; this.value = ''; }, add(option: any) { this.options.push(option); } };
  const action = { ...element(), dataset: { extOperation: 'hardware.read', extFeature: 'hardwareStatus' },
    querySelector: (query: string) => query === 'fieldset' ? actionFieldset : result,
    querySelectorAll: () => [], reportValidity: () => true };
  const notice = element(), sessionNotice = element(), refresh = element();
  const nodes: Record<string, any> = { '#extSettingsForm': form, '#extNotice': notice, '#extSession': selector, '#extSessionForm': sessionForm, '#extSessionNotice': sessionNotice, '#extRefresh': refresh };
  const root = { ...element(), open: false, querySelector: (query: string) => nodes[query],
    querySelectorAll: (query: string) => query === '[data-ext-operation]' ? [action] : query === '.ext-result' ? [result] : [] };
  let enabled = flags(true), grants: Record<string, Record<string,boolean>> = {}, failSessionSave = false;
  const calls: { path: string; body: any }[] = [];
  const context = {
    document: { getElementById: () => root },
    state: { peers: [{ name: 'peer-a', sessionId: 'live:a' }, { name: 'peer-b', sessionId: 'live:b' }], brokerState: 'ready' },
    render: () => {}, Option: function(this: any, label: string, value: string) { this.label = label; this.value = value; },
    AbortSignal, FormData: class { *[Symbol.iterator]() {} },
    fetch: async (path: string, options: any) => {
      const body = options.body ? JSON.parse(options.body) : undefined;
      calls.push({ path, body });
      expect(options.headers['x-agent-bridge']).toBe('1');
      expect(options.headers['content-type']).toBe('application/json');
      let value: any;
      if (path.endsWith('/settings')) { if (body) enabled = body.enabled; value = { enabled }; }
      else if (path.endsWith('/status')) value = { operations: [{ operation: 'hardware.read', feature: 'hardwareStatus' }] };
      else if (path.includes('/sessions/')) {
        const id = decodeURIComponent(path.split('/sessions/')[1]!);
        if (body && failSessionSave) return { ok: false, status: 500 };
        if (body) grants[id] = body.enabled;
        value = { sessionId: id, enabled: grants[id] ?? flags() };
      } else value = { state: 'completed', token: 'never-render-this' };
      return { ok: true, json: async () => value };
    }
  };
  runInNewContext(script(), context);
  const event = { preventDefault() {} };
  const fire = async (target: any, name: string) => { await target.handlers[name](event); };
  const open = async () => { root.open = true; await fire(root, 'toggle'); await expect.poll(() => notice.textContent).toBe('Settings loaded.'); };
  const select = async (id: string) => { selector.value = id; await fire(selector, 'change'); await expect.poll(() => sessionFieldset.disabled).toBe(false); };
  return { calls, context, open, select, fire, selector, form, globalFields, sessionForm, sessionFields, action, actionFieldset, sessionFieldset, sessionNotice, result, failSave() { failSessionSave = true; } };
}

test('complete script tag, twenty default-off checkboxes and valid standalone script', () => {
  expect(extensionSettingsMarkup().match(/type="checkbox"/g)).toHaveLength(keys.length * 2);
  expect(extensionSettingsMarkup()).not.toMatch(/\schecked[\s=>]/);
  expect(extensionSettingsScript()).toMatch(/^<script>[\s\S]*<\/script>$/);
  expect(() => new Script(script())).not.toThrow();
  expect(script()).not.toMatch(/setInterval|setTimeout/);
});

test('loads lazily and requires explicit saved authorization per selected live session', async () => {
  const h = harness();
  expect(h.calls).toEqual([]);
  await h.open();
  expect(h.calls.map(c => c.path)).toEqual(['/api/extensions/settings','/api/extensions/status']);
  expect(h.selector.value).toBe('');
  expect(h.selector.options.map(o => o.value)).toEqual(['', 'live:a', 'live:b']);
  await h.select('live:a');
  expect(h.actionFieldset.disabled).toBe(true);
  h.sessionFields.hardwareStatus!.checked = true;
  expect(h.actionFieldset.disabled).toBe(true);
  await h.fire(h.sessionForm, 'submit');
  expect(h.calls.at(-1)).toEqual({ path: '/api/extensions/sessions/live%3Aa', body: { enabled: { ...flags(), hardwareStatus: true } } });
  expect(h.actionFieldset.disabled).toBe(false);
  await h.fire(h.action, 'submit');
  expect(h.calls.at(-1)?.body).toEqual({ operation: 'hardware.read', sessionId: 'live:a' });
  expect(h.result.textContent).not.toContain('never-render-this');
  await h.select('live:b');
  expect(h.actionFieldset.disabled).toBe(true);
  expect(h.sessionFields.hardwareStatus!.checked).toBe(false);
  const count = h.calls.length;
  await h.fire(h.action, 'submit');
  expect(h.calls).toHaveLength(count);
});

test('disconnect, duplicate IDs and unknown save outcomes fail closed', async () => {
  const h = harness(); await h.open(); await h.select('live:a');
  h.sessionFields.hardwareStatus!.checked = true;
  h.failSave(); await h.fire(h.sessionForm, 'submit');
  expect(h.sessionNotice.textContent).toContain('Save outcome unknown');
  expect(h.actionFieldset.disabled).toBe(true);
  h.context.state.peers = [{ name: 'duplicate-1', sessionId: 'live:a' }, { name: 'duplicate-2', sessionId: 'live:a' }];
  h.context.render();
  expect(h.selector.options.map(o => o.value)).toEqual(['']);
  expect(h.selector.value).toBe('');
  expect(h.sessionFieldset.disabled).toBe(true);
  const count = h.calls.length;
  h.selector.value = 'unknown'; await h.fire(h.selector, 'change'); await h.fire(h.action, 'submit');
  expect(h.calls).toHaveLength(count);
});

test('global availability remains required and unadvertised or untrusted operations cannot submit', async () => {
  const h = harness(); await h.open(); await h.select('live:a');
  h.sessionFields.hardwareStatus!.checked = true;
  await h.fire(h.sessionForm, 'submit');
  h.globalFields.hardwareStatus!.checked = false;
  await h.fire(h.form, 'submit');
  expect(h.actionFieldset.disabled).toBe(true);
  let count = h.calls.length;
  await h.fire(h.action, 'submit'); expect(h.calls).toHaveLength(count);
  h.globalFields.hardwareStatus!.checked = true; await h.fire(h.form, 'submit');
  h.action.dataset.extOperation = 'unadvertised';
  count = h.calls.length; await h.fire(h.action, 'submit'); expect(h.calls).toHaveLength(count);
  h.action.dataset.extOperation = 'grade.record'; h.action.dataset.extFeature = 'workerGrading';
  count = h.calls.length; await h.fire(h.action, 'submit'); expect(h.calls).toHaveLength(count);
  h.context.state.brokerState = 'unavailable'; h.context.render();
  expect(h.selector.value).toBe(''); expect(h.sessionFieldset.disabled).toBe(true);
});
