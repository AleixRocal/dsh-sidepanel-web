/**
 * Smoke test for human mode and the per-session profile state machine:
 *
 *   1. Chrome command line, both modes (no --enable-automation, --lang, ...).
 *   2. UA and client hints: no HeadlessChrome, coherent shape, custom UA derives
 *      its own version/platform, non-Chrome UA rejected, default locale = host.
 *   3. applyHumanProfile on a simulated CDP session: UA + hints + locale + time
 *      zone before any navigation, scriptId returned, stale scriptId removed.
 *   4. Two alternating sessions: one human registration per session, and turning
 *      human mode off removes its script.
 *   5. Device preset vs human profile on one session: human first, device last,
 *      ensureHuman steps aside while the device UA owns the session, and going
 *      back to "responsive" restores the human UA (with desktop hints only then).
 *   6. An external (not launched-by-us) endpoint keeps its own platform/hints.
 *   7. Visible-window restart keeps the same profileDir.
 *   8. A real page (when a browser is installed): navigator.webdriver === false
 *      with no own descriptor, human UA, ca-ES, Europe/Madrid, and a device
 *      preset that really changes the UA on the page.
 *   9. resolveConfig keeps humanMode/locale/timezone from the plugin config.
 *
 * Run with: node test/human-smoke.mjs
 */
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CdpClient } from "../lib/cdp.js";
import {
  DEFAULT_LOCALE,
  FALLBACK_LOCALE,
  applyHumanProfile,
  clientHintsFor,
  humanArgs,
  humanProfileFor,
  normalizeLocale,
  removeHumanScripts,
  uaFor,
  userAgentFacts,
  userAgentMetadata
} from "../lib/human.js";
import { chromeLaunchPlan, launchChrome, stopChrome } from "../lib/launcher.js";
import { AnnotateBrowserService, DEVICE_PRESETS } from "../lib/service.js";
import { DEFAULTS, resolveConfig } from "../lib/index.js";

// Per-run profile dirs: "/tmp" resolves to C:/tmp on Windows, where the run has
// no business writing.
const PROFILE_DIR = mkdtempSync(join(tmpdir(), "human-smoke-profile-"));
const RESTART_DIR = mkdtempSync(join(tmpdir(), "human-smoke-restart-"));

// Chrome's helper processes can still hold the profile dirs when shutdown()
// returns; retries cover that, and a failed cleanup must not fail the suite.
function removeProfileDirs(dirs) {
  for (const dir of dirs) {
    try {
      rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    } catch (error) {
      console.warn(`[human-smoke] left ${dir} behind: ${String((error && error.code) || error)}`);
    }
  }
}

const checks = [];
function check(name, fn) {
  fn();
  checks.push(name);
}
async function checkAsync(name, fn) {
  await fn();
  checks.push(name);
}

/** Records the CDP conversation; hands back script identifiers like Chrome does. */
class FakeCdp {
  constructor(options = {}) {
    this.calls = [];
    this.scriptSeq = 0;
    // What Browser.getVersion reports: the browser's own UA is what an external
    // endpoint must be described with (tests override it per platform).
    this.userAgent = options.userAgent || "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/153.0.0.0 Safari/537.36";
  }
  async send(method, params = {}, sessionId) {
    const call = { method, params, sessionId };
    this.calls.push(call);
    if (method === "Page.addScriptToEvaluateOnNewDocument") return { identifier: "script-" + (this.scriptSeq += 1) };
    if (method === "Browser.getVersion") return { product: "Chrome/153.0.8010.12", userAgent: this.userAgent };
    return {};
  }
  find(method) {
    return this.calls.find((call) => call.method === method);
  }
  all(method) {
    return this.calls.filter((call) => call.method === method);
  }
}

const OWN_BROWSER = { wsUrl: "ws://127.0.0.1:1/devtools/browser/x", pid: 1234, profileDir: PROFILE_DIR, reused: false };

/* ------------------------------------------------------------------------- *
 * 1. Chrome command line, both modes
 * ------------------------------------------------------------------------- */
check("visible mode: no --headless, no --no-startup-window, no --enable-automation", () => {
  const args = humanArgs({ headless: false, locale: "ca-ES" });
  assert.ok(!args.some((a) => a === "--headless" || a.startsWith("--headless=")), "visible mode must not pass --headless");
  assert.ok(!args.includes("--no-startup-window"), "visible mode must not pass --no-startup-window");
  assert.ok(!args.some((a) => a === "--enable-automation" || a.startsWith("--enable-automation=")));
  assert.ok(args.includes("--disable-blink-features=AutomationControlled"));
  assert.ok(args.includes("--lang=ca-ES"));
});

