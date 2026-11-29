import { afterEach, beforeEach, expect, it } from "vitest";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { handleContextRequest, CONTEXT_LIMITS } from "../src/extensions/context.js";
import { saveExtensionSettings } from "../src/extensions/config.js";
import { saveSessionExtensions } from "../src/extensions/sessions.js";
import { DatabaseSync } from "node:sqlite";
import { resolveDbPath } from "../src/core/paths.js";
import type { PeerInfo } from "../src/core/protocol.js";
let home: string;
let incarnation: string | null;
let peers: PeerInfo[];
const resolveSession = (id: string) => id === "peer-1" ? incarnation : null;
const request = (path = "/api/extensions/context/peer-1", method = "GET", body?: unknown) =>
  handleContextRequest({ home, method, path, body, peers, resolveSession });
function enable() {
  saveExtensionSettings(home, { enabled: { contextDashboard: true } });
  saveSessionExtensions(home, "peer-1", { enabled: { contextDashboard: true } }, resolveSession);
}
function journal(lines: unknown[]) {
  mkdirSync(join(home, "context-events"), { recursive: true });
  writeFileSync(join(home, "context-events", "2026-11-28-123.jsonl"), lines.map(x => JSON.stringify(x)).join("\n") + "\n");
}
const event = (extra = {}) => ({ kind: "progress", agent: "codex", session: "native-1", at: Date.now(), payload: { token: "secret-test-token", text: "private transcript" }, ...extra });
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "bridge-context-")); incarnation = "registration-1";
  peers = [{ id: "peer-1", sessionId: "native-1", agent: "codex", name: "codex-selected", cwd: "C:\\private-path\\selected-project", startedAt: 1, pid: 1, agentPid: 1, autoWake: false }];
});
afterEach(() => rmSync(home, { recursive: true, force: true }));
it("lists metadata while disabled but denies snapshots until both grants exist", async () => {
  expect(await request("/api/extensions/context")).toMatchObject({ status: 200, body: { version: "bridge-context.v1", enabled: false, sessions: [{ id: "peer-1", granted: false }] } });
  expect((await request())?.status).toBe(403);
  saveExtensionSettings(home, { enabled: { contextDashboard: true } });
  expect((await request())?.status).toBe(403);
  enable();
  expect((await request())?.status).toBe(200);
  incarnation = "registration-2";
  expect((await request())?.status).toBe(403);
  incarnation = null;
  expect((await request())?.status).toBe(403);
});
it("rejects remote, job, other, duplicate, and missing native identities", async () => {
  enable();
  const original = peers[0]!;
  for (const patch of [{ host: "remote" }, { jobAgent: "codex" }, { jobOwner: "owner" }, { subagent: true }, { agent: "other" }, { sessionId: null }]) {
    peers = [{ ...original, ...patch } as PeerInfo];
    expect((await request())?.status).toBe(403);
    expect(await request("/api/extensions/context")).toMatchObject({ body: { sessions: [] } });
  }
  peers = [original, original];
  expect((await request())?.status).toBe(403);
  expect((await request("/api/extensions/context/unknown"))?.status).toBe(403);
});
it("validates routes, methods and input without accepting client paths", async () => {
  for (const suffix of ["%", "%2e%2e%2fsecret", "peer-1/extra", "peer-1?file=x"]) expect((await request(`/api/extensions/context/${suffix}`))?.status).toBe(400);
  expect((await request(undefined, "POST"))?.status).toBe(405);
  expect((await request(undefined, "GET", { path: "C:/private" }))?.status).toBe(400);
  expect(await request("/api/extensions/unrelated")).toBeNull();
});
it("returns bounded fixed summaries, exact native identity, provenance, and unknown meters", async () => {
  enable();
  journal([event({ session: "another-native" }), event({ job: "job-1" }), event({ agent: "dsh" }), event({ at: 0 }),
    ...Array.from({ length: 75 }, () => event())]);
  const result = await request();
  const body = result?.body as any;
  expect(result?.status).toBe(200);
  expect(body.events).toHaveLength(CONTEXT_LIMITS.events);
  expect(body.truncated).toBe(true);
  expect(body.events[0]).toMatchObject({ kind: "progress", summary: "Bridge progress event; content withheld" });
  expect(body.events[0].evidenceRef).toMatch(/^bridge-context-journal:/);
  expect(body.metrics).toEqual({ inputTokens: null, outputTokens: null, windowTokens: null, percent: null });
  expect(body.missingEvidence).toContain("native_token_metrics_not_collected");
  const serialized = JSON.stringify(body);
  for (const secret of ["secret-test-token", "private transcript", "private-path"]) expect(serialized).not.toContain(secret);
});
it("reports missing journals and refuses symlink sources", async () => {
  enable();
  expect(await request()).toMatchObject({ status: 200, body: { events: [], missingEvidence: expect.arrayContaining(["journal_unavailable_or_unreadable"]) } });
  mkdirSync(join(home, "outside"));
  symlinkSync(join(home, "outside"), join(home, "context-events"), process.platform === "win32" ? "junction" : "dir");
  expect(await request()).toMatchObject({ status: 200, body: { events: [], missingEvidence: expect.arrayContaining(["journal_unavailable_or_unreadable"]) } });
});
it("bounds file tails and excludes partial lines", async () => {
  enable();
  journal([event({ payload: "x".repeat(CONTEXT_LIMITS.bytesPerFile * 2) }), event()]);
  expect(await request()).toMatchObject({ body: { events: [expect.objectContaining({ kind: "progress" })], truncated: true } });
});
it("requires a resolver even with stored consent", async () => {
  enable();
  expect(await handleContextRequest({ home, method: "GET", path: "/api/extensions/context/peer-1", peers })).toMatchObject({ status: 403 });
});


