import { expect, test } from 'vitest';
import { runInNewContext, Script } from 'node:vm';
import { sessionParticipationMarkup, sessionParticipationScript } from '../src/cli/session-participation-page.js';

const flags = { acceptingJobs: false, automaticHandling: false, inboxAlerts: false };
const source = () => sessionParticipationScript().replace(/^<script>\s*/, '').replace(/\s*<\/script>$/, '');
function harness() {
  const element = () => ({ dataset: {error:''}, disabled: false, hidden: false, checked: false, value: '', textContent: '', handlers: {} as Record<string, (e: any) => any>,
    addEventListener(event: string, handler: (e: any) => any) { this.handlers[event] = handler; } });
  const inputs = Object.fromEntries(Object.keys(flags).map(key => [key, element()]));
  const fieldset = element();
  const form = { ...element(), querySelector: () => fieldset, elements: { namedItem: (key: string) => inputs[key] } };
  const selector = { ...element(), options: [] as any[], replaceChildren(...options: any[]) { this.options = options; this.value = ''; }, add(option: any) { this.options.push(option); } };
  const notice = element(), disconnect = element(), reconnect = element(), refresh = element();
  const wake = element(), wakeLabel = element(), bin = element(), clear = element(), transportNotice = element(), transportFields = element();
  const transportForm = { ...element(), querySelector: (key:string) => key==='fieldset'?transportFields:element() };
  const nodes: Record<string, any> = { WakeMode: wake, WakeLabel: wakeLabel, Bin: bin, Clear: clear, TransportNotice: transportNotice, TransportForm: transportForm, Session: selector, Notice: notice, Form: form, Disconnect: disconnect, Reconnect: reconnect, Refresh: refresh };
  const root = { ...element(), open: false, querySelector: (id: string) => nodes[id.replace('#participation', '')] };
  let snapshot: any = { defaults: { ...flags }, antigravityWake: { bin: null, transport: 'App agentapi send-message', liveVerified: false }, sessions: [
    { ...flags, peerId: 'peer:a', name: '<img onerror=bad()>', agent: 'codex', nativeSessionId: 'native:a', connected: true },
    { ...flags, peerId: 'peer:b', name: 'Other', agent: 'codex', nativeSessionId: 'native:b', connected: true },
    { ...flags, peerId: null, name: 'Offline', agent: 'dsh', nativeSessionId: 'native:c', connected: false }
  ] };
  let failure = false, postResult: any = { connected: true, requiresHostAction: true };
  const calls: { body: any; options: any }[] = [];
  runInNewContext(source(), {
    document: { getElementById: () => root }, AbortSignal,
    Option: function(this: any, text: string, value: string) { this.text = text; this.value = value; },
    fetch: async (path: string, options: any) => {
      expect(path).toBe('/api/extensions/participation');
      expect(options.credentials).toBe('same-origin');
      expect(options.headers['x-agent-bridge']).toBe('1');
      const body = options.body ? JSON.parse(options.body) : undefined;
      calls.push({ body, options });
      if (failure) throw new Error('sensitive error must not render');
      if (body?.action === 'configure-antigravity-waker') snapshot.antigravityWake.bin = body.bin;
      if (body?.action === 'options') Object.assign(snapshot.sessions.find((s: any) => s.peerId === body.peerId), body.options);
      if (body?.action === 'disconnect') snapshot.sessions.find((s: any) => s.peerId === body.peerId).connected = false;
      return { ok: true, json: async () => body ? postResult : snapshot };
    }
  });
  const fire = async (target: any, event: string) => target.handlers[event]({ preventDefault() {} });
  return { wake, wakeLabel, bin, clear, transportNotice, transportFields, transportForm, inputs, fieldset, form, selector, notice, disconnect, reconnect, refresh, root, calls, fire,
    open: async () => { root.open = true; await fire(root, 'toggle'); },
    select: async (index: string) => { selector.value = index; await fire(selector, 'change'); },
    fail: (value = true) => { failure = value; }, snapshot: () => snapshot,
    replace: (value: any) => { snapshot = value; }, receipt: (value: any) => { postResult = value; } };
}

test('markup has separate default-off controls, accessible notices, and a complete standalone script without polling', () => {
  const markup = sessionParticipationMarkup();
  expect(markup.match(/type="checkbox"/g)).toHaveLength(3);
  expect(markup).not.toMatch(/\schecked[\s=>]/);
  expect(markup).toContain('role="status"');
  expect(markup).toContain('both automatic message handling and inbox alerts');
  expect(markup).toContain('one per five minutes and three unanswered');
  expect(sessionParticipationScript()).toMatch(/^<script>[\s\S]*<\/script>$/);
  expect(() => new Script(source())).not.toThrow();
  expect(source()).not.toMatch(/setInterval|setTimeout|innerHTML/);
});