check("headless mode keeps --headless=new and an explicit --lang", () => {
  const args = humanArgs({ headless: true, locale: "en-US" });
  assert.ok(args.includes("--headless=new"));
  assert.ok(args.includes("--lang=en-US"));
  assert.ok(!args.some((a) => a.startsWith("--enable-automation")));
});

check("--enable-automation never survives extraArgs", () => {
  const args = humanArgs({ headless: true, extraArgs: ["--enable-automation", "--foo=1"] });
  assert.ok(!args.some((a) => a.startsWith("--enable-automation")));
  assert.ok(args.includes("--foo=1"));
  const visible = humanArgs({ headless: false, extraArgs: ["--headless=new", "--no-startup-window"] });
  assert.ok(!visible.some((a) => a.startsWith("--headless")));
  assert.ok(!visible.includes("--no-startup-window"));
});

/* ------------------------------------------------------------------------- *
 * 2. UA, client hints and the default locale
 * ------------------------------------------------------------------------- */
check("the UA never says HeadlessChrome and follows the real major version", () => {
  for (const platform of ["win32", "darwin", "linux"]) {
    const ua = uaFor("142.0.7339.80", platform);
    assert.ok(!/HeadlessChrome/i.test(ua));
    assert.match(ua, /^Mozilla\/5\.0 \(.+\) AppleWebKit\/537\.36 \(KHTML, like Gecko\) Chrome\/142\.0\.0\.0 Safari\/537\.36$/);
  }
});

check("client hints are the shape a real Chrome sends and match the UA version", () => {
  const hints = clientHintsFor({ version: "142.0.7339.80", platform: "win32" });
  assert.equal(hints.platform, "Windows");
  assert.equal(hints.mobile, false);
  assert.equal(hints.fullVersion, "142.0.7339.80");
  assert.equal(hints.architecture, "x86");
  assert.equal(hints.bitness, "64");
  assert.ok(Array.isArray(hints.brands) && hints.brands.length >= 2);
  assert.equal(hints.brands.find((b) => b.brand === "Chromium").version, "142");
  assert.ok(hints.brands.some((b) => b.brand === "Google Chrome"));
  assert.ok(hints.fullVersionList.every((b) => typeof b.brand === "string" && /^\d+\.\d+\.\d+\.\d+$/.test(b.version)));
  assert.equal(clientHintsFor({ version: "142.0.7339.80", platform: "darwin" }).platform, "macOS");
  assert.equal(clientHintsFor({ version: "142.0.7339.80", platform: "linux" }).platform, "Linux");
});

check("a custom Chrome UA derives its own version and platform, hints included", () => {
  const profile = humanProfileFor({
    userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/136.0.7103.92 Safari/537.36"
  });
  assert.equal(profile.uaRejected, false);
  assert.equal(profile.version, "136.0.7103.92");
  assert.equal(profile.platform, "win32");
  assert.equal(profile.userAgentMetadata.platform, "Windows");
  // The major the UA advertises is the major the client hints advertise.
  const major = profile.userAgent.match(/Chrome\/(\d+)/)[1];
  assert.equal(major, "136");
  assert.equal(profile.userAgentMetadata.brands.find((b) => b.brand === "Chromium").version, major);
  // The GREASE brand keeps its own version; the real brands must agree with the UA.
  const realBrands = profile.userAgentMetadata.fullVersionList.filter((b) => b.brand !== "Not?A_Brand");
  assert.ok(realBrands.length >= 2);
  assert.ok(realBrands.every((b) => b.version.split(".")[0] === major));
});

check("a UA that is not a Chrome UA is rejected and the generated one is used", () => {
  const profile = humanProfileFor({
    userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1"
  });
  assert.equal(profile.uaRejected, true);
  assert.match(profile.userAgent, /Chrome\/\d+/);
  assert.ok(!/HeadlessChrome/.test(profile.userAgent));
});

check("a headless UA coming from settings is sanitised and accepted", () => {
  const profile = humanProfileFor({
    userAgent: "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/136.0.7103.92 Safari/537.36"
  });
  assert.ok(!/HeadlessChrome/.test(profile.userAgent));
  assert.equal(profile.uaRejected, false);
  assert.equal(profile.version, "136.0.7103.92");
});

