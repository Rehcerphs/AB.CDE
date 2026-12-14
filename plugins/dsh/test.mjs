#!/usr/bin/env node
// Offline tests: a fake broker on a private endpoint, the real client, the real CLI and the real
// MCP server. Nothing here touches the machine's bridge home, keys or the dashboard port.
import { spawn } from "node:child_process"
import { createHash } from "node:crypto"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { createServer } from "node:net"
import { createInterface } from "node:readline"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { BridgeClient } from "./client.mjs"
import { BridgeError, FrameDecoder, PROTOCOL_VERSION, WINDOWS_PIPE_PREFIX, encodeFrame, resolvePipePath } from "./protocol.mjs"

const HERE = dirname(fileURLToPath(import.meta.url))
const NL = String.fromCharCode(10)
let failures = 0
let passed = 0

function check(name, condition, detail) {
  if (condition) {
    passed++
    process.stdout.write("ok " + passed + " - " + name + NL)
    return
  }
  failures++
  process.stdout.write("not ok " + (passed + failures) + " - " + name + (detail ? " :: " + String(detail).slice(0, 300) : "") + NL)
}

function eq(name, actual, expected) {
  check(name, JSON.stringify(actual) === JSON.stringify(expected), "expected " + JSON.stringify(expected) + " got " + JSON.stringify(actual))
}

class FakeBroker {
  constructor({ pipe, token }) {
    this.pipe = pipe
    this.token = token
    this.clients = 0
    this.registered = new Map()
    this.mailboxes = new Map()
    this.delivered = []
    this.accepted = 0
    this.sockets = new Set()
    this.server = createServer((socket) => this.onConnection(socket))
  }

  start() {
    return new Promise((resolve, reject) => {
      this.server.once("error", reject)
      this.server.listen(this.pipe, () => resolve(this))
    })
  }

  stop() {
    for (const socket of this.sockets) socket.destroy()
    return new Promise((resolve) => this.server.close(() => resolve()))
  }

  onConnection(socket) {
    this.clients++
    this.sockets.add(socket)
    socket.on("close", () => this.sockets.delete(socket))
    socket.on("error", () => {})
    const decoder = new FrameDecoder()
    socket.on("data", (chunk) => {
      let frames
      try {
        frames = decoder.push(chunk.toString("utf8"))
      } catch (error) {
        socket.destroy()
        return
      }
      for (const frame of frames) this.onFrame(socket, frame)
    })
  }

  reply(socket, id, result) {
    socket.write(encodeFrame({ t: "res", id, ok: true, result }))
  }

  fail(socket, id, code, message) {
    socket.write(encodeFrame({ t: "res", id, ok: false, error: { code, message } }))
  }

  nameOf(socket) {
    for (const [name, peer] of this.registered) if (peer.socket === socket) return name
    return null
  }

