// One explicit connection to the running Agent Bridge broker. No reconnect loop, no timers
// beyond a per-request deadline, no wake and no polling: every call is caller-initiated.
import { connect } from "node:net"
import {
  BridgeError, CONNECT_TIMEOUT_MS, FrameDecoder, PROTOCOL_VERSION, REQUEST_TIMEOUT_MS, encodeFrame,
} from "./protocol.mjs"
import { peerPayload } from "./identity.mjs"

export class BridgeClient {
  constructor({ pipe, token, identity, timeoutMs = REQUEST_TIMEOUT_MS, connectTimeoutMs = CONNECT_TIMEOUT_MS }) {
    if (!pipe) throw new Error("pipe is required")
    if (!token) throw new Error("token is required: the bridge refuses an unauthenticated connection")
    if (!identity) throw new Error("identity is required")
    this.pipe = pipe
    this.token = token
    this.identity = identity
    this.timeoutMs = timeoutMs
    this.connectTimeoutMs = connectTimeoutMs
    this.socket = null
    this.nextId = 1
    this.pending = new Map()
    this.decoder = new FrameDecoder()
    this.closed = false
    this.hello = null
    this.events = []
  }

  connect() {
    if (this.socket) return Promise.resolve(this.hello)
    // A closed client can be opened again: the loopback bridge allows one fresh handshake per connection.
    this.closed = false
    this.decoder = new FrameDecoder()
    return new Promise((resolve, reject) => {
      const socket = connect(this.pipe)
      this.socket = socket
      const timer = setTimeout(() => {
        reject(new BridgeError("timeout", "connection to the broker timed out"))
        socket.destroy()
      }, this.connectTimeoutMs)
      socket.setNoDelay?.(true)
      socket.once("connect", () => {
        clearTimeout(timer)
        socket.removeListener("error", reject)
        socket.on("error", (error) => this.#failAll(error))
        socket.on("close", () => {
          this.closed = true
          this.#failAll(new BridgeError("internal", "connection to the broker closed"))
        })
        socket.on("data", (chunk) => this.#onData(chunk))
        this.request("hello", {
          protocol: PROTOCOL_VERSION,
          token: this.token,
          peer: peerPayload(this.identity),
          canHost: false,
        }).then((result) => {
          this.hello = result
          resolve(result)
        }, reject)
      })
      socket.once("error", (error) => {
        clearTimeout(timer)
        reject(error)
      })
    })
  }

  #onData(chunk) {
    let frames
    try {
      frames = this.decoder.push(chunk.toString("utf8"))
    } catch (error) {
      this.#failAll(error)
      this.socket?.destroy()
      return
    }
    for (const frame of frames) {
      if (frame.t === "res") {
        const entry = this.pending.get(frame.id)
        if (!entry) continue
        this.pending.delete(frame.id)
        clearTimeout(entry.timer)
        if (frame.ok) entry.resolve(frame.result)
        else entry.reject(new BridgeError(frame.error?.code ?? "internal", frame.error?.message ?? "bridge error", frame.error?.details))
      } else if (frame.t === "evt") {
        this.events.push({ event: frame.ev, data: frame.data })
        if (frame.ev === "replaced" || frame.ev === "retired") {
          // The fork retires the older connection when a newer one claims the same name.
          this.#failAll(new BridgeError("internal", "the broker retired this connection: " + frame.ev))
          this.socket?.destroy()
        }
      }
    }
  }

  #failAll(error) {
    for (const [, entry] of this.pending) {
      clearTimeout(entry.timer)
      entry.reject(error)
    }
    this.pending.clear()
  }

  request(op, args = {}, timeoutMs = this.timeoutMs) {
    if (this.closed || !this.socket) return Promise.reject(new BridgeError("internal", "client is not connected"))
    const id = this.nextId++
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id)
        reject(new BridgeError("timeout", op + " timed out after " + timeoutMs + "ms"))
      }, timeoutMs)
      this.pending.set(id, { resolve, reject, timer })
      try {
        this.socket.write(encodeFrame({ t: "req", id, op, args }))
      } catch (error) {
        this.pending.delete(id)
        clearTimeout(timer)
        reject(error)
      }
    })
  }

  send({ to, body, messageId, dedupeKey }) {
    const args = { to, body }
    if (messageId) args.messageId = messageId
    if (dedupeKey) args.dedupeKey = dedupeKey
    return this.request("send", args)
  }

  inbox({ limit = 20 } = {}) {
    return this.request("pending", { limit })
  }

  ack(ids) {
    if (!Array.isArray(ids) || ids.length === 0) throw new Error("ack needs at least one message id")
    return this.request("ack", { ids })
  }

  peers() {
    return this.request("peers", {})
  }

  ping() {
    return this.request("ping", {})
  }

  close() {
    this.closed = true
    this.#failAll(new BridgeError("internal", "client closed"))
    this.socket?.end()
    this.socket?.destroy()
    this.socket = null
  }
}

export async function withClient(options, fn) {
  const client = new BridgeClient(options)
  try {
    const hello = await client.connect()
    return { hello, result: await fn(client, hello) }
  } finally {
    client.close()
  }
}
