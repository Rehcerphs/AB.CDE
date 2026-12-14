#!/usr/bin/env node
// One-shot Agent Bridge calls from a DSH session. Each run connects, performs one operation,
// disconnects. Nothing is sent, queued, woken or polled unless this command is run.
import { readFileSync } from "node:fs"
import { BridgeClient } from "./client.mjs"
import { defaultHome, resolveIdentity } from "./identity.mjs"
import { pathToFileURL } from "node:url"
import { resolvePipePath } from "./protocol.mjs"

const TOKEN_FILE_NAME = "token"

function usage() {
  return [
    "usage: node cli.mjs <command> [options]",
    "",
    "commands:",
    "  whoami                      show this session's derived bridge identity",
    "  ping                        ask the broker for its pid and protocol",
    "  peers                       list connected peers",
    "  send --to NAME --body TEXT  send one message (options: --dedupe-key K, --json)",
    "  inbox [--limit N] [--ack]   read unread mail (--ack marks them read, --json for raw)",
    "  ack --ids A,B               mark messages read",
    "",
    "token (required, never read implicitly from ~/.agent-bridge):",
    "  --token-file PATH | --home DIR (uses DIR/token) | AB_DSH_TOKEN_FILE",
    "",
    "other options: --name NAME --session-id ID --pipe PATH --timeout-ms N --json",
  ].join(String.fromCharCode(10))
}

function parse(argv) {
  const out = { _: [] }
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (!arg.startsWith("--")) {
      out._.push(arg)
      continue
    }
    const key = arg.slice(2)
    if (key === "json" || key === "ack") out[key] = true
    else {
      const value = argv[i + 1]
      if (value === undefined || value.startsWith("--")) throw new Error("missing value for --" + key)
      out[key] = value
      i++
    }
  }
  return out
}

function resolveToken(opts, env) {
  if (opts["token-file"]) return readFileSync(opts["token-file"], "utf8").trim()
  if (env.AB_DSH_TOKEN_FILE) return readFileSync(env.AB_DSH_TOKEN_FILE, "utf8").trim()
  if (opts.home) return readFileSync(opts.home.replace(/[\\/]+$/, "") + "/" + TOKEN_FILE_NAME, "utf8").trim()
  throw new Error(
    "no token: pass --token-file, set AB_DSH_TOKEN_FILE, or pass --home. " +
      "This client never reads the default bridge keys on its own.",
  )
}

function formatMessage(message) {
  const when = new Date(message.createdAt).toISOString()
  return "[" + message.id + "] " + when + " " + message.from.name + " -> " + message.recipient + String.fromCharCode(10) + message.body
}

async function main(argv, env) {
  const opts = parse(argv)
  const command = opts._[0]
  if (!command || command === "help" || command === "--help") {
    process.stdout.write(usage() + String.fromCharCode(10))
    return 0
  }
  const identity = resolveIdentity(env, process.cwd(), {
    name: opts.name,
    sessionId: opts["session-id"],
  })
  if (command === "whoami") {
    process.stdout.write(JSON.stringify(identity, null, 2) + String.fromCharCode(10))
    return 0
  }
  const home = opts.home
    ? opts.home.replace(/[\\/]+$/, "")
    : env.AGENT_BRIDGE_HOME && env.AGENT_BRIDGE_HOME.trim()
      ? env.AGENT_BRIDGE_HOME.trim()
      : null
  let pipe = opts.pipe || env.AGENT_BRIDGE_PIPE || (home ? resolvePipePath(home) : null)
  if (!pipe) {
    // Without a home or an explicit pipe the standard endpoint is derived from the default home.
    pipe = resolvePipePath(defaultHome())
  }
  const token = resolveToken(opts, env)
  const client = new BridgeClient({
    pipe,
    token,
    identity,
    timeoutMs: opts["timeout-ms"] ? Number(opts["timeout-ms"]) : undefined,
  })
  try {
    await client.connect()
    if (command === "ping") {
      const result = await client.ping()
      process.stdout.write((opts.json ? JSON.stringify(result, null, 2) : "broker pid " + result.brokerPid + " protocol " + result.protocol) + String.fromCharCode(10))
      return 0
    }
    if (command === "peers") {
      const peers = await client.peers()
      if (opts.json) process.stdout.write(JSON.stringify(peers, null, 2) + String.fromCharCode(10))
      else {
        const me = client.hello?.name ?? identity.name
        const lines = peers.map((peer) => peer.name + "  " + peer.agent + (peer.name === me ? "  (this session)" : ""))
        process.stdout.write((lines.length ? lines.join(String.fromCharCode(10)) : "no peers connected") + String.fromCharCode(10))
      }
      return 0
    }
    if (command === "send") {
      if (!opts.to) throw new Error("send needs --to NAME (or --to *)")
      if (opts.body === undefined) throw new Error("send needs --body TEXT")
      const result = await client.send({ to: opts.to, body: opts.body, dedupeKey: opts["dedupe-key"] })
      if (opts.json) process.stdout.write(JSON.stringify(result, null, 2) + String.fromCharCode(10))
      else {
        const parts = []
        if (result.deliveredTo?.length) parts.push("delivered to " + result.deliveredTo.join(", "))
        if (result.queuedFor?.length) parts.push("queued for " + result.queuedFor.join(", "))
        if (result.storage) parts.push("stored " + result.storage.id + " (" + result.storage.state + ")")
        process.stdout.write((parts.join("; ") || "sent") + String.fromCharCode(10))
      }
      return 0
    }
    if (command === "inbox") {
      const messages = await client.inbox({ limit: opts.limit ? Number(opts.limit) : 20 })
      if (opts.json) process.stdout.write(JSON.stringify(messages, null, 2) + String.fromCharCode(10))
      else process.stdout.write((messages.length ? messages.map(formatMessage).join(String.fromCharCode(10, 10)) : "no unread mail") + String.fromCharCode(10))
      if (opts.ack && messages.length) {
        const acked = await client.ack(messages.map((message) => message.id))
        process.stderr.write("acked " + acked.acked + String.fromCharCode(10))
      }
      return 0
    }
    if (command === "ack") {
      const ids = String(opts.ids || "").split(",").map((id) => id.trim()).filter(Boolean)
      if (!ids.length) throw new Error("ack needs --ids A,B")
      const result = await client.ack(ids)
      process.stdout.write("acked " + result.acked + String.fromCharCode(10))
      return 0
    }
    throw new Error("unknown command: " + command)
  } finally {
    client.close()
  }
}

const isMain = Boolean(process.argv[1]) && import.meta.url === pathToFileURL(process.argv[1]).href
if (isMain) {
  main(process.argv.slice(2), process.env).then(
    (code) => process.exit(code),
    (error) => {
      const code = error?.code ?? "error"
      process.stderr.write(code + ": " + (error?.message ?? String(error)) + String.fromCharCode(10))
      process.exit(1)
    },
  )
}

export { main, parse, resolveToken }
