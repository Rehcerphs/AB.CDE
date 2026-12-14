// This session's Agent Bridge identity: the DSH session, not a shell or a spawned child.
import { createHash } from "node:crypto"
import { homedir } from "node:os"

export const DSH_ENV = {
  sessionId: "DSH_SESSION_ID",
  workspace: "DSH_WORKSPACE",
  profile: "DSH_PROFILE",
  title: "DSH_SESSION_TITLE",
}

function shortHash(value) {
  return createHash("sha256").update(value).digest("hex").slice(0, 8)
}

/**
 * A stable address for this DSH session. The bridge derives names per project folder; a DSH
 * session adds its own suffix so two sessions in one folder never collide.
 */
export function resolveIdentity(env = process.env, cwd = process.cwd(), override = {}) {
  const sessionId = (override.sessionId || env[DSH_ENV.sessionId] || "").trim() || null
  const workspace = (override.workspace || env[DSH_ENV.workspace] || "").trim() || cwd
  const title = (override.title || env[DSH_ENV.title] || "").trim() || null
  const folder = workspace.split(/[\\/]/).filter(Boolean).pop() || "dsh"
  const slug = folder.toLowerCase().replace(/[^a-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 24) || "dsh"
  const suffix = shortHash(sessionId || workspace + "|" + cwd)
  const name = (override.name || env.AGENT_BRIDGE_NAME || "").trim() || "dsh-" + slug + "-" + suffix
  return { name, sessionId, workspace, title, cwd, agent: "dsh" }
}

/** Peer payload for hello: only fields this client can attest. */
export function peerPayload(identity, pid = process.pid) {
  const peer = {
    id: "dsh:" + (identity.sessionId || shortHash(identity.cwd + "|" + pid)),
    name: identity.name,
    agent: identity.agent,
    cwd: identity.cwd,
    pid,
    agentPid: process.ppid ?? null,
    sessionId: identity.sessionId,
    startedAt: Date.now(),
    autoWake: false,
    wakeOnDirect: false,
    wakeAvailable: false,
    version: "dsh-plugin-0.34.0",
  }
  if (identity.title) peer.title = identity.title
  return peer
}

export function defaultHome() {
  return process.env.AGENT_BRIDGE_HOME && process.env.AGENT_BRIDGE_HOME.trim()
    ? process.env.AGENT_BRIDGE_HOME.trim()
    : homedir() + "/.agent-bridge"
}
