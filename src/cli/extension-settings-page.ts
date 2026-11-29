/** Optional Overview panel. The parent inserts markup and the complete script tag. */
const FEATURES = [
  ["dsh", "DeepSeek Harness"], ["longCommands", "Long commands"],
  ["artifactVerification", "Artifact verification"], ["budgetGuards", "Budget guards"],
  ["workerGrading", "Worker grading"], ["stalledJobAlerts", "Stalled job alerts"],
  ["localReasoner", "Local advisory reasoner"], ["sealedSecrets", "Sealed secrets"],
  ["hardwareStatus", "Hardware status"], ["windowsContainment", "Windows containment (experimental)"],
  ["contextDashboard", "Context page (read-only)"],
] as const;

const ACTIONS = [
  { operation: "artifact.hash", feature: "artifactVerification", title: "Hash artifacts", fields: [["root", "Artifact root directory", "text"], ["files", "Relative files (JSON string array)", "text"]] },
  { operation: "long-command.start", feature: "longCommands", title: "Start local command", fields: [["executable", "Executable (no shell)", "text"], ["args", "Arguments (JSON string array)", "text"], ["cwd", "Working directory", "text"], ["timeoutMs", "Timeout in milliseconds (1–3600000)", "number"]] },
  { operation: "grade.record", feature: "workerGrading", title: "Review proposal (pending trusted review integration)", fields: [["agent", "Agent", "text"], ["domain", "Domain", "text"], ["reviewId", "Unique review ID", "text"], ["reviewer", "Supplied reviewer attribution (untrusted)", "text"], ["outcome", "Outcome: pass, fail or infrastructure", "text"], ["root", "Evidence root directory", "text"], ["files", "Evidence relative files (JSON string array)", "text"]] },
  { operation: "budget.observe", feature: "budgetGuards", title: "Set session dispatch budget", fields: [["spent", "Operator-observed spend", "number"], ["limit", "Spend limit (not purchased credits)", "number"], ["attempts", "Attempts already used", "number"], ["maxAttempts", "Attempt limit (1–1000)", "number"], ["observedAt", "Observation time (Unix milliseconds)", "number"], ["maxAgeMs", "Maximum observation age (1–3600000 ms)", "number"]] },
  { operation: "hardware.read", feature: "hardwareStatus", title: "Read hardware status", fields: [] },
  { operation: "reasoner.advise", feature: "localReasoner", title: "Request local advice", fields: [["port", "Loopback inference port (1024–65535)", "number"], ["model", "Explicit local model", "text"], ["prompt", "Question (no secrets)", "text"]] },
] as const;

