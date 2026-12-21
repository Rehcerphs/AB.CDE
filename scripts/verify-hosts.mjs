import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const roots = process.argv.slice(2).map(p => resolve(p));
if (roots.length !== 3) throw Error("Supply Codex, Antigravity and DSH package directories");
const version = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).version;
const home = mkdtempSync(join(tmpdir(), "abcde-stdio-"));
const session = "fixture-release-check";
const dir = join(home, "codex", "sessions", "2026", "10", "11");
mkdirSync(dir, { recursive: true });
writeFileSync(join(dir, "rollout-fixture-" + session + ".jsonl"),
  JSON.stringify({ type: "session_meta", payload: { id: session, source: "cli" } }) + "\n");
// Exercise the shipped CLI and assets while the synthetic clients are connected.
// Never print the dashboard bootstrap URL or navigate to an existing server.
async function checkDashboard() {
  const { spawn } = await import('node:child_process');
  const { once } = await import('node:events');
  const { chromium } = await import('playwright');
  const { strict: assert } = await import('node:assert');
  const child = spawn(process.execPath, [join(roots[0], 'dist/cli.mjs'), 'ui', '--port=0', '--no-open'], {
    cwd: home, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'],
    env: { ...process.env, AGENT_BRIDGE_HOME: home, AGENT_BRIDGE_DAEMON: '0', CODEX_HOME: join(home,'codex') }
  });
  const exited = once(child,'exit');
  let browser;
  try {
    const ready = new Promise((resolve,reject)=>{
      const timeout = setTimeout(()=>reject(Error('Isolated CLI startup timed out')),15000);
      child.on('error',reject);
      child.once('exit',()=>{clearTimeout(timeout);reject(Error('Isolated CLI exited early'));});
      child.stdout.on('data',()=>{
        try {
          const info = JSON.parse(readFileSync(join(home,'dashboard.json'),'utf8'));
          const url = new URL(info.url);
          if (info.pid!==child.pid || url.origin!=='http://127.0.0.1:'+info.port) return;
          clearTimeout(timeout); resolve(info.url);
        } catch { /* Ignore unrelated startup output. */ }
      });
    });
    const url = await ready;
    browser = await chromium.launch({executablePath:process.env.AB_BROWSER_BIN});
    const page = await browser.newPage();
    page.setDefaultTimeout(8000);
    await page.goto(url).catch(()=>{throw Error('Could not load isolated dashboard');});
    await page.getByText('Active work',{exact:false}).first().waitFor();
    const snapshot = await page.evaluate(async()=> {
      const state=await (await fetch('/api/state')).json();
      return {version:state.version,confirmed:state.rosterConfirmed,peers:state.peers.map(({agent,name})=>({agent,name}))};
    });
    assert.equal(snapshot.version,version);
    assert.equal(snapshot.confirmed,true);
    const names = {};
    for (const agent of ['codex','antigravity','dsh']){
      const matches=snapshot.peers.filter(p=>p.agent===agent);
      assert.equal(matches.length,1,agent+' fixture registration count');
      names[agent]=matches[0].name;
    }
    assert.equal(snapshot.peers.length,3,'Unexpected peer in isolated home');
    const invoke=async(index,name,args)=>{
      const reply=await clients[index].callTool({name,arguments:args,...(index===0?{_meta:{threadId:session}}:{})});
      assert(!reply.isError,name+' failed');
      return reply.content[0].text;
    };
    const challenge='fixture-'+crypto.randomUUID();
    await invoke(0,'send',{to:names.dsh,message:challenge});
    const inbox=JSON.parse(await invoke(2,'bridge_inbox',{ack:true}));
    assert(inbox.messages.some(m=>m.body===challenge&&m.from.name===names.codex),'Missing Codex challenge');
    await invoke(2,'bridge_send',{to:names.codex,body:'reply-'+challenge});
    assert((await invoke(0,'inbox',{})).includes('reply-'+challenge),'Missing DSH reply');
    console.log('Isolated Codex to DSH and back passed');
    const marker='agy-fixture-'+crypto.randomUUID();
    await invoke(0,'send',{to:names.antigravity,message:marker});
    const received=await invoke(1,'inbox',{});
    const id=/<agent-bridge-message id="([a-f0-9-]+)"/i.exec(received)?.[1];
    assert(id&&received.includes(marker),'Missing Antigravity challenge or message ID');
    await invoke(1,'send',{to:names.codex,message:'reply-'+marker,reply_to:id});
    const response=await invoke(0,'inbox',{});
    assert(response.includes('reply-'+marker)&&response.includes('reply_to="'+id+'"'),'Missing correlated Antigravity reply');
    console.log('Isolated Codex to Antigravity and back with reply_to passed');
    const nav=page.getByRole('navigation',{name:'Main navigation'});
    assert.equal(await nav.locator('a').count(),5);
    for(const width of [320,1024]){
      await page.setViewportSize({width,height:840});
      for(const key of ['agents','messages','context','jobs','settings']){
        await nav.locator('a[href="#/'+key+'"]').click();
        await nav.locator('a[aria-current="page"][href="#/'+key+'"]').waitFor();
        assert(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),key+' overflow at '+width);
      }
    }
    console.log('Packaged CLI, isolated roster and five dashboard sections passed at 320 and 1024 px');
  } finally {
    await browser?.close();
    if(child.exitCode===null && child.signalCode===null)child.kill('SIGINT');
    await exited;
  }
}

const clients = [];
try {
  for (const [index, agent] of ["codex", "antigravity", "dsh"].entries()) {
    const name = agent + "-release-check";
    const args = agent === "dsh" ? ["server.mjs", "--home", home, "--name", name, "--session-id", name] :
      ["dist/server.mjs", "--agent=" + agent];
    const transport = new StdioClientTransport({ cwd: home, command: process.execPath, args: [join(roots[index], args[0]), ...args.slice(1)], stderr: "pipe",
      env: { AGENT_BRIDGE_HOME: home, AGENT_BRIDGE_DAEMON: "0", AGENT_BRIDGE_DASHBOARD: "false",
        AGENT_BRIDGE_NAME: name, CODEX_HOME: join(home, "codex") } });
    const client = new Client({ name: "release-smoke", version });
    clients.push(client);
    await client.connect(transport);
    const tools = (await client.listTools()).tools.map(t => t.name);
    const tool = agent === "dsh" ? "bridge_ping" : "peers";
    if (client.getServerVersion()?.version !== version || !tools.includes(tool)) throw Error(agent + " version or tool mismatch");
    const reply = await client.callTool({ name: tool, arguments: {}, ...(agent === "codex" ? { _meta: { threadId: session } } : {}) });
    if (reply.isError) throw Error(agent + " failed " + tool + " in isolated home " + JSON.stringify(reply.content).slice(0,240));
    console.log(agent, version, tools.length, tool, "passed");
  }
  if(process.env.AB_PACKAGE_BROWSER==="1")await checkDashboard();
} finally {
  for (const client of clients.reverse()) await client.close();
}
