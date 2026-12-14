import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { cpSync, mkdirSync, readFileSync, writeFileSync, readdirSync, existsSync } from "node:fs";
import { collectNotices, renderNotices } from "./third-party-notices.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
export const dashboardOutput = join(root, "node_modules", ".cache", "dashboard-web");
export function buildDashboard(destinations = []) {
  const app = join(root, "apps", "dashboard"), require = createRequire(join(app, "package.json"));
  const cli = join(dirname(require.resolve("expo/package.json")), "bin", "cli");
  const result = spawnSync(process.execPath, [cli, "export", "--platform", "web", "--source-maps", "--output-dir", dashboardOutput], {
    cwd: app, stdio: "inherit", windowsHide: true,
    env: { ...process.env, CI: "1", EXPO_NO_TELEMETRY: "1", EXPO_OFFLINE: "1" },
  });
  if (result.error || result.status !== 0) throw new Error("Expo dashboard export failed");
  const inputs = [];
  function maps(dir) {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const file = join(dir, entry.name);
      if (entry.isDirectory()) maps(file);
      else if (entry.name.endsWith(".js.map")) for (const source of JSON.parse(readFileSync(file, "utf8")).sources ?? []) {
        const normalized = source.replaceAll("\\", "/");
        const at = normalized.indexOf("node_modules/");
        if (at >= 0) { const relative = normalized.slice(at); if (existsSync(join(root, relative))) inputs.push(relative); }
      }
    }
  }
  maps(dashboardOutput);
  // Its source header explicitly refers to the React Native repository-root MIT license.
  const notices = renderNotices(collectNotices(inputs, { "@react-native/js-polyfills": "node_modules/react-native/LICENSE", "@react-native/normalize-colors": "node_modules/react-native/LICENSE" })) + "\n\n## Chat bubble adaptation — George Fean, MIT\n\n" + readFileSync(join(app, "LICENSE.chat-bubble"), "utf8") + "\n\n## Harness logos — LobeHub, MIT\n\n" + readFileSync(join(app, "src/brand/LICENSE"), "utf8");
  writeFileSync(join(dashboardOutput, "THIRD_PARTY_NOTICES.txt"), notices);
  for (const destination of destinations) { mkdirSync(destination, { recursive: true }); cpSync(dashboardOutput, destination, { recursive: true, filter: source => !source.endsWith(".map") }); }
  return dashboardOutput;
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) buildDashboard();