function messageStore(rows: Array<[string, string, string, string, number]>) {
  const db = new DatabaseSync(resolveDbPath(home));
  db.exec(`CREATE TABLE messages (id TEXT NOT NULL, recipient TEXT NOT NULL, from_id TEXT NOT NULL,
    from_name TEXT NOT NULL DEFAULT '',from_agent TEXT NOT NULL DEFAULT '',to_target TEXT NOT NULL DEFAULT '',
    conversation_id TEXT NOT NULL DEFAULT '',reply_to TEXT,hop INTEGER NOT NULL DEFAULT 0,
    body TEXT NOT NULL,created_at INTEGER NOT NULL,read_at INTEGER,PRIMARY KEY(id,recipient));`);
  const insert = db.prepare("INSERT INTO messages(id,recipient,from_id,body,created_at) VALUES(?,?,?,?,?)");
  for (const row of rows) insert.run(...row);
  db.close();
}
it("shows validated peer name and project basename without exposing full paths", async () => {
  expect(await request("/api/extensions/context")).toMatchObject({ body: { sessions: [
    { name: "codex-selected", project: "selected-project" }] } });
  peers[0]!.name = "sk-abcdefghijklmnop";
  peers[0]!.cwd = "C:/private/password=not-for-output";
  expect(await request("/api/extensions/context")).toMatchObject({ body: { sessions: [
    { name: "codex", project: "Local project" }] } });
});
it("returns only exact-peer current-registration message evidence with redacted bounded snippets", async () => {
  enable(); peers[0]!.startedAt = 100;
  messageStore([
    ["incoming", "codex-selected", "job:worker", "Build passed; password=hunter2 token=abc Bearer qwerty C:/private/file " + "x".repeat(2000), 101],
    ["outgoing", "another-peer", "peer-1", "Asked worker to check tests", 102],
    ["unrelated", "another-peer", "somebody-else", "unrelated confidential", 103],
    ["old", "codex-selected", "another-peer", "before registration confidential", 99],
  ]);
  const body = (await request())!.body as any;
  expect(body.source).toBe("bridge-saved-context");
  expect(body.events).toHaveLength(2);
  expect(body.events[0].summary).toBe("Sent: Asked worker to check tests");
  expect(body.events[1].summary).toContain("Build passed");
  expect(body.events[1].summary).toContain("[REDACTED]");
  expect(body.events.every((event: any) => event.summary.length <= 1200 && /^bridge-message:[a-f0-9]{64}$/.test(event.evidenceRef))).toBe(true);
  for (const secret of ["hunter2", "qwerty", "token=abc", "C:/private/file", "confidential"]) expect(JSON.stringify(body)).not.toContain(secret);
  expect(body.truncated).toBe(true);
  expect(body.metrics.inputTokens).toBeNull();
});
it("bounds message sampling and does not recover older rows outside the sample", async () => {
  enable();
  messageStore([["old-match", "codex-selected", "other", "outside bounded sample", 100],
    ...Array.from({ length: 520 }, (_, n) => ["row-" + n, "unrelated", "other", "unrelated", 101] as [string,string,string,string,number])]);
  expect(await request()).toMatchObject({ body: { events: [], truncated: true } });
});