  onFrame(socket, frame) {
    if (!frame || frame.t !== "req") return
    const { id, op, args } = frame
    if (op === "hello" || op === "auth") {
      if (args.token !== this.token) return this.fail(socket, id, "unauthorized", "bad token")
      if (args.protocol !== PROTOCOL_VERSION) return this.fail(socket, id, "protocol_mismatch", "protocol " + args.protocol)
      const peer = args.peer ?? { id: "anon", name: "anonymous", agent: "other" }
      const older = this.registered.get(peer.name)
      if (older && older.socket !== socket) {
        older.socket.write(encodeFrame({ t: "evt", ev: "replaced", data: { by: peer.name } }))
        older.socket.destroy()
      }
      this.accepted++
      this.registered.set(peer.name, { ...peer, socket })
      this.mailboxes.set(peer.name, this.mailboxes.get(peer.name) ?? [])
      if (op === "auth") return this.reply(socket, id, { brokerPid: process.pid })
      return this.reply(socket, id, {
        brokerPid: process.pid,
        brokerVersion: "0.33.1",
        name: peer.name,
        peers: this.peers(),
        sessionId: peer.sessionId ?? null,
      })
    }
    const from = this.nameOf(socket)
    if (!from) return this.fail(socket, id, "not_registered", "hello first")
    if (op === "peers") return this.reply(socket, id, this.peers())
    if (op === "ping") return this.reply(socket, id, { brokerPid: process.pid, protocol: PROTOCOL_VERSION, brokerVersion: "0.33.1" })
    if (op === "send") {
      if (!args.to) return this.fail(socket, id, "bad_request", "to is required")
      if (args.to !== "*" && !this.registered.has(args.to) && args.to !== "offline-peer") {
        return this.fail(socket, id, "unknown_target", "no peer named " + args.to)
      }
      const message = {
        id: "msg-" + (this.delivered.length + 1),
        from: { id: "peer-" + from, name: from, agent: "dsh" },
        to: args.to,
        recipient: args.to,
        conversationId: "conv-1",
        replyTo: null,
        hop: 0,
        body: args.body,
        createdAt: Date.now(),
        readAt: null,
      }
      this.delivered.push(message)
      const live = this.registered.has(args.to)
      if (live) {
        const box = this.mailboxes.get(args.to) ?? []
        box.push(message)
        this.mailboxes.set(args.to, box)
      }
      return this.reply(socket, id, {
        messages: [message],
        deliveredTo: live ? [args.to] : [],
        queuedFor: live ? [] : [args.to],
        storage: { id: message.id, state: "stored", receipts: [] },
      })
    }
    if (op === "pending") {
      const box = this.mailboxes.get(from) ?? []
      return this.reply(socket, id, box.slice(0, args.limit ?? 20))
    }
    if (op === "ack") {
      const box = this.mailboxes.get(from) ?? []
      let acked = 0
      for (const message of box) {
        if (args.ids.includes(message.id) && message.readAt === null) {
          message.readAt = Date.now()
          acked++
        }
      }
      this.mailboxes.set(from, box.filter((message) => message.readAt === null))
      return this.reply(socket, id, { acked })
    }
    return this.fail(socket, id, "bad_request", "unsupported op " + op)
  }

  peers() {
    return [...this.registered.values()].map((peer) => ({ id: peer.id, name: peer.name, agent: peer.agent, cwd: peer.cwd }))
  }
}

function runNode(args, { env, input } = {}) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, args, { env: { ...process.env, ...env }, cwd: HERE })
    let stdout = ""
    let stderr = ""
    child.stdout.on("data", (chunk) => (stdout += chunk.toString("utf8")))
    child.stderr.on("data", (chunk) => (stderr += chunk.toString("utf8")))
    child.on("close", (code) => resolve({ code, stdout, stderr }))
    if (input !== undefined) child.stdin.end(input)
  })
}

