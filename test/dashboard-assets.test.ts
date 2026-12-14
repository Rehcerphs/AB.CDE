import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it } from "vitest";
import { readDashboardAsset } from "../src/cli/dashboard-assets.js";
import { startUi } from "../src/cli/ui.js";
import { nullLogger } from "../src/core/logger.js";
import { makeEnv, type TestEnv } from "./helpers.js";

let env: TestEnv | undefined;
const roots: string[] = [];
afterEach(async () => { await env?.cleanup(); env = undefined; for (const root of roots.splice(0)) rmSync(root,{recursive:true,force:true}); });
it("serves only allowed built assets within the fixed root", () => {
 const root=mkdtempSync(join(tmpdir(),"bridge-assets-"));roots.push(root);
 mkdirSync(join(root,"web"));writeFileSync(join(root,"index.html"),"<h1>Workspace</h1>");writeFileSync(join(root,"web","app.js"),"export{}");writeFileSync(join(root,"secret.json"),"private");
 expect(readDashboardAsset("/workspace/",root)?.data.toString()).toContain("Workspace");
 expect(readDashboardAsset("/workspace/web/app.js",root)?.type).toContain("javascript");
 for(const path of ["/workspace/../outside.txt","/workspace/%2e%2e%2foutside.txt","/workspace/secret.json","/workspace/%00","/workspace/%"]) expect(readDashboardAsset(path,root)).toBeNull();
});
it("keeps Expo assets and Context behind the existing dashboard authentication", async () => {
 env=makeEnv();const owner=env.node("context-owner");await owner.setSessionId("native-context-owner");await owner.start();
 const assets=join(env.home,"dashboard");mkdirSync(assets);writeFileSync(join(assets,"index.html"),"<!doctype html><title>Expo workspace</title>");writeFileSync(join(assets,"app.js"),"/* static asset */");
 const ui=await startUi({home:env.home,pipe:env.pipe,port:0,secret:"e".repeat(48),log:nullLogger,dashboardAssets:assets,models:async()=>[],usage:async()=>[]});
 const base=`http://127.0.0.1:${ui.port}`;
 try {
  const denied=await fetch(base+"/workspace/app.js");expect(denied.status).toBe(403);expect(await denied.text()).toContain("Copy dashboard command");
  const login=await fetch(ui.url,{redirect:"manual"});const cookie=login.headers.get("set-cookie")!.split(";")[0]!;
  const headers={cookie};const page=await fetch(base+"/",{headers});expect(await page.text()).toContain("Expo workspace");
  expect(await (await fetch(base+"/workspace/app.js",{headers})).text()).toBe("/* static asset */");
  expect((await fetch(base+"/api/extensions/context")).status).toBe(403);
  const list=await fetch(base+"/api/extensions/context",{headers});expect(list.status).toBe(200);expect((await list.json()).enabled).toBe(false);
  const original=await fetch(base+"/classic/",{headers});expect(await original.text()).toContain("Session participation");
 } finally {await ui.close();}
});
