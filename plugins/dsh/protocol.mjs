// Agent Bridge wire protocol, reimplemented without dependencies (PROTOCOL_VERSION 2).
// Source of truth: src/core/protocol.ts, src/core/paths.ts, src/core/constants.ts of agent-bridge 0.33.1.
import { createHash } from "node:crypto"

export const APP_NAME = "agent-bridge"
export const PROTOCOL_VERSION = 2
export const MAX_FRAME_BYTES = 4 * 1024 * 1024
export const CONNECT_TIMEOUT_MS = 2000
export const REQUEST_TIMEOUT_MS = 10000

const BS = String.fromCharCode(92)
export const WINDOWS_PIPE_PREFIX = BS + BS + "." + BS + "pipe" + BS
export const SOCKET_FILE_NAME = "bridge.sock"

export class BridgeError extends Error {
  constructor(code, message, details) {
    super(message)
    this.name = "BridgeError"
    this.code = code
    this.details = details
  }
}

/** Same endpoint derivation as resolvePipePath(home) in the fork, protocol 2 only. */
export function resolvePipePath(home, platform = process.platform) {
  if (platform === "win32") {
    const hash = createHash("sha256").update(home.toLowerCase()).digest("hex").slice(0, 12)
    return WINDOWS_PIPE_PREFIX + APP_NAME + "-" + hash + "-p" + PROTOCOL_VERSION
  }
  const socketName = SOCKET_FILE_NAME.replace(/\.sock$/, "-p" + PROTOCOL_VERSION + ".sock")
  return home.replace(/[\\/]+$/, "") + "/" + socketName
}

export function encodeFrame(frame) {
  const line = JSON.stringify(frame) + String.fromCharCode(10)
  if (Buffer.byteLength(line) > MAX_FRAME_BYTES) {
    throw new BridgeError("too_large", "frame exceeds maximum size")
  }
  return line
}

/** Newline-delimited JSON frame decoder with the fork's byte cap. */
export class FrameDecoder {
  constructor(maxBytes = MAX_FRAME_BYTES) {
    this.maxBytes = maxBytes
    this.buffer = ""
  }

  push(chunk) {
    this.buffer += chunk
    const frames = []
    for (;;) {
      const at = this.buffer.indexOf(String.fromCharCode(10))
      if (at < 0) break
      const line = this.buffer.slice(0, at)
      this.buffer = this.buffer.slice(at + 1)
      if (line.trim() !== "") frames.push(JSON.parse(line))
    }
    if (Buffer.byteLength(this.buffer) > this.maxBytes) {
      throw new BridgeError("too_large", "frame exceeds maximum size")
    }
    return frames
  }
}