async function main() {
  const dir = mkdtempSync(join(tmpdir(), "ab-dsh-test-"))
  const tokenFile = join(dir, "token")
  const token = "test-token-" + Math.random().toString(16).slice(2)
  writeFileSync(tokenFile, token + NL)
  const pipe = process.platform === "win32"
    ? WINDOWS_PIPE_PREFIX + "agent-bridge-dsh-test-" + process.pid + "-" + Math.random().toString(16).slice(2, 8)
    : join(dir, "bridge.sock")
  const broker = new FakeBroker({ pipe, token })
  await broker.start()

  try {
    const home = "C:/Users/example/.agent-bridge"
    const hash = createHash("sha256").update(home.toLowerCase()).digest("hex").slice(0, 12)
    eq("endpoint derivation matches the fork", resolvePipePath(home, "win32"), WINDOWS_PIPE_PREFIX + "agent-bridge-" + hash + "-p2")
    check("posix endpoint is the socket file with -p2", resolvePipePath("/home/u/.agent-bridge", "linux") === "/home/u/.agent-bridge/bridge-p2.sock")
    check("encodeFrame is newline delimited", encodeFrame({ t: "res", id: 1, ok: true, result: {} }).endsWith(NL))

    const decoder = new FrameDecoder()
    eq("FrameDecoder splits complete lines only", decoder.push('{"a":1}' + NL + '{"b":2}' + NL + '{"c":3}'), [{ a: 1 }, { b: 2 }])
    eq("FrameDecoder keeps the partial line", decoder.buffer, '{"c":3}')

    const identity = { name: "dsh-test", sessionId: "session-test-1", cwd: HERE, workspace: HERE, title: "test", agent: "dsh" }
    const client = new BridgeClient({ pipe, token, identity })
    const hello = await client.connect()
    eq("hello registers the session name", hello.name, "dsh-test")
    eq("hello ran once", broker.accepted, 1)
    eq("broker received the native session id", broker.registered.get("dsh-test").sessionId, "session-test-1")
    eq("peer is announced as agent dsh", broker.registered.get("dsh-test").agent, "dsh")
    eq("peer announces no auto wake", broker.registered.get("dsh-test").autoWake, false)

    const sendResult = await client.send({ to: identity.name, body: "hello from the client" })
    eq("send reports delivery", sendResult.deliveredTo, ["dsh-test"])
    eq("send is stored under a storage id", sendResult.storage.state, "stored")

    const inbox = await client.inbox({ limit: 10 })
    eq("inbox returns the unread message", inbox.length, 1)
    eq("inbox body is intact", inbox[0].body, "hello from the client")

    eq("ack marks one message read", (await client.ack([inbox[0].id])).acked, 1)
    eq("ack empties the inbox", (await client.inbox()).length, 0)

    eq("an offline recipient is queued, not delivered", (await client.send({ to: "offline-peer", body: "waiting" })).queuedFor, ["offline-peer"])

    let unknownTarget = null
    try {
      await client.send({ to: "nobody", body: "x" })
    } catch (error) {
      unknownTarget = error
    }
    check("broker error maps to BridgeError with its code", unknownTarget instanceof BridgeError && unknownTarget.code === "unknown_target", String(unknownTarget))
    client.close()

    let badToken = null
    const rejected = new BridgeClient({ pipe, token: "wrong", identity })
    try {
      await rejected.connect()
    } catch (error) {
      badToken = error
    } finally {
      rejected.close()
    }
    check("a wrong token is refused as unauthorized", badToken?.code === "unauthorized", String(badToken))

    let refused = null
    const nobodyHome = new BridgeClient({ pipe, token: "x", identity, connectTimeoutMs: 500 })
    try {
      await nobodyHome.connect()
    } catch (error) {
      refused = error
    } finally {
      nobodyHome.close()
    }
    check("a missing broker fails the call instead of retrying", Boolean(refused), String(refused))

    const env = { AGENT_BRIDGE_PIPE: pipe, AB_DSH_TOKEN_FILE: tokenFile, DSH_SESSION_ID: "session-test-1", DSH_WORKSPACE: HERE }

    const who = await runNode([join(HERE, "cli.mjs"), "whoami"], { env })
    eq("cli whoami exits 0", who.code, 0)
    const cliIdentity = JSON.parse(who.stdout)
    check("cli whoami derives a dsh identity", cliIdentity.name.startsWith("dsh-") && cliIdentity.agent === "dsh", who.stdout)

    const cliSend = await runNode([join(HERE, "cli.mjs"), "send", "--to", "dsh-test", "--body", "from the cli"], { env })
    eq("cli send exits 0", cliSend.code, 0)
    check("cli send reports delivery", cliSend.stdout.includes("delivered to dsh-test"), cliSend.stdout + cliSend.stderr)

    const toCli = new BridgeClient({ pipe, token, identity: { ...identity, name: cliIdentity.name } })
    await toCli.connect()
    await toCli.send({ to: cliIdentity.name, body: "for the cli" })
    toCli.close()

    const cliInbox = await runNode([join(HERE, "cli.mjs"), "inbox", "--json", "--ack"], { env })
    eq("cli inbox exits 0", cliInbox.code, 0)
    const cliMessages = JSON.parse(cliInbox.stdout)
    check("cli inbox returns mail addressed to it", cliMessages.length === 1 && cliMessages[0].body === "for the cli", cliInbox.stdout)
    check("cli inbox --ack acknowledges", cliInbox.stderr.includes("acked 1"), cliInbox.stderr)

    const noToken = await runNode([join(HERE, "cli.mjs"), "ping"], { env: { AGENT_BRIDGE_PIPE: pipe } })
    check("cli refuses to run without a token", noToken.code === 1 && noToken.stderr.includes("no token"), noToken.stdout + noToken.stderr)

    const beforeServer = broker.clients
    const mcp = spawn(process.execPath, [join(HERE, "server.mjs"), "--token-file", tokenFile], {
      cwd: HERE, env: { ...process.env, ...env }, stdio: ["pipe", "pipe", "pipe"],
    })
    let mcpStderr = ""
    mcp.stderr.on("data", (chunk) => (mcpStderr += chunk.toString("utf8")))
    const mcpLines = createInterface({ input: mcp.stdout, crlfDelay: Infinity })
    const waiting = []
    const responses = new Map()
    mcpLines.on("line", (line) => {
      let response
      try {
        response = JSON.parse(line)
      } catch {
        return
      }
      responses.set(response.id, response)
      for (const wake of waiting.splice(0)) wake()
    })
    const ask = (payload) => new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("mcp timeout for " + payload.method + " " + mcpStderr)), 10000)
      const tick = () => {
        if (responses.has(payload.id)) {
          clearTimeout(timer)
          resolve(responses.get(payload.id))
        } else waiting.push(tick)
      }
      mcp.stdin.write(JSON.stringify(payload) + NL)
      tick()
    })

    const init = await ask({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "test", version: "0" } } })
    eq("mcp initialize answers", init.result?.serverInfo?.name, "ab.cde")
    check("mcp reports the dsh bridge identity", String(init.result?.serverInfo?.bridgeIdentity).startsWith("dsh-"), JSON.stringify(init.result?.serverInfo))
    const list = await ask({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} })
    eq("mcp exposes four bridge tools", list.result.tools.map((tool) => tool.name).sort(), ["bridge_inbox", "bridge_peers", "bridge_ping", "bridge_send"])
    eq("mcp made no connection before the first tool call", broker.clients, beforeServer)

    const inline = await ask({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "bridge_send", arguments: { to: "dsh-test", body: "from mcp" } } })
    check("mcp bridge_send succeeds", !inline.result.isError && inline.result.content[0].text.includes("deliveredTo"), JSON.stringify(inline).slice(0, 400))
    eq("mcp connected on first tool use only", broker.clients, beforeServer + 1)

    const beforeRetire = broker.clients
    await toCli.connect()
    await toCli.send({ to: cliIdentity.name, body: "for mcp" })
    toCli.close()
    eq("a same-name peer replaced the mcp connection", broker.clients, beforeRetire + 1)

    const inboxTool = await ask({ jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "bridge_inbox", arguments: { limit: 5, ack: true } } })
    const inboxPayload = inboxTool.result?.content?.[0]?.text ?? ""
    check("mcp bridge_inbox returns and acks", !inboxTool.result.isError && inboxPayload.includes("for mcp") && inboxPayload.includes('"acked": 1'), inboxPayload)
    eq("mcp reconnected after being retired", broker.clients, beforeRetire + 2)

    const peersTool = await ask({ jsonrpc: "2.0", id: 5, method: "tools/call", params: { name: "bridge_peers", arguments: {} } })
    check("mcp bridge_peers lists the dsh peer", !peersTool.result.isError && peersTool.result.content[0].text.includes("dsh-test"), JSON.stringify(peersTool).slice(0, 300))

    mcp.stdin.end()
    await new Promise((resolve) => mcp.on("close", resolve))
  } finally {
    await broker.stop()
    rmSync(dir, { recursive: true, force: true })
  }

  process.stdout.write(NL + passed + " passed, " + failures + " failed" + NL)
  process.exit(failures === 0 ? 0 : 1)
}

main().catch((error) => {
  process.stdout.write("fatal: " + (error?.stack ?? String(error)) + NL)
  process.exit(1)
})
