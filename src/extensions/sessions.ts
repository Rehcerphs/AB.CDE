import { join } from "node:path";
import { unlinkSync } from "node:fs";
import { createHash } from "node:crypto";
import { z } from "zod";
import { isRecord, readJsonStore, writeJsonStore } from "../core/json-store.js";
import { DEFAULT_EXTENSION_SETTINGS, readExtensionSettings, type ExtensionFeature, type ExtensionSettings } from "./config.js";

export const sessionIdSchema = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,199}$/);
export type SessionResolver = (sessionId: string) => string | null;
const choices = z.object(Object.fromEntries(Object.keys(DEFAULT_EXTENSION_SETTINGS.enabled).map(k => [k, z.boolean().optional()]))).strict();
const grantSchema = z.object({ enabled: choices }).strict();
const grantPath = (home: string, sessionId: string) => join(home, "extensions", "sessions", `${createHash("sha256").update(sessionIdSchema.parse(sessionId)).digest("hex")}.json`);
function known(sessionId: string, resolver?: SessionResolver) {
  sessionIdSchema.parse(sessionId);
  const incarnation = resolver?.(sessionId);
  if (typeof incarnation !== "string" || !incarnation) throw new Error("Unknown session");
  return incarnation;
}
export function readSessionExtensions(home: string, sessionId: string, resolver?: SessionResolver) {
  const incarnation = known(sessionId, resolver), grant = readJsonStore(grantPath(home, sessionId));
  const enabled = { ...DEFAULT_EXTENSION_SETTINGS.enabled };
  if (isRecord(grant) && grant.incarnation === incarnation && grant.sessionId === sessionId && isRecord(grant.enabled)) {
    for (const feature of Object.keys(enabled) as ExtensionFeature[]) enabled[feature] = grant.enabled[feature] === true;
  }
  return { sessionId, enabled };
}
export function saveSessionExtensions(home: string, sessionId: string, patch: unknown, resolver?: SessionResolver) {
  const incarnation = known(sessionId, resolver), input = grantSchema.parse(patch);
  const enabled = { ...DEFAULT_EXTENSION_SETTINGS.enabled, ...input.enabled } as ExtensionSettings["enabled"];
  const path = grantPath(home, sessionId);
  writeJsonStore(path, { sessionId, incarnation, enabled }, readJsonStore(path));
  return readSessionExtensions(home, sessionId, resolver);
}
export function sessionExtensionEnabled(home: string, sessionId: string, feature: ExtensionFeature, resolver?: SessionResolver) {
  try { return readExtensionSettings(home).enabled[feature] && readSessionExtensions(home, sessionId, resolver).enabled[feature]; }
  catch { return false; }
}
/** Call on registration end, even when the native thread may reconnect. */
export function revokeSessionExtensions(home: string, sessionId: string) {
  try { unlinkSync(grantPath(home, sessionId)); }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
}