test('lazy snapshot, explicit selection and save keep all options independent and address the exact peer', async () => {
  const h = harness(); expect(h.calls).toHaveLength(0);
  await h.open(); expect(h.calls).toHaveLength(1);
  expect(h.selector.value).toBe(''); expect(h.fieldset.disabled).toBe(true);
  expect(h.selector.options[1].text).toContain('<img onerror=bad()>');
  await h.select('1');
  h.inputs.acceptingJobs!.checked = true;
  h.inputs.inboxAlerts!.checked = true;
  expect(h.calls).toHaveLength(1);
  await h.fire(h.form, 'submit');
  expect(h.calls[1]!.body).toEqual({ peerId: 'peer:b', nativeSessionId: 'native:b', action: 'options', options: { acceptingJobs: true, automaticHandling: false, inboxAlerts: true } });
  expect(h.calls[2]!.options.method).toBe('GET');
  expect(h.snapshot().sessions[0].acceptingJobs).toBe(false);
  expect(h.selector.value).toBe('1');
  expect(h.inputs.acceptingJobs!.checked).toBe(true);
  expect(h.inputs.automaticHandling!.checked).toBe(false);
  await h.fire(h.root, 'toggle'); expect(h.calls).toHaveLength(3);
});

test('disconnect targets only the selected peer; offline reconnect requires host action and never claims live', async () => {
  const h = harness(); await h.open(); await h.select('0');
  await h.fire(h.disconnect, 'click');
  expect(h.calls[1]!.body).toEqual({ peerId: 'peer:a', nativeSessionId: 'native:a', action: 'disconnect' });
  expect(h.snapshot().sessions[1].connected).toBe(true);
  await h.select('2'); expect(h.fieldset.disabled).toBe(true); expect(h.reconnect.disabled).toBe(false);
  await h.fire(h.reconnect, 'click');
  expect(h.calls.at(-1)!.body).toEqual({ agent: 'dsh', nativeSessionId: 'native:c', action: 'reconnect' });
  expect(h.notice.textContent).toContain('not confirmed live');
  expect(h.notice.textContent).toContain('Host action required');
  expect(h.reconnect.disabled).toBe(true);
  const count = h.calls.length; await h.fire(h.reconnect, 'click'); expect(h.calls).toHaveLength(count);
});

test('unknown outcomes lock all actions and selection until manual refresh, including after reopening', async () => {
  const h = harness(); await h.open(); await h.select('0'); h.fail();
  await h.fire(h.form, 'submit');
  expect(h.notice.textContent).toContain('outcome unknown');
  expect(h.notice.textContent).not.toContain('sensitive');
  expect(h.fieldset.disabled).toBe(true); expect(h.selector.disabled).toBe(true);
  const count = h.calls.length;
  await h.select('1'); await h.fire(h.disconnect, 'click'); await h.fire(h.root, 'toggle');
  expect(h.calls).toHaveLength(count);
  h.fail(false); await h.fire(h.refresh, 'click');
  expect(h.selector.disabled).toBe(false); expect(h.selector.value).toBe('');
  await h.select('0'); expect(h.fieldset.disabled).toBe(false);
});

test.each(['defaults', 'duplicate', 'flags', 'peer'])('invalid %s snapshots fail closed', async kind => {
  const h = harness();
  const value = h.snapshot();
  if (kind === 'defaults') value.defaults.inboxAlerts = true;
  if (kind === 'duplicate') value.sessions.push({ ...value.sessions[0] });
  if (kind === 'flags') delete value.sessions[0].acceptingJobs;
  if (kind === 'peer') value.sessions[0].peerId = null;
  await h.open(); expect(h.notice.textContent).toContain('State unknown');
  expect(h.selector.disabled).toBe(true); expect(h.fieldset.disabled).toBe(true);
  await h.select('0'); await h.fire(h.disconnect, 'click'); expect(h.calls).toHaveLength(1);
});

test('invalid reconnect receipt fails closed and unselected or wrong-state actions do not send', async () => {
  const h = harness(); await h.open(); await h.fire(h.form, 'submit');
  await h.select('0'); await h.fire(h.reconnect, 'click');
  await h.select('2'); await h.fire(h.disconnect, 'click'); await h.fire(h.form, 'submit');
  expect(h.calls).toHaveLength(1);
  h.receipt({ connected: true }); await h.fire(h.reconnect, 'click');
  expect(h.notice.textContent).toContain('outcome unknown'); expect(h.reconnect.disabled).toBe(true);
});

test('in-flight requests disable controls and suppress duplicate submissions', async () => {
  const h = harness(); await h.open(); await h.select('0');
  // The fake fetch yields before its JSON receipt, leaving the first mutation pending.
  const pending = h.fire(h.form, 'submit');
  expect(h.fieldset.disabled).toBe(true); expect(h.refresh.disabled).toBe(true);
  expect(h.selector.disabled).toBe(true);
  await h.fire(h.form, 'submit'); await h.fire(h.disconnect, 'click'); await h.fire(h.refresh, 'click');
  await pending;
  expect(h.calls.filter(call => call.body !== undefined)).toHaveLength(1);
  expect(h.refresh.disabled).toBe(false);
});


