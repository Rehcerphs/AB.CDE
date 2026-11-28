/** Session participation panel; the parent owns dashboard insertion. */
export function sessionParticipationMarkup(): string {
  return `<style>
#sessionParticipation { margin-top:24px; padding:16px; }
#sessionParticipation summary { cursor:pointer; font-weight:600; }
#sessionParticipation label { display:block; margin:12px 0; }
#sessionParticipation input[type=text] { box-sizing:border-box; width:100%; }
#sessionParticipation [hidden] { display:none; }
#sessionParticipation select { width:100%; max-width:100%; }
#sessionParticipation fieldset { min-width:0; border:1px solid var(--line); border-radius:8px; }
#sessionParticipation p { overflow-wrap:anywhere; }
#sessionParticipation button { margin:8px 8px 0 0; }
#sessionParticipation :focus-visible { outline:2px solid var(--accent); outline-offset:3px; }
</style>
<details id="sessionParticipation" class="panel"><summary>Session participation</summary>
<p>Choose an exact session. No current session is selected automatically. New sessions default to all three options off.</p>
<p>Automatic model delivery requires both automatic message handling and inbox alerts. Alerts are limited to at most one per five minutes and three unanswered alerts before mute.</p>
<label for="participationSession">Session</label><select id="participationSession" disabled><option value="">Choose a session</option></select>
<p id="participationNotice" role="status" aria-live="polite">Open to load sessions.</p>
<form id="participationForm"><fieldset disabled><legend>Options for the selected connected session</legend>
<label><input name="acceptingJobs" type="checkbox"> Accept jobs</label>
<label><input name="automaticHandling" type="checkbox"> Automatic message handling</label>
<label><input name="inboxAlerts" type="checkbox"> Inbox alerts</label>
<label id="participationWakeLabel" hidden>Antigravity wake mode
<select id="participationWakeMode" name="wakeMode" disabled><option value="notice">Notice only (default)</option><option value="direct">Deliver bounded new messages</option></select></label>
<p>Antigravity waking requires automatic message handling and inbox alerts. Choosing a wake mode does not enable either option.</p>
<button type="submit">Save options</button></fieldset></form>
<button id="participationDisconnect" type="button" disabled>Disconnect selected session</button>
<button id="participationReconnect" type="button" disabled>Request reconnect for selected session</button>
<p>Disconnect affects only the selected session. It does not stop the server or native subagents. Reconnect requires the next explicit host Bridge action to register the session; a reconnect request alone does not make it live.</p>
<form id="participationTransportForm"><fieldset disabled><legend>Global Antigravity transport configuration</legend>
<p>Transport: App agentapi send-message, targeting the exact conversation. App host context is required. The CLI has no verified live route. Saving a path is not live delivery proof. No fallback, CLI resume, new task, or startup sidecar installation is performed.</p>
<label for="participationBin">Absolute agentapi executable path</label><input id="participationBin" name="bin" type="text" autocomplete="off" spellcheck="false">
<button type="submit">Save transport path</button><button id="participationClear" type="button" disabled>Clear transport path</button>
<p id="participationTransportNotice" role="status" aria-live="polite">Transport state unknown. Open to load.</p>
</fieldset></form>
<button id="participationRefresh" type="button">Refresh sessions</button></details>`;
}

