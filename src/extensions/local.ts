import { spawn } from "node:child_process";
import { request } from "node:http";
import { cpus, freemem, totalmem, uptime, platform, arch } from "node:os";
import { join } from "node:path";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { z } from "zod";
import { buildAdvicePrompt, parseAdvice } from "./reasoner-contract.js";

export function hardwareStatus() {
  return { platform: platform(), arch: arch(), logicalCpus: cpus().length, totalMemoryBytes: totalmem(),
    freeMemoryBytes: freemem(), uptimeSeconds: uptime(), gpu: "unknown", temperature: "unknown", observedAt: Date.now() };
}
export const reasonSchema = z.object({ port: z.number().int().min(1024).max(65535),
  prompt: z.string().min(1).max(8192), model: z.string().min(1).max(100),
  evidenceRefs: z.array(z.string().regex(/^[A-Za-z0-9_.:-]{1,160}$/)).max(32).default([]) }).strict();
export async function localAdvice(input: z.infer<typeof reasonSchema>) {
  const payload = JSON.stringify({ model: input.model, prompt: buildAdvicePrompt(input.prompt, input.evidenceRefs),
    stream: false, format: "json", options: { num_predict: 1024 } });
  const text = await new Promise<string>((yes, no) => {
    const req = request({ hostname: "127.0.0.1", port: input.port, path: "/api/generate", method: "POST",
      headers: { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(payload) } }, res => {
      let bytes = 0; const chunks: Buffer[] = [];
      res.on("data", (chunk: Buffer) => { bytes += chunk.length; if (bytes > 65536) req.destroy(new Error("Local response too large")); else chunks.push(chunk); });
      res.on("error", no);
      res.on("end", () => res.statusCode === 200 ? yes(Buffer.concat(chunks).toString("utf8")) : no(new Error("Local reasoner failed")));
    });
    const deadline = setTimeout(() => req.destroy(new Error("Local reasoner timed out")), 5000);
    req.on("close", () => clearTimeout(deadline)); req.on("error", no); req.end(payload);
  });
  try {
    const parsed = z.object({ response: z.string().max(32768) }).parse(JSON.parse(text));
    return { advisory: parseAdvice(parsed.response, input.evidenceRefs), grantsPermissions: false, executesActions: false };
  } catch { throw new Error("Invalid local reasoner response"); }
}

const name = z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/);
export const sealSchema = z.object({ name, value: z.string().min(1).max(4096) }).strict();
export const secretUseSchema = z.object({ name, purpose: z.literal("sha256") }).strict();
/** DPAPI subprocess input is piped, never placed on its command line or returned in an HTTP error. */
async function dpapi(value: string, unseal: boolean): Promise<string> {
  if (process.platform !== "win32") throw new Error("DPAPI requires Windows");
  const script = `$ErrorActionPreference='Stop';Add-Type -AssemblyName System.Security;$v=[Console]::In.ReadToEnd();` +
    (unseal ? `$b=[Security.Cryptography.ProtectedData]::Unprotect([Convert]::FromBase64String($v),$null,[Security.Cryptography.DataProtectionScope]::CurrentUser);[Console]::Write([Convert]::ToBase64String($b))`
      : `$b=[Text.Encoding]::UTF8.GetBytes($v);[Console]::Write([Convert]::ToBase64String([Security.Cryptography.ProtectedData]::Protect($b,$null,[Security.Cryptography.DataProtectionScope]::CurrentUser)))`);
  return new Promise((yes, no) => {
    const child = spawn(join(process.env.SystemRoot ?? "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe"),
      ["-NoProfile", "-NonInteractive", "-EncodedCommand", Buffer.from(script, "utf16le").toString("base64")], { windowsHide: true, stdio: ["pipe", "pipe", "ignore"] });
    let output = ""; const timer = setTimeout(() => { child.kill(); no(new Error("DPAPI timed out")); }, 10000);
    child.stdin.on("error", () => {});
    child.stdout.on("data", (chunk: Buffer) => { output += chunk; if (output.length > 32768) child.kill(); });
    child.on("error", () => { clearTimeout(timer); no(new Error("DPAPI unavailable")); });
    child.on("close", code => { clearTimeout(timer); code === 0 && output.length <= 32768 ? yes(output.trim()) : no(new Error("DPAPI failed")); });
    child.stdin.end(value);
  });
}
export async function sealSecret(home: string, input: z.infer<typeof sealSchema>) {
  const sealed = await dpapi(input.value, false), dir = join(home, "extensions", "secrets");
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  writeFileSync(join(dir, `${input.name}.dpapi`), sealed, { mode: 0o600 });
  return { name: input.name, sealed: true, protection: "DPAPI CurrentUser" };
}
export async function useSecret(home: string, input: z.infer<typeof secretUseSchema>) {
  const plain = Buffer.from(await dpapi(readFileSync(join(home, "extensions", "secrets", `${input.name}.dpapi`), "utf8"), true), "base64");
  try { return { name: input.name, purpose: input.purpose, sha256: createHash("sha256").update(plain).digest("hex") }; }
  finally { plain.fill(0); }
}