export function extensionSettingsMarkup(): string {
  return `<style>
#extensionSettings { margin-top:24px; padding:16px; }
#extensionSettings summary { cursor:pointer; font-weight:600; }
#extensionSettings .ext-grid { display:grid; grid-template-columns:repeat(auto-fit,minmax(min(100%,260px),1fr)); gap:12px; margin:16px 0; }
#extensionSettings label { display:block; margin:8px 0; }
#extensionSettings input:not([type=checkbox]) { display:block; box-sizing:border-box; width:100%; margin-top:4px; }
#extensionSettings select { box-sizing:border-box; width:100%; max-width:100%; }
#extensionSettings p { overflow-wrap:anywhere; }
#extensionSettings fieldset { min-width:0; border:1px solid var(--line); border-radius:8px; padding:12px; }
#extensionSettings .ext-state { color:var(--muted); font-size:12px; }
#extensionSettings button { margin:4px 8px 4px 0; }
#extensionSettings :focus-visible { outline:2px solid var(--accent); outline-offset:3px; }
</style>
<details id="extensionSettings" class="panel">
<summary>Optional local tools settings</summary>
<p class="muted">Worker review proposals are pending trusted review integration. Recording grades is disabled.</p>
<p class="muted">Global availability and session authorization are separate. New sessions start disabled. Grants require the same live registration and expire on disconnect or re-registration. Advice cannot grant permissions. Do not enter credentials.</p>
<p id="extNotice" role="status" aria-live="polite">Open to load settings.</p>
<form id="extSettingsForm"><fieldset disabled><legend>Global feature availability</legend><div class="ext-grid">
${FEATURES.map(([key, label]) => `<label><input type="checkbox" name="${key}"> ${label}<span class="ext-state" data-ext-status="${key}"> · Unknown</span></label>`).join("\n")}
</div><button type="submit">Save settings</button></fieldset></form>
<label for="extSession">Selected live session</label><select id="extSession"><option value="">Choose a live session</option></select>
<p id="extSessionNotice" role="status" aria-live="polite">No session selected. Session actions are disabled.</p>
<form id="extSessionForm"><fieldset disabled><legend>Explicit authorization for selected session</legend><div class="ext-grid">
${FEATURES.map(([key, label]) => `<label><input type="checkbox" name="${key}"> ${label}</label>`).join("\n")}
</div><button type="submit">Save session authorization</button></fieldset></form>
<button type="button" id="extRefresh">Refresh settings and status</button>
<div class="ext-grid">${ACTIONS.map(action => `<form data-ext-operation="${action.operation}" data-ext-feature="${action.feature}"><fieldset disabled><legend>${action.title}</legend>${action.fields.map(([name, label, type]) => `<label>${label}<input name="${name}" type="${type}" required maxlength="4096"${type === "number" ? ' min="0" step="any"' : ""}></label>`).join("")}<button type="submit">${action.title}</button><p role="status" aria-live="polite" class="ext-result"></p></fieldset></form>`).join("\n")}</div>
</details>`;
}