export function sessionParticipationScript(): string {
  return `<script>
(() => {
  const root = document.getElementById('sessionParticipation');
  if (!root) return;
  const node = id => root.querySelector('#participation' + id);
  const selector = node('Session'), notice = node('Notice'), form = node('Form');
  const disconnect = node('Disconnect'), reconnect = node('Reconnect'), refresh = node('Refresh');
  const fields = form.querySelector('fieldset');
  const wake = node('WakeMode'), wakeLabel = node('WakeLabel');
  const transportForm = node('TransportForm'), bin = node('Bin'), clear = node('Clear');
  const transportFields = transportForm.querySelector('fieldset'), transportNotice = node('TransportNotice');
  // Validate an explicit path only; never discover, install or execute a transport here.
  const absolutePath = value => typeof value === 'string' && !/[\\x00-\\x1f\\x7f]/.test(value) &&
    (value.startsWith('/') || /^[A-Za-z]:[\\\\/]/.test(value) || /^\\\\\\\\[^\\\\/]+[\\\\/][^\\\\/]+[\\\\/].+/.test(value));
  const keys = ['acceptingJobs', 'automaticHandling', 'inboxAlerts'];
  let sessions = [], known = false, attempted = false, busy = false;
  const selected = () => sessions[Number(selector.value)] && selector.value !== '' ? sessions[Number(selector.value)] : null;
  function controls() {
    const session = selected(), active = known && !busy && session;
    selector.disabled = !known || busy;
    refresh.disabled = busy;
    transportFields.disabled = !known || busy;
    clear.disabled = !known || busy;
    wakeLabel.hidden = !known || !session || session.agent !== 'antigravity';
    wake.disabled = !active || !session.connected || session.agent !== 'antigravity';
    fields.disabled = !active || !session.connected;
    disconnect.disabled = !active || !session.connected;
    reconnect.disabled = !active || session.connected;
  }
  function showSelection() {
    const session = selected();
    keys.forEach(key => { form.elements.namedItem(key).checked = !!(known && session && session[key]); });
    wake.value = known && session && session.agent === 'antigravity' ? (session.wakeMode || 'notice') : 'notice';
    if (known) notice.textContent = session ? (session.connected ? 'Connected: ' : 'Offline: ') + session.name + ' · ' + session.agent + ' · ' + session.nativeSessionId : 'No session selected. Choose a session explicitly.';
    controls();
  }
  async function request(body) {
    const response = await fetch('/api/extensions/participation', {
      method: body === undefined ? 'GET' : 'POST', credentials: 'same-origin',
      headers: { 'x-agent-bridge': '1', 'content-type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(30000)
    });
    if (!response.ok) throw new Error('Request failed');
    return response.json();
  }
  function validate(value) {
    if (!value || !value.defaults || keys.some(key => value.defaults[key] !== false) || !Array.isArray(value.sessions)) throw new Error('Invalid snapshot');
    const transport = value.antigravityWake;
    if (!transport || !(transport.bin === null || absolutePath(transport.bin)) ||
        transport.transport !== 'App agentapi send-message' || transport.liveVerified !== false) throw new Error('Invalid transport');
    const peers = new Set(), offline = new Set();
    for (const s of value.sessions) {
      if (!s || (s.wakeMode !== undefined && s.wakeMode !== 'notice' && s.wakeMode !== 'direct') || typeof s.connected !== 'boolean' || keys.some(key => typeof s[key] !== 'boolean') ||
          ['name','agent','nativeSessionId'].some(key => typeof s[key] !== 'string' || !s[key]) ||
          !(s.peerId === null || typeof s.peerId === 'string' && s.peerId.length > 0) || s.connected && !s.peerId) throw new Error('Invalid session');
      const identity = JSON.stringify([s.agent, s.nativeSessionId]);
      if (s.connected) { if (peers.has(s.peerId)) throw new Error('Ambiguous peer'); peers.add(s.peerId); }
      else { if (offline.has(identity)) throw new Error('Ambiguous offline session'); offline.add(identity); }
    }
    return value.sessions;
  }
  async function load() {
    const value = await request();
    sessions = validate(value);
    bin.value = value.antigravityWake.bin || '';
    transportNotice.textContent = (value.antigravityWake.bin ? 'Transport path configured.' : 'No transport path configured.') + ' Live delivery unverified; App host context required.';
    selector.replaceChildren(new Option('Choose a session', ''));
    sessions.forEach((s, i) => selector.add(new Option(s.name + ' · ' + s.agent + ' · ' + s.nativeSessionId + (s.connected ? ' · Connected' : ' · Offline'), String(i))));
    selector.value = ''; known = true; showSelection();
  }
  function unknown(message) {
    known = false;
    transportNotice.textContent = 'Transport state unknown. Actions disabled until manual refresh.';
    keys.forEach(key => { form.elements.namedItem(key).checked = false; });
    notice.textContent = message + ' State unknown. Actions disabled until manual refresh.';
  }
  async function reload() {
    if (busy) return;
    attempted = true; busy = true; known = false; controls();
    notice.textContent = 'Loading sessions…';
    try { await load(); } catch { unknown('Unable to load sessions.'); }
    finally { busy = false; controls(); }
  }
  async function act(action) {
    const s = selected();
    if (busy || !known || !s || (action === 'reconnect' ? s.connected : !s.connected)) return;
    const body = action === 'reconnect' ? { agent: s.agent, nativeSessionId: s.nativeSessionId, action } : { peerId: s.peerId, action };
    if (action === 'options') body.options = Object.fromEntries(keys.map(key => [key, form.elements.namedItem(key).checked === true]));
    if (action === 'options' && s.agent === 'antigravity') {
      if (wake.value !== 'notice' && wake.value !== 'direct') return;
      body.options.wakeMode = wake.value;
    }
    busy = true; controls(); notice.textContent = 'Applying request…';
    try {
      const result = await request(body);
      if (action === 'reconnect') {
        if (!result || result.connected !== true || result.requiresHostAction !== true) throw new Error('Invalid reconnect receipt');
        known = false;
        notice.textContent = 'Reconnect requested. Host action required: use the next explicit host Bridge action to register. This session is not confirmed live. Refresh manually afterward.';
      } else { await load(); notice.textContent = action === 'options' ? 'Options saved. Choose a session to inspect the refreshed state.' : 'Disconnect request completed. Refreshed state loaded; choose a session to inspect it.'; }
    } catch { unknown('Request outcome unknown.'); }
    finally { busy = false; controls(); }
  }
  async function configure(clearPath) {
    if (busy || !known) return;
    const path = clearPath ? null : bin.value;
    if (path !== null && !absolutePath(path)) {
      transportNotice.textContent = 'Enter an absolute agentapi executable path, or use Clear transport path.';
      return;
    }
    busy = true; controls();
    transportNotice.textContent = 'Saving transport configuration...';
    try {
      await request({ action: 'configure-antigravity-waker', bin: path });
      await load();
      notice.textContent = 'Transport configuration saved. No session selected; live delivery remains unverified.';
    } catch { unknown('Transport save outcome unknown.'); }
    finally { busy = false; controls(); }
  }
  transportForm.addEventListener('submit', event => { event.preventDefault(); return configure(false); });
  clear.addEventListener('click', () => configure(true));
  root.addEventListener('toggle', () => { if (root.open && !attempted) return reload(); });
  refresh.addEventListener('click', reload);
  selector.addEventListener('change', showSelection);
  form.addEventListener('submit', event => { event.preventDefault(); return act('options'); });
  disconnect.addEventListener('click', () => act('disconnect'));
  reconnect.addEventListener('click', () => act('reconnect'));
  controls();
})();
</script>`;
}
