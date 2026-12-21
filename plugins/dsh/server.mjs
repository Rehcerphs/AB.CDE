#!/usr/bin/env node
// Minimal MCP stdio server exposing one-call send and inbox over the local Agent Bridge broker.
// It connects lazily on the first bridge_* tool call, never on startup, and never polls.
import { readFileSync } from "node:fs"
import { createInterface } from "node:readline"
import { BridgeClient } from "./client.mjs"
import { defaultHome, resolveIdentity } from "./identity.mjs"
import { resolvePipePath } from "./protocol.mjs"

const SERVER_INFO = { name: "ab.cde", version: "0.34.2" }
const TOKEN_FILE_NAME = "token"

function parseArgv(argv) {
  const out = {}
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (!arg.startsWith("--")) continue
    const key = arg.slice(2)
    const value = argv[i + 1]
    if (value === undefined || value.startsWith("--")) out[key] = true
    else {
      out[key] = value
      i++
    }
  }
  return out
}

const opts = parseArgv(process.argv.slice(2))
const env = process.env
const identity = resolveIdentity(env, process.cwd(), { name: opts.name, sessionId: opts["session-id"] })

function config() {
  const home = opts.home ? String(opts.home).replace(/[\\/]+$/, "") : env.AGENT_BRIDGE_HOME?.trim() || null
  const pipe = opts.pipe || env.AGENT_BRIDGE_PIPE || resolvePipePath(home ?? defaultHome())
  const tokenFile = opts["token-file"] || env.AB_DSH_TOKEN_FILE || (home ? home + "/" + TOKEN_FILE_NAME : null)
  if (!tokenFile) {
    throw new Error(
      "ab.cde is not configured: start it with --token-file PATH (or --home DIR, or set AB_DSH_TOKEN_FILE). " +
        "It never reads the default bridge keys by itself.",
    )
  }
  return { pipe, token: readFileSync(tokenFile, "utf8").trim() }
}

let client = null
let connection = null

async function ensureConnected() {
  // Connects on the first call, and again only if the broker retired this connection (a newer
  // process claimed the same session name). No timers, no polling, no wake.
  if (client && !client.closed) return client
  if (client) client.close()
  const { pipe, token } = config()
  client = new BridgeClient({ pipe, token, identity })
  connection = await client.connect()
  return client
}

function text(value) {
  return { content: [{ type: "text", text: typeof value === "string" ? value : JSON.stringify(value, null, 2) }] }
}

const TOOLS = [
  {
    name: "bridge_send",
    description:
      "Send one message to another agent-bridge peer from this DSH session. " +
      "This is the only action in this server that writes to the bridge; it connects on first use.",
    inputSchema: {
      type: "object",
      properties: {
        to: { type: "string", description: "Peer name, peer id, agent kind (claude, codex, ...) or * for all peers." },
        body: { type: "string", description: "Message body." },
        dedupeKey: { type: "string", description: "Retry-safe key: the same key sends the message once." },
      },
      required: ["to", "body"],
    },
  },
  {
    name: "bridge_inbox",
    description: "Read this session's unread bridge mail. Read-only unless ack is true.",
    inputSchema: {
      type: "object",
      properties: {
        limit: { type: "number", description: "Maximum messages to return (default 20)." },
        ack: { type: "boolean", description: "Mark the returned messages read. Default false." },
      },
    },
  },
  {
    name: "bridge_peers",
    description: "List peers currently connected to the local bridge broker.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "bridge_ping",
    description: "Check whether the local bridge broker answers, without sending mail.",
    inputSchema: { type: "object", properties: {} },
  },
]

async function callTool(name, args) {
  const active = await ensureConnected()
  if (name === "bridge_send") {
    if (!args?.to || typeof args.body !== "string") throw new Error("bridge_send needs to and body")
    const result = await active.send({ to: args.to, body: args.body, dedupeKey: args.dedupeKey })
    return text(result)
  }
  if (name === "bridge_inbox") {
    const messages = await active.inbox({ limit: args?.limit ?? 20 })
    const acked = args?.ack && messages.length ? await active.ack(messages.map((message) => message.id)) : null
    return text({ messages, acked })
  }
  if (name === "bridge_peers") return text(await active.peers())
  if (name === "bridge_ping") return text(await active.ping())
  throw new Error("unknown tool: " + name)
}

async function handle(request) {
  const { id, method, params } = request
  if (method === "initialize") {
    return {
      jsonrpc: "2.0", id,
      result: {
        protocolVersion: params?.protocolVersion ?? "2024-11-05",
        capabilities: { tools: {} },
        serverInfo: { ...SERVER_INFO, bridgeIdentity: identity.name, sessionId: identity.sessionId },
      },
    }
  }
  if (method === "notifications/initialized" || method === "initialized") return null
  if (method === "tools/list") return { jsonrpc: "2.0", id, result: { tools: TOOLS } }
  if (method === "tools/call") {
    try {
      const result = await callTool(params?.name, params?.arguments ?? {})
      return { jsonrpc: "2.0", id, result }
    } catch (error) {
      return {
        jsonrpc: "2.0", id,
        result: { isError: true, content: [{ type: "text", text: (error?.code ? error.code + ": " : "") + (error?.message ?? String(error)) }] },
      }
    }
  }
  if (method === "ping") return { jsonrpc: "2.0", id, result: {} }
  if (id === undefined) return null
  return { jsonrpc: "2.0", id, error: { code: -32601, message: "method not found: " + method } }
}

const lines = createInterface({ input: process.stdin, crlfDelay: Infinity })

lines.on("line", (line) => {
  const trimmed = line.trim()
  if (!trimmed) return
  let request
  try {
    request = JSON.parse(trimmed)
  } catch {
    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "parse error" } }) + String.fromCharCode(10))
    return
  }
  Promise.resolve()
    .then(() => handle(request))
    .then((response) => {
      if (response) process.stdout.write(JSON.stringify(response) + String.fromCharCode(10))
    })
    .catch((error) => {
      if (request?.id !== undefined) {
        process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: request.id, error: { code: -32603, message: String(error?.message ?? error) } }) + String.fromCharCode(10))
      }
    })
})

lines.on("close", () => {
  client?.close()
  process.exit(0)
})
