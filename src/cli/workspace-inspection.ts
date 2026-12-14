import { realpath, stat } from "node:fs/promises";
import { isAbsolute } from "node:path";
import type { Logger } from "../core/logger.js";
import { git } from "../core/worktree.js";

const maxEntries = 150;

export async function workspacePath(input: unknown) {
  if (typeof input !== "string" || !input || input.length > 4096 || input.includes("\0") ||
      !isAbsolute(input) || /^[\\/]{2}/.test(input) || (process.platform === "win32" && !/^[a-z]:[\\/]/i.test(input))) return null;
  try {
    const path = await realpath(input);
    if (process.platform === "win32" && !/^[a-z]:[\\/]/i.test(path)) return null;
    const info = await stat(path);
    return info.isDirectory() ? { path, kind: "folder" as const } : info.isFile() ? { path, kind: "file" as const } : null;
  } catch { return null; }
}

export async function workspaceGit(path: string, log: Logger) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^git_/i.test(key)));
  const read = (args: string[]) => git(args, path, log, 5000, { ...env, GIT_OPTIONAL_LOCKS: "0", GIT_NO_LAZY_FETCH: "1" });
  const root = await read(["rev-parse", "--show-toplevel"]).catch(() => null);
  if (!root) return { state: "unavailable" as const };
  try {
    const [status, list] = await Promise.all([
      read(["status", "--porcelain=v1", "--branch", "-z", "--no-renames", "--untracked-files=normal", "--ignore-submodules=all"]),
      read(["worktree", "list", "--porcelain", "-z"]),
    ]);
    const [branch, ...changes] = status.split("\0").filter(Boolean);
    if (!branch?.startsWith("## ") || !list.startsWith("worktree ")) return { state: "unavailable" as const };
    const worktrees = list.split("\0\0").filter(Boolean).map(record => {
      const fields = record.split("\0"), field = (prefix: string) => fields.find(value => value.startsWith(prefix))?.slice(prefix.length);
      return { path: field("worktree ") ?? "", head: field("HEAD ") ?? "", branch: field("branch refs/heads/") ?? null,
        detached: fields.includes("detached"), locked: fields.some(value => value === "locked" || value.startsWith("locked ")),
        prunable: fields.some(value => value === "prunable" || value.startsWith("prunable ")) };
    });
    return { state: "ready" as const, root, branch: branch.slice(3),
      changes: changes.slice(0, maxEntries).map(line => ({ status: line.slice(0, 2), path: line.slice(3) })),
      worktrees: worktrees.slice(0, maxEntries), truncated: changes.length > maxEntries || worktrees.length > maxEntries };
  } catch { return { state: "unavailable" as const }; }
}
