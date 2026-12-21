import { constants } from "node:fs";
import { lstat, open, opendir, realpath } from "node:fs/promises";
import { join, win32, posix } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { createHash } from "node:crypto";
import { resolveDbPath } from "../core/paths.js";
import { redactReasonerText } from "./reasoner-contract.js";
import type { PeerInfo } from "../core/protocol.js";
import { z } from "zod";
import { readExtensionSettings } from "./config.js";
import { readSessionExtensions, saveSessionExtensions, sessionIdSchema, type SessionResolver } from "./sessions.js";

export const CONTEXT_VERSION = "bridge-context.v1" as const;
export const CONTEXT_LIMITS = Object.freeze({ directoryEntries: 128, files: 8, bytesPerFile: 65536, events: 50, sessions: 100, messageRows: 512, snippetChars: 1200, messageChars: 16384 });
const projectContextInput = z.object({
  enabled: z.boolean(),
  sessions: z.array(z.object({ id: sessionIdSchema, agent: z.enum(["codex","dsh","antigravity"]), nativeSessionId: sessionIdSchema, startedAt: z.number().finite() }).strict())
    .min(1).max(CONTEXT_LIMITS.sessions),
}).strict();
const route = "/api/extensions/context";
const kinds = new Set(["progress", "report", "approval"]);
const nativeAgents = new Set(["codex", "dsh", "antigravity"]);
function eligible(p: PeerInfo) {
  return nativeAgents.has(p.agent) && !p.host && !p.jobAgent && !p.jobOwner && !p.parentJob && !p.subagent &&
    !!p.sessionId && sessionIdSchema.safeParse(p.id).success && sessionIdSchema.safeParse(p.sessionId).success;
}
function safeSnippet(text: string) {
  // Redact before clipping, including incomplete credential values at the read boundary.
  return redactReasonerText(text)
    .replace(/-----BEGIN [\s\S]*/g, "[REDACTED KEY]")
    .replace(/<(?:memory|oai-mem-citation)\b[\s\S]*/gi, "[MEMORY WITHHELD]")
    .replace(/\b(?:token|authorization|credential)\s*["']?\s*[:=]\s*(?:"[^"\r\n]*"|'[^'\r\n]*'|[^\s,;}]+)/gi, "[REDACTED]")
    .replace(/\b[A-Za-z]:[\\/][^\s"'<>]*/g, "[PATH]")
    .replace(/(?:\\\\[^\s"'<>]+|\/(?:Users|home|tmp|var|etc|mnt)\/[^\s"'<>]*)/g, "[PATH]")
    .replace(/[\x00-\x08\x0b-\x1f\x7f]/g, "").slice(0, CONTEXT_LIMITS.snippetChars);
}
function safeLabel(value: string, fallback: string) {
  return /^[a-zA-Z0-9][a-zA-Z0-9 _().-]{0,99}$/.test(value) && safeSnippet(value) === value ? value : fallback;
}
function metadata(p: PeerInfo) {
  const project = posix.basename(win32.basename(p.cwd));
  return { id: p.id, nativeSessionId: p.sessionId!, name: safeLabel(p.name, p.agent), agent: p.agent,
    project: safeLabel(project, "Local project") };
}
export interface ContextSummaryEvent { id: string; at: number; kind: string; summary: string; evidenceRef: string }
async function readEvents(home: string, peer: PeerInfo) {
  const events: ContextSummaryEvent[] = [];
  let truncated = false;
  let unavailable = false;
  const dir = join(home, "context-events");
  try {
    if ((await lstat(dir)).isSymbolicLink() || await realpath(dir) !== dir) return { events, truncated, unavailable: true };
    const names: string[] = [];
    const directory = await opendir(dir);
    let seen = 0;
    for await (const entry of directory) {
      if (++seen > CONTEXT_LIMITS.directoryEntries) { truncated = true; break; }
      if (entry.isFile() && /^\d{4}-\d{2}-\d{2}-\d+\.jsonl$/.test(entry.name)) names.push(entry.name);
    }
    names.sort().reverse();
    if (names.length > CONTEXT_LIMITS.files) truncated = true;
    for (const [index, name] of names.slice(0, CONTEXT_LIMITS.files).entries()) {
      const file = join(dir, name);
      if ((await lstat(file)).isSymbolicLink() || await realpath(file) !== file) { unavailable = true; continue; }
      const fd = await open(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
      try {
        const stat = await fd.stat();
        if (!stat.isFile()) { unavailable = true; continue; }
        const start = Math.max(0, stat.size - CONTEXT_LIMITS.bytesPerFile);
        if (start) truncated = true;
        const buffer = Buffer.alloc(Math.min(stat.size, CONTEXT_LIMITS.bytesPerFile));
        const { bytesRead } = await fd.read(buffer, 0, buffer.length, start);
        const text = buffer.subarray(0, bytesRead).toString("utf8");
        const lines = text.split("\n");
        if (start) lines.shift();
        if (!text.endsWith("\n")) { lines.pop(); truncated = true; }
        for (const [line, raw] of lines.entries()) {
          let value;
          try { value = JSON.parse(raw); } catch { continue; }
          // Exact native identity and agent only. No job/ancestor/project association.
          if (!value || value.session !== peer.sessionId || value.agent !== peer.agent || value.job ||
              !kinds.has(value.kind) || !Number.isSafeInteger(value.at) || value.at < peer.startedAt || value.at > Date.now()) continue;
          const evidenceRef = `bridge-context-journal:${index}:${start}:${line}`;
          events.push({ id: evidenceRef, at: value.at, kind: value.kind,
            summary: `Bridge ${value.kind} event; content withheld`, evidenceRef });
        }
      } finally { await fd.close(); }
    }
  } catch { unavailable = true; }
  events.sort((a, b) => b.at - a.at);
  if (events.length > CONTEXT_LIMITS.events) truncated = true;
  return { events: events.slice(0, CONTEXT_LIMITS.events), truncated, unavailable };
}

async function readMessages(home: string, peer: PeerInfo) {
  const events: ContextSummaryEvent[] = [];
  let db: DatabaseSync | undefined;
  try {
    const file = resolveDbPath(home);
    if ((await lstat(file)).isSymbolicLink() || await realpath(file) !== file) return { events, truncated: false, unavailable: true };
    db = new DatabaseSync(file, { readOnly: true, timeout: 100 });
    db.exec("PRAGMA query_only=ON; PRAGMA trusted_schema=OFF");
    // Bound work to recent rowids before filtering; never scan the entire message history.
    const rows = db.prepare(`SELECT id,recipient,from_id,created_at,substr(body,1,?) AS snippet,length(substr(body,1,16385)) AS chars
      FROM messages WHERE rowid IN (SELECT rowid FROM messages ORDER BY rowid DESC LIMIT ?)
      AND (recipient=? OR from_id=?) AND created_at>=? AND created_at<=?
      ORDER BY created_at DESC LIMIT ?`).all(CONTEXT_LIMITS.messageChars, CONTEXT_LIMITS.messageRows,
        peer.name, peer.id, peer.startedAt, Date.now(), CONTEXT_LIMITS.events + 1);
    let truncated = rows.length > CONTEXT_LIMITS.events;
    const seen = new Set<string>();
    for (const row of rows.slice(0, CONTEXT_LIMITS.events)) {
      if (typeof row.id !== "string" || typeof row.snippet !== "string" || !Number.isSafeInteger(row.created_at)) continue;
      if (seen.has(row.id)) continue;
      seen.add(row.id);
      const evidenceRef = `bridge-message:${createHash("sha256").update(row.id).digest("hex")}`;
      const outgoing = row.from_id === peer.id;
      events.push({ id: evidenceRef, at: Number(row.created_at), kind: "message", evidenceRef,
        summary: `${outgoing ? "Sent" : "Received"}: ${safeSnippet(row.snippet)}`.slice(0, CONTEXT_LIMITS.snippetChars) });
      if (Number(row.chars) > CONTEXT_LIMITS.snippetChars) truncated = true;
    }
    const total = db.prepare("SELECT rowid FROM messages ORDER BY rowid DESC LIMIT 1 OFFSET ?").get(CONTEXT_LIMITS.messageRows);
    if (total) truncated = true;
    return { events, truncated, unavailable: false };
  } catch { return { events, truncated: false, unavailable: true }; }
  finally { db?.close(); }
}

/** Existing authenticated dashboard only. Project enabling uses the existing session grants. */
export async function handleContextRequest({ home, method, path, body, peers, resolveSession }: {
  home: string; method: string; path: string; body?: unknown; peers: PeerInfo[]; resolveSession?: SessionResolver;
}): Promise<{ status: number; body: unknown } | null> {
  if (path !== route && !path.startsWith(`${route}/`)) return null;
  const error = (status: number, error: string) => ({ status, body: { error } });
  if (method === "POST" && path === route + "/project-access") {
    const input = projectContextInput.safeParse(body);
    if (!input.success || new Set(input.data.sessions.map(session => session.id)).size !== input.data.sessions.length) return error(400, "invalid_input");
    const members = input.data.sessions.map(session => {
      const matches = peers.filter(peer => peer.id === session.id);
      const peer = matches.length === 1 ? matches[0] : undefined;
      return peer && eligible(peer) && peer.agent === session.agent && peer.sessionId === session.nativeSessionId && peer.startedAt === session.startedAt
        && resolveSession?.(peer.id) ? peer : null;
    });
    if (members.some(member => member === null)) return error(409, "project_sessions_changed");
    try {
      // Changing this switch would also reactivate unrelated saved grants.
      if (input.data.enabled && !readExtensionSettings(home).enabled.contextDashboard) return error(409, "dashboard_disabled");
      for (const member of members) {
        if (!member) continue;
        const current = readSessionExtensions(home, member.id, resolveSession);
        if (current.enabled.contextDashboard !== input.data.enabled) saveSessionExtensions(home, member.id,
          { enabled: { ...current.enabled, contextDashboard: input.data.enabled } }, resolveSession);
      }
      return { status: 200, body: { enabled: input.data.enabled, sessions: members.length } };
    } catch { return error(422, "context_unavailable"); }
  }
  if (method !== "GET") return error(405, "method_not_allowed");
  if (body !== undefined && body !== null) return error(400, "invalid_input");
  try {
    const enabled = readExtensionSettings(home).enabled.contextDashboard;
    const local = peers.filter(eligible).filter(p => peers.filter(other => other.id === p.id).length === 1);
    const grant = (p: PeerInfo) => {
      try { return readSessionExtensions(home, p.id, resolveSession).enabled.contextDashboard; }
      catch { return false; }
    };
    if (path === route) return { status: 200, body: { version: CONTEXT_VERSION, enabled,
      sessions: local.slice(0, CONTEXT_LIMITS.sessions).map(p => ({ ...metadata(p), granted: grant(p), startedAt: p.startedAt })), asOf: Date.now() } };
    let id: string;
    try { id = sessionIdSchema.parse(decodeURIComponent(path.slice(route.length + 1))); }
    catch { return error(400, "invalid_session_id"); }
    const peer = local.find(p => p.id === id);
    if (!peer || !resolveSession?.(id)) return error(403, "unknown_session");
    if (!enabled) return error(403, "feature_disabled");
    if (!grant(peer)) return error(403, "session_not_opted_in");
    const incarnation = resolveSession(id);
    const result = await readEvents(home, peer);
    const messages = await readMessages(home, peer);
    const combined = [...messages.events, ...result.events].sort((a, b) => b.at - a.at);
    // Revalidate after asynchronous IO so disconnect/re-registration cannot reuse a grant.
    if (!incarnation || resolveSession(id) !== incarnation || !readExtensionSettings(home).enabled.contextDashboard || !grant(peer)) return error(403, "session_not_opted_in");
    const missingEvidence = ["native_token_metrics_not_collected", "journal_is_partial_not_a_transcript"];
    if (result.unavailable) missingEvidence.push("journal_unavailable_or_unreadable");
    if (messages.unavailable) missingEvidence.push("message_store_unavailable_or_unreadable");
    missingEvidence.push("message_evidence_is_bounded_not_complete_history");
    if (!combined.length) missingEvidence.push("no_matching_registration_events_in_bounded_journal");
    return { status: 200, body: { version: CONTEXT_VERSION, session: { ...metadata(peer), startedAt: peer.startedAt }, source: "bridge-saved-context",
      asOf: Date.now(), metrics: { inputTokens: null, outputTokens: null, windowTokens: null, percent: null },
      events: combined.slice(0, CONTEXT_LIMITS.events), missingEvidence,
      truncated: result.truncated || messages.truncated || combined.length > CONTEXT_LIMITS.events } };
  } catch { return error(422, "context_unavailable"); }
}
