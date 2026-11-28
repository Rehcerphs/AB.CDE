import { DelegateError } from "../core/delegate.js";
import { isSessionExtensionEnabled } from "./config.js";

/** Availability and consent never substitute for an explicit per-run request. */
export async function assertDshContainmentConsent(home: string, origin: string | undefined, requested: boolean,
  platform: NodeJS.Platform = process.platform): Promise<void> {
  if (!requested) return;
  if (platform !== "win32") throw new DelegateError("Experimental DSH containment requires Windows", "failed");
  if (!origin || !await isSessionExtensionEnabled(home, origin, "windowsContainment")) {
    throw new DelegateError("Experimental DSH containment requires global availability and the exact live session grant", "failed");
  }
}

/** An uncertain tree must never receive an automatically queued next turn. */
export function holdDshContainmentFollowUps(target: string, scoped: boolean, stopped: boolean): boolean {
  return target === "dsh" && scoped && !stopped;
}
