import { readFileSync } from "node:fs";
import { win32 } from "node:path";

export function antigravityWakeCommand(bin: string, args: string[], platform = process.platform,
  readLauncher = (path: string) => readFileSync(path, "utf8")) {
  if (platform !== "win32" || !/\.(bat|cmd)$/i.test(bin)) return { bin, args };
  const match = /^@echo off\s*\r?\n"([^"\r\n%]+\\language_server\.exe)"[ \t]+agentapi[ \t]+%\*\s*$/i.exec(readLauncher(bin));
  const executable = match?.[1];
  if (!executable || !win32.isAbsolute(executable)) throw new Error("Unsupported Antigravity agentapi launcher");
  return { bin: executable, args: ["agentapi", ...args] };
}