check("device presets get hints that belong to their own UA", () => {
  const android = userAgentMetadata(DEVICE_PRESETS.android.ua);
  assert.equal(android.platform, "Android");
  assert.equal(android.mobile, true);
  assert.equal(android.brands.find((b) => b.brand === "Chromium").version, "124");
  assert.equal(android.model, "Pixel 7");
  // iPhone/iPad Safari sends no client hints at all: clear them instead of
  // leaving desktop Chrome hints behind a mobile Safari UA.
  const iphone = userAgentMetadata(DEVICE_PRESETS.mobile.ua);
  assert.deepEqual(iphone.brands, []);
  assert.equal(iphone.platform, "");
  assert.equal(iphone.mobile, true);
  assert.equal(userAgentFacts(DEVICE_PRESETS.mobile.ua).chrome, false);
});

check("the default locale is the host's, normalized", () => {
  const expected = normalizeLocale(Intl.DateTimeFormat().resolvedOptions().locale, FALLBACK_LOCALE);
  assert.equal(DEFAULT_LOCALE, expected);
});

/* ------------------------------------------------------------------------- *
 * 3. applyHumanProfile on a simulated session
 * ------------------------------------------------------------------------- */
await checkAsync("applyHumanProfile pins UA + hints + locale + time zone and returns the scriptId", async () => {
  const cdp = new FakeCdp();
  const profile = humanProfileFor({ locale: "ca-ES", timezone: "Europe/Madrid", version: "153.0.8010.12", platform: "win32" });
  const out = await applyHumanProfile(cdp, "SESSION-1", profile);
  assert.equal(out.ok, true);
  assert.deepEqual(out.scriptIds, ["script-1"]);
  const ua = cdp.find("Network.setUserAgentOverride");
  assert.ok(ua, "Network.setUserAgentOverride must be sent");
  assert.equal(ua.sessionId, "SESSION-1");
  assert.ok(!/HeadlessChrome/.test(ua.params.userAgent));
  assert.equal(ua.params.acceptLanguage, "ca-ES,ca");
  assert.equal(ua.params.platform, "Win32");
  assert.equal(ua.params.userAgentMetadata.platform, "Windows");
  assert.equal(ua.params.userAgentMetadata.fullVersion, "153.0.8010.12");
  assert.equal(cdp.find("Emulation.setLocaleOverride").params.locale, "ca-ES");
  assert.equal(cdp.find("Emulation.setTimezoneOverride").params.timezoneId, "Europe/Madrid");
  const patch = cdp.find("Page.addScriptToEvaluateOnNewDocument");
  assert.ok(patch && /webdriver/.test(patch.params.source), "every new document needs the webdriver patch");
  assert.match(patch.params.source, /navigator\.webdriver !== true/);
  assert.ok(
    cdp.calls.findIndex((c) => c.method === "Network.setUserAgentOverride") <
      cdp.calls.findIndex((c) => c.method === "Page.addScriptToEvaluateOnNewDocument"),
    "the UA must be installed before the rest of the session work"
  );
});

await checkAsync("reinstalling removes the previous scriptId instead of stacking a second patch", async () => {
  const cdp = new FakeCdp();
  const first = await applyHumanProfile(cdp, "S", humanProfileFor({ locale: "ca-ES", timezone: "Europe/Madrid" }));
  const second = await applyHumanProfile(cdp, "S", {
    ...humanProfileFor({ locale: "es-ES", timezone: "Europe/Madrid" }),
    removeScriptIds: first.scriptIds
  });
  assert.deepEqual(second.removed, ["script-1"]);
  assert.deepEqual(second.scriptIds, ["script-2"]);
  const removeIndex = cdp.calls.findIndex((c) => c.method === "Page.removeScriptToEvaluateOnNewDocument");
  const addIndexes = cdp.calls.map((c, i) => (c.method === "Page.addScriptToEvaluateOnNewDocument" ? i : -1)).filter((i) => i >= 0);
  assert.ok(removeIndex >= 0 && removeIndex < addIndexes[1], "the old script goes before the new one is added");
  assert.equal(cdp.find("Page.removeScriptToEvaluateOnNewDocument").params.identifier, "script-1");
});

await checkAsync("removeHumanScripts removes every identifier it is given", async () => {
  const cdp = new FakeCdp();
  const removed = await removeHumanScripts(cdp, "S", ["a", "b"]);
  assert.deepEqual(removed, ["a", "b"]);
  assert.deepEqual(cdp.all("Page.removeScriptToEvaluateOnNewDocument").map((c) => c.params.identifier), ["a", "b"]);
});