export function extensionSettingsScript(): string {
  return `<script>
(() => {
  const root = document.getElementById('extensionSettings');
  if (!root) return;
  const form = root.querySelector('#extSettingsForm');
  const notice = root.querySelector('#extNotice');
  const selector = root.querySelector('#extSession');
  const sessionForm = root.querySelector('#extSessionForm');
  const sessionNotice = root.querySelector('#extSessionNotice');
  const keys = ${JSON.stringify(FEATURES.map(([key]) => key))};
  let enabled = {}, loaded = false, busy = false, sessionEnabled = {}, sessionLoaded = false;
  let generation = 0;
  let operations = new Map();
  function livePeers() {
    // Read the existing dashboard snapshot only. No guessed current-session identity.
    if (typeof state === 'undefined' || !state || !Array.isArray(state.peers) ||
        state.brokerState === 'slow' || state.brokerState === 'unavailable') return [];
    const peers = state.peers.filter(p => !p.host && !String(p.name || '').includes('/') &&
      typeof p.sessionId === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,199}$/.test(p.sessionId));
    return peers.filter(p => peers.filter(other => other.sessionId === p.sessionId).length === 1);
  }
  function knownSession() { return selector.value && livePeers().some(p => p.sessionId === selector.value); }
  function clearSession() {
    generation++; sessionLoaded = false; sessionEnabled = {};
    keys.forEach(key => { sessionForm.elements.namedItem(key).checked = false; });
    root.querySelectorAll('.ext-result').forEach(result => { result.textContent = ''; });
  }
  function syncPeers() {
    const selected = selector.value, peers = livePeers();
    const signature = JSON.stringify(peers.map(p => [p.sessionId, p.name]));
    if (selector.dataset.peers === signature) return;
    selector.dataset.peers = signature;
    selector.replaceChildren(new Option('Choose a live session', ''));
    peers.forEach(p => selector.add(new Option(String(p.name) + ' · ' + p.sessionId, p.sessionId)));
    if (peers.some(p => p.sessionId === selected)) selector.value = selected;
    else { clearSession(); sessionNotice.textContent = 'No session selected. Session actions are disabled.'; }
    controls();
  }
  const states = new Set(['ready','disabled','unavailable','unknown','running','stalled','error','ok','verified','failed','completed','accepted','blocked']);
  const stateText = value => states.has(value) ? value : 'unknown';
  function controls() {
    form.querySelector('fieldset').disabled = busy || !loaded;
    root.querySelector('#extRefresh').disabled = busy;
    selector.disabled = busy;
    sessionForm.querySelector('fieldset').disabled = busy || !loaded || !knownSession() || !sessionLoaded;
    root.querySelectorAll('[data-ext-operation]').forEach(action => {
      action.querySelector('fieldset').disabled = busy || !loaded || !sessionLoaded || !knownSession() ||
        enabled[action.dataset.extFeature] !== true || sessionEnabled[action.dataset.extFeature] !== true ||
        operations.get(action.dataset.extOperation) !== action.dataset.extFeature || action.dataset.extOperation === 'grade.record';
    });
  }
  async function request(path, body) {
    const response = await fetch('/api/extensions/' + path, {
      method: body === undefined ? 'GET' : 'POST', credentials: 'same-origin',
      headers: { 'x-agent-bridge':'1', 'content-type':'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(30000)
    });
    if (!response.ok) throw new Error('HTTP ' + response.status);
    return response.json();
  }
  function settings(value) {
    if (!value || !value.enabled || keys.some(key => typeof value.enabled[key] !== 'boolean')) throw new Error('Invalid settings response');
    enabled = Object.fromEntries(keys.map(key => [key, value.enabled[key]]));
    keys.forEach(key => { form.elements.namedItem(key).checked = enabled[key]; });
    loaded = true;
  }
  async function status() {
    const value = await request('status');
    operations = new Map((value && Array.isArray(value.operations) ? value.operations : []).map(op => [op.operation, op.feature]));
    root.querySelectorAll('[data-ext-status]').forEach(label => {
      const key = label.dataset.extStatus;
      const available = value && Array.isArray(value.operations) && value.operations.some(op => op.feature === key);
      label.textContent = ' · ' + (available ? 'Action available; session opt-in required' : 'No dashboard action reported');
    });
  }
  async function loadSession() {
    clearSession();
    if (!knownSession()) { sessionNotice.textContent = 'No session selected. Session actions are disabled.'; controls(); return; }
    const id = selector.value, version = generation;
    sessionNotice.textContent = 'Loading authorization for ' + id + '…'; controls();
    try {
      const value = await request('sessions/' + encodeURIComponent(id));
      if (version !== generation || selector.value !== id || !knownSession()) return;
      if (value.sessionId !== id || !value.enabled || keys.some(key => typeof value.enabled[key] !== 'boolean')) throw new Error('Invalid session');
      sessionEnabled = Object.fromEntries(keys.map(key => [key, value.enabled[key]]));
      keys.forEach(key => { sessionForm.elements.namedItem(key).checked = sessionEnabled[key]; });
      sessionLoaded = true; sessionNotice.textContent = 'Authorization loaded for ' + id + '. Global availability is also required.';
    } catch { if (version === generation) sessionNotice.textContent = 'Session authorization unavailable. Refresh to retry.'; }
    finally { controls(); }
  }
  async function refresh() {
    if (busy) return;
    syncPeers(); clearSession(); operations = new Map(); busy = true; controls(); notice.textContent = 'Loading settings…';
    try {
      settings(await request('settings'));
      notice.textContent = 'Settings loaded.';
      try { await status(); } catch { notice.textContent = 'Settings loaded; status unavailable. Refresh to check again.'; }
    } catch { loaded = false; notice.textContent = 'Settings unavailable. Refresh to try again.'; }
    finally { busy = false; controls(); if (loaded) await loadSession(); }
  }
  root.addEventListener('toggle', () => { if (root.open && !loaded) void refresh(); });
  root.querySelector('#extRefresh').addEventListener('click', () => void refresh());
  selector.addEventListener('change', () => void loadSession());
  // Reuse existing dashboard render updates, never create another poll loop.
  if (typeof render === 'function') {
    const previousRender = render;
    render = function () { previousRender(); syncPeers(); };
  }
  sessionForm.addEventListener('submit', async event => {
    event.preventDefault();
    if (busy || !loaded || !sessionLoaded || !knownSession()) return;
    const id = selector.value, version = generation;
    const patch = { enabled: Object.fromEntries(keys.map(key => [key, sessionForm.elements.namedItem(key).checked])) };
    busy = true; controls(); sessionNotice.textContent = 'Saving authorization for ' + id + '…';
    try {
      const value = await request('sessions/' + encodeURIComponent(id), patch);
      if (version !== generation || !knownSession() || selector.value !== id) return;
      if (value.sessionId !== id || !value.enabled || keys.some(key => typeof value.enabled[key] !== 'boolean')) throw new Error('Invalid session');
      sessionEnabled = Object.fromEntries(keys.map(key => [key, value.enabled[key]]));
      keys.forEach(key => { sessionForm.elements.namedItem(key).checked = sessionEnabled[key]; });
      sessionNotice.textContent = 'Authorization saved for ' + id + '.';
    } catch { clearSession(); sessionNotice.textContent = 'Save outcome unknown. Refresh session authorization before any action.'; }
    finally { busy = false; controls(); }
  });
  form.addEventListener('submit', async event => {
    event.preventDefault(); if (busy || !loaded) return;
    const patch = { enabled: Object.fromEntries(keys.map(key => [key, form.elements.namedItem(key).checked])) };
    busy = true; controls(); notice.textContent = 'Saving settings…';
    try { settings(await request('settings', patch)); notice.textContent = 'Settings saved.'; }
    catch { loaded = false; notice.textContent = 'Save outcome unknown. Refresh before making further changes.'; }
    finally { busy = false; controls(); }
  });
  root.querySelectorAll('[data-ext-operation]').forEach(action => action.addEventListener('submit', async event => {
    event.preventDefault();
    if (busy || !loaded || !sessionLoaded || !knownSession() || sessionEnabled[action.dataset.extFeature] !== true || enabled[action.dataset.extFeature] !== true || operations.get(action.dataset.extOperation) !== action.dataset.extFeature || action.dataset.extOperation === 'grade.record' || !action.reportValidity()) return;
    const fields = Object.fromEntries(new FormData(action));
    action.querySelectorAll('input[type=number]').forEach(input => { fields[input.name] = Number(input.value); });
    const result = action.querySelector('.ext-result');
    try {
      for (const name of ['files', 'args']) if (name in fields) {
        fields[name] = JSON.parse(fields[name]);
        if (!Array.isArray(fields[name]) || fields[name].some(item => typeof item !== 'string')) throw new Error('Invalid array');
      }
      if (action.dataset.extOperation === 'grade.record') {
        fields.evidence = { root: fields.root, files: fields.files }; delete fields.root; delete fields.files;
      }
    } catch { result.textContent = 'Enter a valid JSON string array for files or arguments.'; return; }
    const id = selector.value, version = generation;
    busy = true; controls(); result.textContent = 'Submitting…';
    try {
      const value = await request('action', { operation: action.dataset.extOperation, sessionId: id, ...fields });
      if (version !== generation || selector.value !== id || !knownSession()) return;
      const reported = value && (value.status || value.state || (typeof value.allowed === 'boolean' ? (value.allowed ? 'accepted' : 'blocked') : null));
      result.textContent = 'Request returned for ' + id + '. Reported status: ' + stateText(reported) + '. Completion is not independently verified.';
    } catch { result.textContent = 'Action outcome unknown. Check status before retrying.'; }
    finally { busy = false; controls(); }
  }));
  controls();
})();
</script>`;
}
