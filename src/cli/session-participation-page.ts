/** Session participation panel; the parent owns dashboard insertion. */
export function sessionParticipationMarkup(): string {
  return `<style>
#sessionParticipation { margin-top:24px; padding:16px; max-width:860px; }
#sessionParticipation form { margin:16px 0; }
#sessionParticipation fieldset { padding:16px; }
#sessionParticipation a { color:var(--accent); }
#participationTransportNotice[data-error=true] { color:var(--bad); }
#sessionParticipation button:disabled { opacity:.55; }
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
<p>These settings control how one session responds. To read messages, open <a href="/#/messages" target="_top">Communication</a>, choose Inbox and select a session.</p>
<button id="participationRefresh" type="button">Refresh sessions</button>
<p>Automatic model delivery requires both automatic message handling and inbox alerts. Alerts are limited to at most one per five minutes and three unanswered alerts before mute.</p>
<label for="participationSession">Session</label><select id="participationSession" disabled><option value="">Choose a session</option></select>
<p id="participationNotice" role="status" aria-live="polite">Open to load sessions.</p>
<form id="participationForm"><fieldset disabled><legend>Session options · off by default</legend>
<label><input name="acceptingJobs" type="checkbox"> Accept jobs</label>
<label><input name="automaticHandling" type="checkbox"> Automatic message handling</label>
<label><input name="inboxAlerts" type="checkbox"> Inbox alerts · notify this session of incoming messages</label>
<label id="participationWakeLabel" hidden>Antigravity wake mode
<select id="participationWakeMode" name="wakeMode" disabled><option value="notice">Notice only (default)</option><option value="direct">Deliver bounded new messages</option></select>Changing the wake mode leaves both message options unchanged.</label>
<p id="participationWakeStatus" role="status" hidden></p>
<button type="submit">Save options</button></fieldset></form>
<button id="participationDisconnect" type="button" disabled>Disconnect selected session</button>
<button id="participationReconnect" type="button" disabled>Request reconnect for selected session</button>
<p>Disconnect leaves the server and subagents running. After requesting reconnect, use Bridge in that chat and refresh here.</p>
<form id="participationTransportForm"><fieldset disabled><legend>Antigravity wake command · all sessions</legend>
<p>Only needed to wake an idle Antigravity chat. Use the Antigravity App’s agentapi file. Inbox folders and the agy CLI cannot deliver wake requests.</p>
<label for="participationBin">Full path to agentapi.exe or the App’s agentapi.bat launcher</label>
<input id="participationBin" name="bin" type="text" autocomplete="off" spellcheck="false" aria-describedby="participationTransportNotice" placeholder="Choose the installed file path">
<p id="participationTransportNotice" role="status" aria-live="polite">Checking saved path…</p>
<button type="submit">Save transport path</button><button id="participationClear" type="button" disabled>Clear transport path</button>
<p>Saving checks the local file only. Delivery requires the running App and both message options in the target session.</p>
<details><summary>How wake delivery works</summary>
<p>App agentapi send-message targets the selected conversation. App host context is required. The CLI has no verified live route. Saving a path is not live delivery proof. No fallback, CLI resume, new task, or startup sidecar installation is performed. Waking requires automatic message handling and inbox alerts.</p></details>
</fieldset></form></details>`;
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
  const wakeStatus = node('WakeStatus');
  function previewWake() {
    if (!wakeStatus) return;
    const s = selected();
    wakeStatus.hidden = !known || s?.agent !== 'antigravity';
    if (wakeStatus.hidden) return;
    const enabled = form.elements.namedItem('automaticHandling').checked && form.elements.namedItem('inboxAlerts').checked;
    const reason = !s.connected ? 'Session offline.' :
      !enabled ? 'Wake disabled. Enable both Automatic message handling and Inbox alerts.' :
      savedStatus !== 'found' ? 'Global agentapi executable unavailable.' :
      !s.appOptIn ? 'App injection is not configured for this chat.' :
      s.appReceiver && wake.value !== 'direct' ? 'Wake off. Notice only cannot wake this App receiver. Choose Deliver bounded new messages.' :
      !(s.wakeAvailable && (s.wakeOnDirect || s.autoWake)) ? 'No active wake route reported. Check the App receiver.' :
      'Direct wake advertised. Delivery unverified.';
    wakeStatus.textContent = 'Saved mode · ' + (s.wakeMode || 'notice') + ' · ' + (s.version || 'version unknown') +
      ' · App opt-in ' + (s.appOptIn ? 'on' : 'off') + ' · ' + reason + ' Accept jobs is independent.';
  }
  form.addEventListener('change', previewWake);
  const wake = node('WakeMode'), wakeLabel = node('WakeLabel');
  const transportForm = node('TransportForm'), bin = node('Bin'), clear = node('Clear');
  const transportFields = transportForm.querySelector('fieldset'), transportNotice = node('TransportNotice');
  // Validate an explicit path only; never discover, install or execute a transport here.
  const absolutePath = value => typeof value === 'string' && !/[\\x00-\\x1f\\x7f]/.test(value) &&
    (value.startsWith('/') || /^[A-Za-z]:[\\\\/]/.test(value) || /^\\\\\\\\[^\\\\/]+[\\\\/][^\\\\/]+[\\\\/].+/.test(value));
  let savedPath = '', savedStatus = '';
  const pathLooksValid = path => absolutePath(path) && !/^[\\\\/]{2}/.test(path) && /[\\\\/]agentapi(?:\\.(?:exe|bat|cmd))?$/i.test(path);
  function transportState(status) {
    const problem = status === 'folder' ? 'This is a folder. Enter the full path to the agentapi file.'
      : status === 'invalid' ? 'Enter an absolute path to the local agentapi file.'
      : status === 'unavailable' ? 'File or launcher unavailable. Check the path and permissions.' : '';
    transportNotice.dataset.error = String(!!problem);
    transportNotice.textContent = problem || (status === 'unset' ? 'No wake command saved.'
      : status === 'draft' ? 'Unsaved path. Save to check the file.' :
      (status === 'found' ? 'File found.' : 'Path saved.') + ' Live delivery unverified.');
  }
  const keys = ['acceptingJobs', 'automaticHandling', 'inboxAlerts'];
  let sessions = [], known = false, attempted = false, busy = false;
  const selected = () => sessions[Number(selector.value)] && selector.value !== '' ? sessions[Number(selector.value)] : null;
  function controls() {
    previewWake();
    const session = selected(), active = known && !busy && session;
    selector.disabled = !known || busy;
    refresh.disabled = busy;
    transportFields.disabled = !known || busy;
    clear.disabled = !known || busy || !savedPath;
    transportForm.querySelector('button[type=submit]').disabled = !known || busy || !pathLooksValid(bin.value) || bin.value === savedPath;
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
    if (response.status === 400 && body?.action === 'configure-antigravity-waker') {
      const result = await response.json();
      if (result.error === 'invalid_transport') return result;
    }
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
  async function load(previous = null) {
    const value = await request();
    sessions = validate(value);
    const draft = bin.value;
    const edited = draft !== savedPath;
    savedPath = value.antigravityWake.bin || '';
    bin.value = edited ? draft : savedPath;
    savedStatus = value.antigravityWake.fileStatus || (!savedPath ? 'unset' : pathLooksValid(savedPath) ? 'saved' : 'invalid');
    showPath();
    selector.replaceChildren(new Option('Choose a session', ''));
    sessions.forEach((s, i) => selector.add(new Option(s.name + ' · ' + s.agent + ' · ' + s.nativeSessionId + (s.connected ? ' · Connected' : ' · Offline'), String(i))));
    const index = previous ? sessions.findIndex(s => s.peerId === previous.peerId && s.agent === previous.agent &&
      s.nativeSessionId === previous.nativeSessionId && s.connected === previous.connected) : -1;
    selector.value = index < 0 ? '' : String(index); known = true; showSelection();
    if (value.rosterConfirmed === false) notice.textContent = 'Live session list unavailable. Refresh to retry. Global transport settings are still available.';
  }
  function unknown(message) {
    known = false;
    transportNotice.textContent = 'Transport state unknown. Actions disabled until manual refresh.';
    keys.forEach(key => { form.elements.namedItem(key).checked = false; });
    notice.textContent = message + ' State unknown. Actions disabled until manual refresh.';
  }
  async function reload() {
    if (busy) return;
    const previous = known && selected();
    attempted = true; busy = true; known = false; controls();
    notice.textContent = 'Loading sessions…';
    try { await load(previous); } catch { unknown('Unable to load sessions.'); }
    finally { busy = false; controls(); }
  }
  async function act(action) {
    const s = selected();
    if (busy || !known || !s || (action === 'reconnect' ? s.connected : !s.connected)) return;
    const body = action === 'reconnect' ? { agent: s.agent, nativeSessionId: s.nativeSessionId, action } : { peerId: s.peerId, nativeSessionId: s.nativeSessionId, action };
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
      } else { await load(action === 'options' ? s : null); notice.textContent = action === 'options' ? 'Options saved. ' + notice.textContent : 'Disconnect request completed. Refreshed state loaded; choose a session to inspect it.'; }
    } catch { unknown('Request outcome unknown.'); }
    finally { busy = false; controls(); }
  }
  async function configure(clearPath) {
    if (busy || !known) return;
    const path = clearPath ? null : bin.value;
    if (path !== null && !pathLooksValid(path)) {
      transportState('invalid');
      return;
    }
    busy = true; controls();
    transportNotice.textContent = 'Saving transport configuration...';
    try {
      const result = await request({ action: 'configure-antigravity-waker', bin: path });
      if (result.error === 'invalid_transport') { transportState(result.fileStatus); return; }
      const snapshot = await request();
      validate(snapshot);
      if (snapshot.antigravityWake.bin !== path) throw new Error('Path changed');
      savedPath = bin.value = path || '';
      savedStatus = snapshot.antigravityWake.fileStatus || (path ? 'saved' : 'unset');
      transportState(savedStatus);
      previewWake();
    } catch { unknown('Transport save outcome unknown.'); }
    finally { busy = false; controls(); }
  }
  function showPath() {
    transportState(bin.value === savedPath ? savedStatus : pathLooksValid(bin.value) ? 'draft' :
      /[\\\\/]$/.test(bin.value) ? 'folder' : 'invalid');
  }
  bin.addEventListener('input', () => { showPath(); controls(); });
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
