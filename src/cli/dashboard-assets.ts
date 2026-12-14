import { readFileSync, realpathSync, statSync } from "node:fs";
import { join, resolve, sep } from "node:path";
import { bundleDirectory } from "../core/bundle-directory.js";

const types: Record<string, string> = { html: "text/html; charset=utf-8", js: "text/javascript; charset=utf-8", css: "text/css; charset=utf-8", txt: "text/plain; charset=utf-8", png: "image/png", svg: "image/svg+xml", ico: "image/x-icon", ttf: "font/ttf", woff2: "font/woff2" };
/** Fixed built asset root only. Never expose paths supplied by the browser. */
export function readDashboardAsset(path: string, root = join(bundleDirectory(import.meta.url), "dashboard")) {
  try {
    const relative = path === "/" || path === "/workspace" || path === "/workspace/" ? "index.html" : decodeURIComponent(path.slice("/workspace/".length));
    if (!relative || relative.includes("\\") || relative.includes("\0")) return null;
    const base = realpathSync(root), file = realpathSync(resolve(base, relative));
    if (!file.startsWith(base + sep)) return null;
    const extension = file.split(".").at(-1)!;
    if (!types[extension]) return null;
    const stat = statSync(file);
    if (!stat.isFile() || stat.size > 16 * 1024 * 1024) return null;
    return { data: readFileSync(file), type: types[extension]! };
  } catch { return null; }
}

export function monochromeLegacyPage(html: string, embedded: boolean) {
  const css = `:root,html[data-theme=dark],html[data-theme=light]{--bg:#111;--panel:#191919;--panel-2:#232323;--sunk:#151515;--text:#f3f3f3;--muted:#aaa;--faint:#888;--line:#383838;--accent:#ddd;--accent-soft:#333;--on-accent:#111;--ok:#ddd;--ok-soft:#303030;--warn:#eee;--warn-soft:#333;--bad:#eee;--bad-soft:#333;--busy:#ddd;--busy-soft:#333;color-scheme:dark}body{background:#111!important;color:#eee!important}a{color:#ddd}button,input,select,textarea{color-scheme:dark} ${embedded ? "#side{display:none!important}#app{display:block!important}#main{margin:0!important}" : ""}`;
  return html.replace("</head>", `<style>${css}</style></head>`);
}
