import { UI_PAGE } from "../src/cli/ui-page.js";

// The dashboard also includes separate scripts for theme and settings panels.
const script = UI_PAGE.match(/<script>\s*(const POLL_MS = [\s\S]*?)<\/script>/);
if (!script?.[1]) throw new Error("Dashboard application script is missing");

export const dashboardScript = script[1];
