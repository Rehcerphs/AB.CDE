import { FAVICON_HREF, LOGO_SVG } from "./logo.js";

export const UI_RECOVERY_PAGE = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>agent-bridge — Open dashboard</title><link rel="icon" href="${FAVICON_HREF}">
<style>
:root{color-scheme:dark;font-family:"Segoe UI",system-ui,sans-serif;color:#f3f3f3;background:#181818}
body{margin:0;min-height:100vh;display:grid;place-items:center}main{width:min(520px,calc(100% - 80px));margin:24px;padding:28px;border:1px solid #404040;border-radius:16px;background:#242424}
header{display:flex;align-items:center;gap:12px;color:#eee;font-weight:600}header svg{width:32px;height:32px}h1{font-size:24px}p{line-height:1.6;color:#ccc}code{overflow-wrap:anywhere;color:#fff;font-size:13px;user-select:all}
.command{display:flex;align-items:center;justify-content:space-between;gap:12px;border:1px solid #454545;background:#191919;padding:12px;border-radius:8px;margin:8px 0 18px}.label{font-size:12px;color:#aaa;margin:16px 0 4px}button{border:1px solid #626262;border-radius:6px;padding:8px 12px;background:#333;color:#fff;cursor:pointer;font:inherit;font-size:13px;white-space:nowrap}button:hover{background:#454545}button:focus-visible{outline:2px solid white;outline-offset:3px}#copyStatus{min-height:22px;font-size:13px;margin-bottom:0}
</style></head><body><main><header>${LOGO_SVG} agent-bridge</header><h1>Open your dashboard again</h1>
<p>This browser needs dashboard access. Copy either command and run it in the right place.</p>
<p class="label">In your agent session</p><div class="command"><code>/agent-bridge:dashboard</code><button data-command="/agent-bridge:dashboard" aria-label="Copy agent session command">Copy</button></div>
<p class="label">Or in a terminal</p><div class="command"><code>agent-bridge ui</code><button data-command="agent-bridge ui" aria-label="Copy terminal command">Copy</button></div>
<p>Either command opens the current dashboard and automatically restores the browser cookie. You can then refresh this page.</p>
<p id="copyStatus" role="status" aria-live="polite"></p>
</main><script>
for(const button of document.querySelectorAll('[data-command]')) button.addEventListener('click',async()=>{
 button.disabled=true;
 try { await navigator.clipboard.writeText(button.dataset.command); button.textContent='Copied'; document.getElementById('copyStatus').textContent='Command copied. Paste it in the location shown above.'; }
 catch { document.getElementById('copyStatus').textContent='Clipboard unavailable. Select the command above and copy it manually.'; }
 finally { button.disabled=false; }
});
</script></body></html>`;
