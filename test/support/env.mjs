/**
 * Environment skips for the smoke suite.
 *
 * Some tests need something the host can refuse: spawning node, a Chromium that
 * starts, an already-attached browser. A host that forbids those is not a code
 * regression, so the test says so and exits 0 instead of painting npm test red.
 * Everything that IS the code's job still fails normally.
 *
 * The browser probe below deliberately does not use lib/launcher.js: if our own
 * candidate list breaks, launcher-smoke and composite-smoke must go red instead
 * of excusing themselves with "no browser here".
 */
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export function skip(name, reason) {
  console.log(`${name}: skipped (${reason})`);
  process.exit(0);
}

/** True for the sandbox/permission errors that mean "this host will not let me". */
export function isDenied(error) {
  const code = String((error && (error.code || error.errno)) || "");
  const message = String((error && error.message) || error || "");
  return code === "EPERM" || code === "EACCES" || /EPERM|EACCES|Access is denied|Acceso denegado/.test(message);
}

/** Chromium binaries that exist on this host, found without the plugin's own list. */
export function browserBinaries() {
  const candidates = [];
  const explicit = String(process.env.CHROME_PATH || "").trim();
  if (explicit) candidates.push(explicit);
  if (process.platform === "win32") {
    const programFiles = process.env.ProgramFiles || "C:\\Program Files";
    const programFilesX86 = process.env["ProgramFiles(x86)"] || "C:\\Program Files (x86)";
    const local = process.env.LOCALAPPDATA || join(homedir(), "AppData", "Local");
    candidates.push(
      join(programFiles, "Google", "Chrome", "Application", "chrome.exe"),
      join(programFilesX86, "Google", "Chrome", "Application", "chrome.exe"),
      join(local, "Google", "Chrome", "Application", "chrome.exe"),
      join(programFilesX86, "Microsoft", "Edge", "Application", "msedge.exe"),
      join(programFiles, "Microsoft", "Edge", "Application", "msedge.exe"),
      join(programFiles, "BraveSoftware", "Brave-Browser", "Application", "brave.exe"),
      join(local, "Chromium", "Application", "chrome.exe")
    );
  } else if (process.platform === "darwin") {
    candidates.push(
      "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
      "/Applications/Chromium.app/Contents/MacOS/Chromium",
      "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
      "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser"
    );
  } else {
    candidates.push(
      "/usr/bin/google-chrome",
      "/usr/bin/google-chrome-stable",
      "/usr/bin/chromium",
      "/usr/bin/chromium-browser",
      "/snap/bin/chromium",
      join(homedir(), ".cache/ms-playwright/chromium-1248/chrome-linux64/chrome")
    );
  }
  return candidates.filter((path) => path && existsSync(path));
}
