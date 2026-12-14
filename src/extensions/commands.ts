import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdirSync, openSync, closeSync, readFileSync, writeFileSync, fstatSync, readSync } from "node:fs";
import { join, resolve } from "node:path";
import { z } from "zod";
import { startWindowsJobScope } from "../core/windows-job-scope.js";
import { nullLogger } from "../core/logger.js";
import { readExtensionSettings } from "./config.js";
import { sessionExtensionEnabled, type SessionResolver } from "./sessions.js";

export const commandSchema = z.object({ executable: z.string().min(1).max(4096),
  args: z.array(z.string().max(8192)).max(128), cwd: z.string().min(1),
  timeoutMs: z.number().int().min(1).max(3600000).default(120000) }).strict();
export const commandIdSchema = z.object({ id: z.string().uuid() }).strict();
type Receipt = { id: string; sessionId: string; state: "running" | "completed" | "failed" | "timed_out";
  startedAt: number; completedAt?: number; exitCode?: number | null; signal?: string | null; containment: string };
const active = new Map<string, number>();
const key = (home: string, id: string) => `${resolve(home)}:${id}`;

/** No shell, no inherited credentials, and no claim of daemon survival. */
export async function startLongCommand(home: string, input: z.infer<typeof commandSchema>, sessionId: string, resolveSession?: SessionResolver) {
  const settings = readExtensionSettings(home);
  if (!settings.enabled.longCommands) throw new Error("longCommands disabled");
  if (!sessionExtensionEnabled(home, sessionId, "longCommands", resolveSession)) throw new Error("Session not opted in");
  const incarnation = resolveSession!(sessionId);
  if ((active.get(resolve(home)) ?? 0) >= 4) throw new Error("Four extension commands already running");
  const id = randomUUID(), dir = join(home, "extensions", "commands", id);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const receipt: Receipt = { id, sessionId, state: "running", startedAt: Date.now(), containment: "disabled" };
  const save = () => writeFileSync(join(dir, "receipt.json"), JSON.stringify(receipt), { mode: 0o600 });
  const out = openSync(join(dir, "stdout.txt"), "w", 0o600), err = openSync(join(dir, "stderr.txt"), "w", 0o600);
  // The wrapper waits for IPC before spawning. Windows ownership is established before any command code runs.
  const wrapper = `const {spawn}=require('node:child_process');process.once('message',m=>{const c=spawn(m.executable,m.args,{cwd:m.cwd,env:m.env,stdio:['ignore','pipe','pipe'],shell:false,windowsHide:true});let bytes=0;for(const [stream,dest] of [[c.stdout,process.stdout],[c.stderr,process.stderr]])stream.on('data',b=>{bytes+=b.length;if(bytes>16777216){c.kill();process.exit(125);}if(!dest.write(b)){stream.pause();dest.once('drain',()=>stream.resume());}});const t=setTimeout(()=>{process.send({timeout:true});c.kill();setTimeout(()=>process.exit(124),1000);},m.timeoutMs);process.on('disconnect',()=>{c.kill();process.exit(126);});c.on('error',()=>process.exit(127));c.on('close',(code)=>{clearTimeout(t);process.exit(code===null?1:code);});});`;
  const child = spawn(process.execPath, ["-e", wrapper], { stdio: ["ignore", out, err, "ipc"], windowsHide: true,
    env: { SystemRoot: process.env.SystemRoot, PATH: process.env.PATH, TEMP: dir, TMP: dir, HOME: home, USERPROFILE: home } });
  closeSync(out); closeSync(err);
  active.set(resolve(home), (active.get(resolve(home)) ?? 0) + 1);
  active.set(key(home, id), 1);
  let scope: Awaited<ReturnType<typeof startWindowsJobScope>> | undefined;
  let timedOut = false, finalized = false;
  let releaseSetup!: () => void;
  const setupReady = new Promise<void>(yes => { releaseSetup = yes; });
  let timer: NodeJS.Timeout | undefined;
  const done = async (code: number | null, signal: string | null) => {
    if (finalized) return;
    finalized = true; clearTimeout(timer);
    await setupReady;
    if (scope) { try { await scope.cleanup(); } catch { receipt.containment = "cleanup_unknown"; } finally { scope.detach(); } }
    receipt.state = timedOut ? "timed_out" : code === 0 ? "completed" : "failed";
    receipt.completedAt = Date.now(); receipt.exitCode = code; receipt.signal = signal;
    active.delete(key(home, id)); active.set(resolve(home), Math.max(0, (active.get(resolve(home)) ?? 1) - 1));
    save();
  };
  child.once("error", () => { void done(null, null); });
  child.once("exit", (code, signal) => { void done(code, signal); });
  child.on("message", message => { if (typeof message === "object" && message && "timeout" in message) timedOut = true; });
  try {
    if (sessionExtensionEnabled(home, sessionId, "windowsContainment", resolveSession)) {
      if (process.platform !== "win32") throw new Error("Windows containment unavailable on this platform");
      if (!child.pid) throw new Error("Command wrapper did not start");
      scope = await startWindowsJobScope(nullLogger, child.pid);
      receipt.containment = "windows_job_object";
    }
    if (finalized) throw new Error("Command wrapper exited before dispatch");
    if (resolveSession!(sessionId) !== incarnation || !sessionExtensionEnabled(home, sessionId, "longCommands", resolveSession)) throw new Error("Session grant changed before dispatch");
    save();
    timer = setTimeout(() => { timedOut = true; child.kill(); }, input.timeoutMs + 2000);
    child.send({ ...input, env: { SystemRoot: process.env.SystemRoot, PATH: process.env.PATH,
      HOME: home, USERPROFILE: home, TEMP: dir, TMP: dir } });
    return { ...receipt, output: { stdout: join(dir, "stdout.txt"), stderr: join(dir, "stderr.txt") },
      completion: "Read long-command.read; no completion message is sent to other sessions",
      limits: { outputBytes: 16777216, timeoutMs: input.timeoutMs, descendantCleanup: scope ? "Windows job scope" : "Not guaranteed without Windows containment" } };
  } catch (error) { child.kill(); throw error; }
  finally { releaseSetup(); }
}

export function readLongCommand(home: string, id: string, sessionId: string) {
  commandIdSchema.parse({ id });
  const dir = join(home, "extensions", "commands", id);
  const receipt = JSON.parse(readFileSync(join(dir, "receipt.json"), "utf8")) as Receipt;
  if (receipt.sessionId !== sessionId) throw new Error("Command belongs to another session");
  return { ...receipt, state: receipt.state === "running" && !active.has(key(home, id)) ? "unknown_after_restart" : receipt.state,
    // Read a bounded tail; output on disk is not truncated.
    stdout: readTail(join(dir, "stdout.txt")), stderr: readTail(join(dir, "stderr.txt")) };
}

function readTail(path: string) {
  const fd = openSync(path, "r");
  try { const size = fstatSync(fd).size, length = Math.min(size, 65536), buffer = Buffer.alloc(length);
    readSync(fd, buffer, 0, length, size - length); return { text: buffer.toString("utf8"), truncated: size > length, bytes: size };
  } finally { closeSync(fd); }
}
