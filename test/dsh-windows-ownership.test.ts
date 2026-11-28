import { spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { expect, it } from "vitest";
import { startWindowsJobScope, type WindowsJobScope } from "../src/core/windows-job-scope.js";
import { nullLogger } from "../src/core/logger.js";

// No DSH/model/provider is started. All processes are new disposable Node fixtures.
const leaf = "setTimeout(()=>process.exit(0),20000)";
const middle = `const{spawn}=require('node:child_process');const c=spawn(process.execPath,['-e',${JSON.stringify(leaf)}],{stdio:'ignore',windowsHide:true});process.send({child:process.pid,grandchild:c.pid});setTimeout(()=>process.exit(0),20000);`;
const runner = `process.once('message',()=>{const{spawn}=require('node:child_process');const c=spawn(process.execPath,['-e',${JSON.stringify(middle)}],{stdio:['ignore','ignore','ignore','ipc'],windowsHide:true});c.once('message',m=>process.send(m));});setTimeout(()=>process.exit(0),20000);`;
const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };
async function stop(child: ChildProcess) {
  if (child.exitCode !== null || child.signalCode !== null) return;
  const closed = once(child, "close"); child.kill(); await closed;
}

it.skipIf(process.platform !== "win32").each(["normal", "parent-loss"])("contains a fresh worker tree (%s) and leaves an unrelated sibling alive", async mode => {
  const owner = spawn(process.execPath, ["-e", runner], { stdio: ["ignore", "ignore", "ignore", "ipc"], windowsHide: true });
  const sibling = spawn(process.execPath, ["-e", leaf], { stdio: "ignore", windowsHide: true });
  let scope: WindowsJobScope | undefined;
  try {
    // The target cannot spawn anything before the retained ownership handshake.
    scope = await startWindowsJobScope(nullLogger, owner.pid!);
    const message = once(owner, "message"); owner.send("start");
    const [ids] = await message as [{ child: number; grandchild: number }];
    expect(alive(ids.child) && alive(ids.grandchild)).toBe(true);
    if (mode === "parent-loss") await stop(owner);
    const proof = await scope.cleanup();
    expect(proof.remaining).toEqual([]);
    // Live-parent cleanup proves explicit membership-based termination. After
    // parent loss Windows may already have stopped descendants; an empty
    // stopped list must not be misreported as an active termination by us.
    if (mode === "normal") expect(proof.stopped).toEqual(expect.arrayContaining([ids.child, ids.grandchild]));
    await expect.poll(() => !alive(ids.child) && !alive(ids.grandchild), { timeout: 5000 }).toBe(true);
    expect(alive(sibling.pid!)).toBe(true);
  } finally {
    if (scope) { try { await scope.cleanup(); } finally { scope.detach(); } }
    await stop(owner); await stop(sibling);
  }
}, 25000);
