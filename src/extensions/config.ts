import { join } from "node:path";
import { z } from "zod";
import { saveConfigValue } from "../core/config.js";
import { isRecord, readJsonStore } from "../core/json-store.js";
import type { BridgeClient as Client } from "../core/client.js";

const flags = z.object({
  dsh: z.boolean(), longCommands: z.boolean(), artifactVerification: z.boolean(),
  budgetGuards: z.boolean(), workerGrading: z.boolean(), stalledJobAlerts: z.boolean(),
  localReasoner: z.boolean(), sealedSecrets: z.boolean(), hardwareStatus: z.boolean(),
  windowsContainment: z.boolean(), contextDashboard: z.boolean(),
}).strict();
export const extensionSettingsSchema = z.object({ enabled: flags }).strict();
export type ExtensionSettings = z.infer<typeof extensionSettingsSchema>;
export type ExtensionFeature = keyof ExtensionSettings["enabled"];
export const DEFAULT_EXTENSION_SETTINGS: ExtensionSettings = Object.freeze({ enabled: Object.freeze({
  dsh: false, longCommands: false, artifactVerification: false, budgetGuards: false,
  workerGrading: false, stalledJobAlerts: false, localReasoner: false, sealedSecrets: false,
  hardwareStatus: false, windowsContainment: false, contextDashboard: false,
}) });
const patchSchema = z.object({ enabled: flags.partial().optional() }).strict();

export function readExtensionSettings(home: string): ExtensionSettings {
  const config = readJsonStore(join(home, "config.json"));
  const stored = isRecord(config) && isRecord(config.extensions) && isRecord(config.extensions.enabled)
    ? config.extensions.enabled : {};
  const enabled = { ...DEFAULT_EXTENSION_SETTINGS.enabled };
  for (const key of Object.keys(enabled) as ExtensionFeature[]) enabled[key] = stored[key] === true;
  return { enabled };
}

export function saveExtensionSettings(home: string, patch: unknown): ExtensionSettings {
  const parsed = patchSchema.parse(patch);
  const settings = readExtensionSettings(home);
  Object.assign(settings.enabled, parsed.enabled);
  const config = readJsonStore(join(home, "config.json"));
  const previous = isRecord(config) && isRecord(config.extensions) ? config.extensions : {};
  saveConfigValue(home, "extensions", { ...previous, ...settings });
  return settings;
}

/** Cross-process admission for detached runners. A stored grant alone never
 * authorizes work: query the authenticated broker for the exact live owner. */
export async function resolveExtensionRegistration(home: string, sessionId: string): Promise<string | null> {
  const [{ BridgeClient }, { resolvePipePath }, { PROTOCOL_VERSION }, { nullLogger }, { readFileSync }] = await Promise.all([
    import("../core/client.js"), import("../core/paths.js"), import("../core/constants.js"),
    import("../core/logger.js"), import("node:fs"),
  ]);
  let client: Client | undefined;
  try {
    client = await BridgeClient.connect(resolvePipePath(home), nullLogger, 1000);
    await client.request("auth", { protocol: PROTOCOL_VERSION, token: readFileSync(join(home, "token"), "utf8").trim() }, 1000);
    const peers = await client.request("dashboardPeers", {}, 1000);
    const matches = peers.filter(p => p.id === sessionId && !p.host && !p.jobAgent && p.agent !== "other");
    const peer = matches.length === 1 ? matches[0] : undefined;
    return peer ? JSON.stringify([peer.id, peer.startedAt, peer.sessionId]) : null;
  } catch { return null; }
  finally { client?.close(); }
}

export async function isSessionExtensionEnabled(home: string, sessionId: string, feature: ExtensionFeature): Promise<boolean> {
  if (!readExtensionSettings(home).enabled[feature]) return false;
  const incarnation = await resolveExtensionRegistration(home, sessionId);
  if (!incarnation) return false;
  const { sessionExtensionEnabled } = await import("./sessions.js");
  return sessionExtensionEnabled(home, sessionId, feature, id => id === sessionId ? incarnation : null);
}