/* ------------------------------------------------------------------------- *
 * 4. Two alternating sessions, one registration each
 * ------------------------------------------------------------------------- */
await checkAsync("two alternating sessions keep one human registration each", async () => {
  const cdp = new FakeCdp();
  const config = { humanMode: true, locale: "ca-ES", timezone: "Europe/Madrid" };
  const svc = new AnnotateBrowserService({ getConfig: () => config });
  svc.cdp = cdp;
  svc.launched = OWN_BROWSER;
  svc.page = { sessionId: "A", targetId: "t", url: "about:blank" };
  const a1 = await svc.ensureHuman("A");
  const b1 = await svc.ensureHuman("B");
  const a2 = await svc.ensureHuman("A");
  const b2 = await svc.ensureHuman("B");
  assert.equal(a1.ok, true);
  assert.equal(b1.ok, true);
  assert.equal(a2.skipped, true, "a second pass on session A must not resend anything");
  assert.equal(b2.skipped, true, "a second pass on session B must not resend anything");
  for (const sid of ["A", "B"]) {
    assert.equal(cdp.all("Page.addScriptToEvaluateOnNewDocument").filter((c) => c.sessionId === sid).length, 1, "one patch per session, session " + sid);
    assert.equal(cdp.all("Network.setUserAgentOverride").filter((c) => c.sessionId === sid).length, 1, "one UA override per session, session " + sid);
  }
  assert.equal(svc._sessionState("A").scriptIds.length, 1);
  assert.equal(svc._sessionState("B").scriptIds.length, 1);
  assert.notEqual(svc._sessionState("A").scriptIds[0], svc._sessionState("B").scriptIds[0]);
});

await checkAsync("turning human mode off removes the script and clears both UA layers", async () => {
  const cdp = new FakeCdp();
  const config = { humanMode: true, locale: "ca-ES", timezone: "Europe/Madrid" };
  const svc = new AnnotateBrowserService({ getConfig: () => config });
  svc.cdp = cdp;
  svc.launched = OWN_BROWSER;
  svc.page = { sessionId: "OFF", targetId: "t", url: "about:blank" };
  await svc.ensureHuman("OFF");
  assert.equal(svc._sessionState("OFF").scriptIds.length, 1);
  config.humanMode = false;
  const out = await svc.ensureHuman("OFF");
  assert.equal(out.enabled, false);
  assert.equal(out.removed, 1);
  assert.deepEqual(cdp.all("Page.removeScriptToEvaluateOnNewDocument").map((c) => c.params.identifier), ["script-1"]);
  assert.equal(cdp.all("Network.setUserAgentOverride").slice(-1)[0].params.userAgent, "");
  assert.equal(svc._sessionState("OFF").scriptIds.length, 0);
  assert.equal(svc.humanState().enabled, false);
});

/* ------------------------------------------------------------------------- *
 * 5. Device preset vs human profile: one state machine per session
 * ------------------------------------------------------------------------- */