test('Antigravity wake mode defaults to notice, saves explicitly, and is excluded for other agents', async () => {
  const h = harness(); h.snapshot().sessions[1].agent = 'antigravity';
  await h.open(); expect(h.wakeLabel.hidden).toBe(true); expect(h.wake.disabled).toBe(true);
  await h.select('1'); expect(h.wake.value).toBe('notice'); expect(h.wake.disabled).toBe(false);
  h.wake.value = 'direct'; expect(h.calls).toHaveLength(1);
  await h.fire(h.form, 'submit');
  expect(h.calls[1]!.body).toEqual({ peerId: 'peer:b', nativeSessionId: 'native:b', action: 'options', options: { ...flags, wakeMode: 'direct' } });
  await h.select('1'); expect(h.wake.value).toBe('direct');
  await h.select('0'); expect(h.wakeLabel.hidden).toBe(true); expect(h.wake.disabled).toBe(true);
  h.wake.value = 'direct'; await h.fire(h.form, 'submit');
  expect(h.calls.at(-2)!.body.options).toEqual(flags);
});

test.each(['C:\\Tools\\agentapi.exe', '/opt/tools/agentapi'])('explicit absolute transport path %s saves separately and clears with null', async path => {
  const h = harness(); expect(h.transportFields.disabled).toBe(true);
  await h.open(); expect(h.transportFields.disabled).toBe(false);
  h.bin.value = path; expect(h.calls).toHaveLength(1);
  await h.fire(h.transportForm, 'submit');
  expect(h.calls[1]!.body).toEqual({ action: 'configure-antigravity-waker', bin: path });
  expect(h.bin.value).toBe(path); expect(h.selector.value).toBe('');
  expect(h.transportNotice.textContent).toContain('Live delivery unverified');
  expect(h.snapshot().sessions[0].acceptingJobs).toBe(false);
  await h.fire(h.clear, 'click');
  expect(h.calls.at(-2)!.body).toEqual({ action: 'configure-antigravity-waker', bin: null });
  expect(h.bin.value).toBe('');
});

test.each(['', '\\\\host\\tools\\agentapi.exe', 'agentapi.exe', 'C:agentapi.exe', 'C:\\tools\nagentapi.exe'])('invalid path %j sends no request', async path => {
  const h = harness(); await h.open(); h.bin.value = path;
  await h.fire(h.transportForm, 'submit'); expect(h.calls).toHaveLength(1);
  expect(h.transportNotice.textContent).toContain('absolute');
});

test('transport save failure locks both forms until manual refresh and does not retry', async () => {
  const h = harness(); await h.open(); await h.select('0'); h.bin.value = '/opt/agentapi'; h.fail();
  await h.fire(h.transportForm, 'submit');
  expect(h.notice.textContent).toContain('Transport save outcome unknown');
  expect(h.transportFields.disabled).toBe(true); expect(h.clear.disabled).toBe(true); expect(h.fieldset.disabled).toBe(true);
  const count = h.calls.length;
  await h.fire(h.clear, 'click'); await h.fire(h.form, 'submit'); await h.fire(h.root, 'toggle');
  expect(h.calls).toHaveLength(count);
  h.fail(false); await h.fire(h.refresh, 'click'); expect(h.transportFields.disabled).toBe(false);
});

test.each(['transport', 'wakeMode'])('invalid %s state disables all actions until refresh', async kind => {
  const h = harness();
  if (kind === 'transport') h.snapshot().antigravityWake.liveVerified = true;
  else h.snapshot().sessions[1].wakeMode = 'resume';
  await h.open(); expect(h.notice.textContent).toContain('State unknown');
  expect(h.transportFields.disabled).toBe(true); expect(h.wake.disabled).toBe(true);
});

test('copy explains host context, delivery gates, unverified CLI route and absence of fallback installation', () => {
  const markup = sessionParticipationMarkup();
  for (const text of ['App agentapi send-message', 'App host context is required', 'CLI has no verified live route', 'Saving a path is not live delivery proof', 'No fallback, CLI resume, new task, or startup sidecar installation', 'requires automatic message handling and inbox alerts']) expect(markup).toContain(text);
});

test('a saved folder is flagged and can be cleared without losing pending session edits',async()=>{
 const h=harness(); h.snapshot().antigravityWake.bin='C:/Example/Inbox/';
 h.snapshot().antigravityWake.fileStatus='folder';
 await h.open(); await h.select('1'); h.inputs.inboxAlerts!.checked=true;
 expect(h.transportNotice.textContent).toContain('folder');
 await h.fire(h.transportForm,'submit'); expect(h.calls).toHaveLength(1);
 await h.fire(h.clear,'click'); expect(h.selector.value).toBe('1');
 expect(h.inputs.inboxAlerts!.checked).toBe(true);
});
test('refresh tracks peer and native identity across reorder and replacement',async()=>{
 const h=harness(); await h.open(); await h.select('0');
 h.replace({...h.snapshot(),sessions:[...h.snapshot().sessions].reverse()}); await h.fire(h.refresh,'click'); expect(h.selector.value).toBe('2');
 h.replace({...h.snapshot(),sessions:h.snapshot().sessions.map((s:any)=>({...s,peerId:s.peerId?'new'+s.peerId:null}))});
 await h.fire(h.refresh,'click'); expect(h.selector.value).toBe('');
});