await checkAsync("device preset wins last, hints follow it, and responsive brings the human UA back", async () => {
  const cdp = new FakeCdp();
  const svc = new AnnotateBrowserService({ getConfig: () => ({ humanMode: true, locale: "ca-ES", timezone: "Europe/Madrid" }) });
  svc.cdp = cdp;
  svc.launched = OWN_BROWSER;
  svc.page = { sessionId: "D", targetId: "t", url: "about:blank" };
  svc.device = { ...DEVICE_PRESETS.mobile, preset: "mobile" };

  const first = await svc.applyProfiles("D");
  assert.equal(first.ok, true);
  const uaCalls = cdp.all("Network.setUserAgentOverride");
  assert.equal(uaCalls.length, 2, "human profile first, device preset last");
  assert.match(uaCalls[0].params.userAgent, /Chrome\//);
  assert.equal(uaCalls[1].params.userAgent, DEVICE_PRESETS.mobile.ua);
  assert.deepEqual(uaCalls[1].params.userAgentMetadata.brands, [], "no desktop hints behind a phone UA");
  assert.equal(uaCalls[1].params.userAgentMetadata.mobile, true);
  assert.equal(svc._sessionState("D").deviceUa, true);

  const skipped = await svc.ensureHuman("D");
  assert.equal(skipped.skipped, true);
  assert.equal(skipped.reason, "device-ua");
  assert.equal(cdp.all("Network.setUserAgentOverride").length, 2, "ensureHuman must not fight the device UA");

  // An Android device UA keeps hints, but its own (Android, v124, mobile).
  svc.device = { ...DEVICE_PRESETS.android, preset: "android" };
  await svc.applyProfiles("D");
  const androidUa = cdp.all("Network.setUserAgentOverride").slice(-1)[0];
  assert.equal(androidUa.params.userAgent, DEVICE_PRESETS.android.ua);
  assert.equal(androidUa.params.userAgentMetadata.platform, "Android");
  assert.equal(androidUa.params.userAgentMetadata.mobile, true);
  assert.equal(androidUa.params.userAgentMetadata.brands.find((b) => b.brand === "Chromium").version, "124");

  // Back to responsive: metrics/touch cleared, device UA dropped, human reinstalled.
  svc.device = { ...DEVICE_PRESETS.responsive, preset: "responsive" };
  const back = await svc.applyProfiles("D");
  assert.equal(back.ok, true);
  assert.ok(cdp.all("Emulation.clearDeviceMetricsOverride").length >= 1, "device metrics are cleared");
  const backUa = cdp.all("Network.setUserAgentOverride").slice(-1)[0];
  assert.ok(!/Mobile|iPhone|Android/.test(backUa.params.userAgent), "the human UA is back");
  assert.ok(Array.isArray(backUa.params.userAgentMetadata.brands) && backUa.params.userAgentMetadata.brands.length > 0, "desktop hints are back");
  assert.equal(svc._sessionState("D").deviceUa, false);
  assert.equal(svc._sessionState("D").deviceKey, "");

  // And the human profile stays installed after that (no needless re-send).
  const settled = await svc.ensureHuman("D");
  assert.equal(settled.skipped, true);
});

await checkAsync("the simulated status probe reports the device state and the human state", async () => {
  const cdp = new FakeCdp();
  const svc = new AnnotateBrowserService({ getConfig: () => ({ humanMode: true, locale: "ca-ES", timezone: "Europe/Madrid" }) });
  svc.cdp = cdp;
  svc.launched = OWN_BROWSER;
  svc.page = { sessionId: "P", targetId: "t", url: "about:blank" };
  svc.device = { ...DEVICE_PRESETS.mobile, preset: "mobile" };
  await svc.applyProfiles("P");
  const state = svc.humanState();
  assert.equal(state.enabled, true);
  assert.equal(state.locale, "ca-ES");
  assert.equal(state.timezone, "Europe/Madrid");
  assert.equal(state.keepPlatform, false);
  assert.equal(svc.deviceState().preset, "mobile");
  const ua = cdp.all("Network.setUserAgentOverride").slice(-1)[0].params;
  assert.equal(ua.userAgent, DEVICE_PRESETS.mobile.ua);
  assert.deepEqual(ua.userAgentMetadata.brands, []);
});

/* ------------------------------------------------------------------------- *
 * 6. External endpoint: its own UA, platform and hints (T10-F1)
 * ------------------------------------------------------------------------- */
/**
 * T10-F1: an external browser may run on another OS. The only honest UA is the
 * one Browser.getVersion reports, so a clean UA is never overridden and a
 * headless one is only renamed — platform and client hints stay the browser's.
 */
const WINDOWS_REAL_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/153.0.0.0 Safari/537.36";
const WINDOWS_HEADLESS_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/153.0.8010.12 Safari/537.36";

await checkAsync("an external browser with a clean UA is left completely alone", async () => {
  const cdp = new FakeCdp({ userAgent: WINDOWS_REAL_UA });
  const svc = new AnnotateBrowserService({ getConfig: () => ({ humanMode: true, locale: "ca-ES" }) });
  svc.cdp = cdp;
  svc.launched = null; // attached to somebody else's endpoint
  svc.page = { sessionId: "EXT", targetId: "t", url: "about:blank" };
  const out = await svc.ensureHuman("EXT");
  assert.equal(out.ok, true);
  assert.equal(cdp.all("Network.setUserAgentOverride").length, 0, "a clean external UA must not be overridden");
  const state = svc.humanState();
  assert.equal(state.keepPlatform, true);
  assert.equal(state.overridesUserAgent, false, "nothing is overridden, so nothing can contradict");
  assert.equal(state.userAgent, WINDOWS_REAL_UA);
  // The UA still describes the platform the browser really exposes (no override).
  assert.equal(userAgentFacts(state.userAgent).platform, "win32");
  assert.equal(state.platform, "win32");
});

await checkAsync("an external headless UA is renamed, never re-platformed", async () => {
  const cdp = new FakeCdp({ userAgent: WINDOWS_HEADLESS_UA });
  const svc = new AnnotateBrowserService({ getConfig: () => ({ humanMode: true, locale: "ca-ES" }) });
  svc.cdp = cdp;
  svc.launched = null;
  svc.page = { sessionId: "EXT-HL", targetId: "t", url: "about:blank" };
  const out = await svc.ensureHuman("EXT-HL");
  assert.equal(out.ok, true);
  const params = cdp.all("Network.setUserAgentOverride").slice(-1)[0].params;
  assert.ok(!/HeadlessChrome/.test(params.userAgent), "the automation marker is gone");
  assert.ok(/Windows NT 10\.0/.test(params.userAgent), "the real OS in the UA is kept");
  assert.equal("platform" in params, false, "platform is not overwritten on an external browser");
  assert.equal("userAgentMetadata" in params, false, "client hints are not overwritten on an external browser");
  const state = svc.humanState();
  assert.equal(state.overridesUserAgent, true);
  // Coherence: platform deduced from the effective UA == the platform we report
  // (and we do not touch the one the page exposes).
  assert.equal(userAgentFacts(params.userAgent).platform, state.platform);
  assert.equal(state.platform, "win32");
});

await checkAsync("the platform deduced from the UA never contradicts the exposed one", async () => {
  // Own browser: UA, navigator.platform and hints are all built from one platform.
  const own = new FakeCdp();
  const svcOwn = new AnnotateBrowserService({ getConfig: () => ({ humanMode: true, locale: "ca-ES" }) });
  svcOwn.cdp = own;
  svcOwn.launched = OWN_BROWSER;
  svcOwn.page = { sessionId: "OWN", targetId: "t", url: "about:blank" };
  await svcOwn.ensureHuman("OWN");
  const ownParams = own.find("Network.setUserAgentOverride").params;
  const ownState = svcOwn.humanState();
  const family = userAgentFacts(ownParams.userAgent).platform;
  assert.equal(family, ownState.platform, "the reported platform is the one the UA describes");
  const navigatorPlatform = { win32: "Win32", darwin: "MacIntel", linux: "Linux x86_64", android: "Linux armv8l" }[family];
  const hintsPlatform = { win32: "Windows", darwin: "macOS", linux: "Linux", android: "Android" }[family];
  assert.equal(ownParams.platform, navigatorPlatform, "navigator.platform belongs to the UA's OS");
  assert.equal(ownParams.userAgentMetadata.platform, hintsPlatform, "sec-ch-ua-platform belongs to the UA's OS");
});

/* ------------------------------------------------------------------------- *
 * 7. Visible-window restart reuses the profile (cookies and logins survive)
 * ------------------------------------------------------------------------- */
check("the visible restart keeps the same --user-data-dir and drops the headless flags", () => {
  const bin = join(tmpdir(), "human-smoke-chrome");
  writeFileSync(bin, "#!/bin/sh\nexit 0\n", { mode: 0o755 });
  const profileDir = join(tmpdir(), "human-smoke-profile");
  const visible = chromeLaunchPlan({ chromePath: bin, profileDir, headless: false, locale: "ca-ES" });
  const headless = chromeLaunchPlan({ chromePath: bin, profileDir, headless: true, locale: "ca-ES" });
  const userDataDir = (args) => args.find((a) => a.startsWith("--user-data-dir="));
  assert.equal(userDataDir(visible.args), "--user-data-dir=" + profileDir);
  assert.equal(userDataDir(headless.args), userDataDir(visible.args), "both modes must share the profile");
  assert.ok(!visible.args.some((a) => a.startsWith("--headless")));
  assert.ok(!visible.args.includes("--no-startup-window"));
  assert.ok(headless.args.includes("--headless=new"));
  assert.ok(!visible.args.some((a) => a.startsWith("--enable-automation")));
  assert.ok(visible.args.includes("--lang=ca-ES"));
});

/* ------------------------------------------------------------------------- *
 * 8. resolveConfig keeps the plugin config values
 * ------------------------------------------------------------------------- */
check("resolveConfig keeps humanMode/locale/timezone from the plugin config", () => {
  assert.equal(DEFAULTS.humanMode, true, "humanMode is declared and on by default");
  assert.equal(DEFAULTS.locale, "");
  assert.equal(DEFAULTS.timezone, "");
  const cfg = resolveConfig({ humanMode: false, locale: "ca-ES", timezone: "Europe/Madrid", ua: "" });
  assert.equal(cfg.humanMode, false);
  assert.equal(cfg.locale, "ca-ES");
  assert.equal(cfg.timezone, "Europe/Madrid");
  const defaults = resolveConfig({});
  assert.equal(defaults.humanMode, true);
});

check("the visible-window action sends only headless:false (T10-F2)", () => {
  // A UI line that cannot be clicked here: assert the payload it sends. It used to
  // include humanMode:true, which silently re-enabled the disguise on restart.
  const source = readFileSync(new URL("../lib/client.js", import.meta.url), "utf8");
  assert.ok(source.includes("patch: { headless: false }"), "the action must send only headless:false");
  assert.ok(!/patch: \{ headless: false, humanMode: true \}/.test(source), "it must not re-enable humanMode");
});

/* ------------------------------------------------------------------------- *
 * 9. A real page: what the site sees (skipped when no browser is installed)
 * ------------------------------------------------------------------------- */
const real = { attempted: false, skipped: "", page: null, request: null };

const server = createServer((req, res) => {
  real.request = {
    userAgent: req.headers["user-agent"] || "",
    acceptLanguage: req.headers["accept-language"] || "",
    secChUa: req.headers["sec-ch-ua"] || "",
    secChUaPlatform: req.headers["sec-ch-ua-platform"] || ""
  };
  res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
  res.end("<!doctype html><meta charset=utf-8><title>human-mode</title><p>human mode</p>");
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const port = server.address().port;

const PROBE =
  "JSON.stringify({webdriver:navigator.webdriver,ua:navigator.userAgent,language:navigator.language," +
  "languages:navigator.languages,timezone:Intl.DateTimeFormat().resolvedOptions().timeZone," +
  "ownWebdriverProperty:Object.getOwnPropertyDescriptor(navigator,'webdriver') ? true : false})";

const launched = await launchChrome({ headless: true, profileDir: PROFILE_DIR, locale: "ca-ES" }).catch((error) => ({
  error: String((error && error.message) || error)
}));

if (!launched || !launched.wsUrl) {
  real.skipped = (launched && launched.error) || "no Chromium-based browser on this host";
} else {
  real.attempted = true;
  const cdp = new CdpClient(launched.wsUrl);
  await cdp.connect();
  try {
    let version = "";
    try {
      const info = await cdp.send("Browser.getVersion");
      version = (String((info && info.product) || "").match(/(\d+\.\d+\.\d+\.\d+)/) || [])[1] || "";
    } catch {}
    const profile = humanProfileFor({ version, locale: "ca-ES", timezone: "Europe/Madrid" });
    const page = await cdp.createPage("http://127.0.0.1:" + port + "/", {
      newWindow: true,
      prepare: (sessionId) => applyHumanProfile(cdp, sessionId, profile)
    });
    await new Promise((r) => setTimeout(r, 900));
    const probe = await cdp.send("Runtime.evaluate", { expression: PROBE, returnByValue: true }, page.sessionId);
    real.page = JSON.parse((probe && probe.result && probe.result.value) || "{}");
    assert.equal(real.page.webdriver, false, "navigator.webdriver must be false in the page itself");
    assert.equal(real.page.ownWebdriverProperty, false, "the patch must not leave an own property on navigator");
    assert.ok(!/HeadlessChrome/.test(real.page.ua), "navigator.userAgent must not say HeadlessChrome");
    assert.equal(real.page.language, "ca-ES");
    assert.equal(real.page.timezone, "Europe/Madrid");
    assert.ok(real.request && real.request.userAgent && !/HeadlessChrome/.test(real.request.userAgent), "the HTTP request must carry the human UA");
    assert.equal(real.request.userAgent, profile.userAgent, "the wire UA is the one applyHumanProfile set");
    assert.match(real.request.acceptLanguage, /^ca-ES,ca(;q=0\.9)?$/, "Accept-Language follows the configured locale");
    assert.ok(/Chromium/.test(real.request.secChUa), "sec-ch-ua carries the client hints");
    assert.ok(real.request.secChUaPlatform.length > 0, "sec-ch-ua-platform is advertised too");
    checks.push("a real page sees navigator.webdriver === false, no own descriptor, the human UA, ca-ES and Europe/Madrid");
  } finally {
    cdp.close();
    await stopChrome(launched.wsUrl, launched.pid);
  }
}

/* ------------------------------------------------------------------------- *
 * 10. Restart on the same profile, and a device preset on the live page
 * ------------------------------------------------------------------------- */
const restart = { attempted: real.attempted, profileDir: RESTART_DIR, recovered: false, reusedProfileDir: false, deviceSwitch: false };
if (real.attempted) {
  const baseConfig = {
    headless: true,
    profileDir: restart.profileDir,
    humanMode: true,
    locale: "ca-ES",
    timezone: "Europe/Madrid",
    autoLaunch: true,
    homeUrl: "http://127.0.0.1:" + port + "/"
  };
  const before = new AnnotateBrowserService({ getConfig: () => ({ ...baseConfig }) });
  const first = await before.status();
  const firstInfo = before.info();
  await before.shutdown();
  // Same profile, new service instance: exactly what the panel does after the
  // «open a visible window» action (settings route -> shutdown -> status -> relaunch).
  const after = new AnnotateBrowserService({ getConfig: () => ({ ...baseConfig }) });
  const second = await after.status();
  const secondInfo = after.info();
  restart.recovered = !!(first.ok && second.ok && second.human && second.human.enabled);
  restart.firstProfileDir = (firstInfo.launched && firstInfo.launched.profileDir) || "";
  restart.secondProfileDir = (secondInfo.launched && secondInfo.launched.profileDir) || "";
  restart.reusedProfileDir = !!restart.firstProfileDir && restart.firstProfileDir === restart.secondProfileDir;
  assert.ok(first.ok, "first connect must work");
  assert.ok(second.ok, "the panel session must come back after the restart");
  assert.equal(second.human.enabled, true);
  assert.equal(second.human.locale, "ca-ES");
  if (restart.firstProfileDir && restart.secondProfileDir) {
    assert.equal(restart.secondProfileDir, restart.profileDir);
    assert.ok(restart.reusedProfileDir, "the restart must reuse the same profileDir");
    checks.push("a restart reuses the same profileDir and the panel session recovers");
  }

  // Live device switch: the page really reports the device UA, and responsive
  // really brings the human UA back.
  const readUa = async () => {
    const res = await after.cdp.send("Runtime.evaluate", { expression: "navigator.userAgent", returnByValue: true }, after.page.sessionId);
    return (res && res.result && res.result.value) || "";
  };
  await after.setDevice("mobile", { reload: false });
  const mobileUa = await readUa();
  assert.equal(mobileUa, DEVICE_PRESETS.mobile.ua, "the page sees the device UA after setDevice('mobile')");
  await after.setDevice("responsive", { reload: false });
  const backUa = await readUa();
  assert.ok(!/Mobile|iPhone|Android/.test(backUa), "responsive restores the human UA on the page");
  assert.match(backUa, /Chrome\//);
  restart.deviceSwitch = mobileUa === DEVICE_PRESETS.mobile.ua && backUa === second.human.userAgent;
  assert.equal(restart.deviceSwitch, true, "the device switch round-trips on the live page");
  checks.push("setDevice('mobile') changes the page UA, responsive restores the human one");
  // T10-F2: «open a visible window» no longer forces humanMode on, so a user who
  // turned it off still has it off after that restart (same profile, new launch).
  const offConfig = { ...baseConfig, humanMode: false };
  const offBefore = new AnnotateBrowserService({ getConfig: () => ({ ...offConfig }) });
  const offFirst = await offBefore.status();
  await offBefore.shutdown();
  const offAfter = new AnnotateBrowserService({ getConfig: () => ({ ...offConfig }) });
  const offSecond = await offAfter.status();
  assert.equal(offFirst.human.enabled, false, "humanMode off must stay off before the restart");
  assert.equal(offSecond.ok, true);
  assert.equal(offSecond.human.enabled, false, "humanMode off must survive the restart");
  assert.equal(offSecond.human.overridesUserAgent, false);
  restart.humanModeOffKept = true;
  checks.push("a restart keeps humanMode off (the visible-window action no longer re-enables it)");
  await offAfter.shutdown();
  await after.shutdown();
}

await new Promise((resolve) => server.close(resolve));
removeProfileDirs([PROFILE_DIR, RESTART_DIR]);

console.log(
  JSON.stringify(
    {
      ok: true,
      checks: checks.length,
      names: checks,
      realPage: real,
      restart,
      ua: uaFor("142.0.7339.80"),
      defaultLocale: DEFAULT_LOCALE,
      profileDir: PROFILE_DIR
    },
    null,
    1
  )
);
