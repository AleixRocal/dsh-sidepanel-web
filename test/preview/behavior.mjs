/**
 * UI behaviour smoke test for the two regressions that are easy to reintroduce:
 *   1. Esc must leave annotate mode (focus is not on the panel root).
 *   2. An inserted annotation must attach its crop as an image preview, not
 *      only a path in the text.
 *
 * Runs the real lib/client.js against the preview mock backend.
 *
 *   node test/preview/behavior.mjs
 *
 * Needs Node 22+ and Chromium (CHROME_PATH or a common path). The preview
 * server is started on port 7788 when it is not already running.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { CdpClient } from "../../lib/cdp.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 7788);
const BASE = `http://127.0.0.1:${PORT}`;
const CHROME =
  process.env.CHROME_PATH ||
  [
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/usr/bin/google-chrome",
    "/usr/bin/chromium",
    `${process.env.HOME}/.cache/ms-playwright/chromium-1248/chrome-linux64/chrome`
  ].find((p) => existsSync(p)) ||
  "google-chrome";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function serverUp() {
  try {
    return (await fetch(`${BASE}/harness.html`, { method: "HEAD" })).ok;
  } catch {
    return false;
  }
}

async function ensureServer() {
  if (await serverUp()) return null;
  const child = spawn(process.execPath, [join(HERE, "server.mjs")], {
    env: { ...process.env, PORT: String(PORT) },
    stdio: "ignore"
  });
  for (let i = 0; i < 60; i += 1) {
    await sleep(120);
    if (await serverUp()) return child;
  }
  child.kill();
  throw new Error(`preview server did not start on ${BASE}`);
}

async function main() {
  const server = await ensureServer();
  const port = 9341;
  const chrome = spawn(CHROME, [
    "--headless=new",
    "--no-sandbox",
    `--remote-debugging-port=${port}`,
    `--user-data-dir=${join(HERE, ".chrome-profile")}`,
    "--no-first-run",
    "--no-default-browser-check",
    "--hide-scrollbars",
    "--disable-gpu",
    "about:blank"
  ], { stdio: "ignore" });

  let version = null;
  for (let i = 0; i < 80; i += 1) {
    try {
      version = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json();
      break;
    } catch {
      await sleep(200);
    }
  }
  if (!version) {
    chrome.kill();
    throw new Error(`Chrome did not start (${CHROME})`);
  }

  const client = new CdpClient(version.webSocketDebuggerUrl, { timeoutMs: 25000 });
  await client.connect();
  const page = await client.attachPage({ createUrl: "about:blank" });
  const sid = page.sessionId;
  await client.send("Page.enable", {}, sid);
  await client.send("Runtime.enable", {}, sid);
  await client.send("Emulation.setDeviceMetricsOverride", { width: 900, height: 900, deviceScaleFactor: 1, mobile: false }, sid);

  const states = [
    { state: "esc", extra: "" },
    { state: "insert", extra: "" },
    // Native carrier: local URL -> iframe proxy -> overlay forwards Esc.
    { state: "esc-native", extra: `&url=${encodeURIComponent("http://shop.local/checkout")}` },
    // Explicit override: a public URL with the per-origin "native" preference
    // saved must still mount the proxy iframe, with the f. token and warning.
    { state: "force-native", extra: `&url=${encodeURIComponent("https://shop.example.com/checkout")}&force-native=1` },
    // The same override through the real UI: open ⋯ and click the menu item.
    { state: "force-native-menu", extra: `&url=${encodeURIComponent("https://shop.example.com/checkout")}` },
    // Native Insert path: pick, note, add to list, Insert -> one composite.
    { state: "insert-native", extra: `&url=${encodeURIComponent("http://shop.local/checkout")}` },
    // Error state -> the panel's own Browser settings dialog (the only way to
    // set chromePath in a packaged DSH desktop build).
    { state: "error", extra: "&open-settings=1" },
    // The plugin's own configuration page (Plugins → dsh-sidepanel-web):
    // detect, browse the filesystem, pick the executable, save.
    { state: "config", extra: "&config=1" },
    // DSH 0.3.0-rc.4: the body receives sessionId + useTabInfo/useSessions,
    // never flat visible/workspacePath props. These pin the rc.4 bridge.
    { state: "rc4-hidden-native", extra: `&visible=0&url=${encodeURIComponent("http://shop.local/checkout")}` },
    { state: "rc4-hidden-cdp", extra: "&visible=0" },
    { state: "rc4-hide-armed", extra: "" },
    { state: "rc4-two-tabs", extra: "" },
    { state: "app-lease", extra: `&visible=0&url=${encodeURIComponent("https://app.example.com/checkout")}` },
    { state: "rc4-nav", extra: `&url=${encodeURIComponent("https://nav.example.com/a")}` }
  ];
  const results = {};
  for (const { state, extra } of states) {
    await client.send("Page.navigate", {
      url: `${BASE}/harness.html?state=${state}&w=760&h=900&chrome=0&lang=en${extra}`
    }, sid);
    let ready = false;
    for (let i = 0; i < 160; i += 1) {
      await sleep(120);
      try {
        const r = await client.send("Runtime.evaluate", { expression: "window.__ready === true", returnByValue: true }, sid);
        if (r.result && r.result.value) { ready = true; break; }
      } catch {
        /* navigating */
      }
    }
    assert.ok(ready, `${state}: harness never became ready`);
    const out = await client.send(
      "Runtime.evaluate",
      { expression: "JSON.stringify(window.__rc4 || window.__esc || window.__insert || window.__escNative || window.__forceNative || window.__insertNative || window.__settings || window.__config || null)", returnByValue: true },
      sid
    );
    results[state] = JSON.parse(out.result.value);
    const metrics = await (await fetch(`${BASE}/__last`)).json();
    if (results[state]) results[state].metrics = metrics;
    else results[state] = { metrics };
    if (state === "error") results.errorStateSettings = results[state];
    if (state === "config") results.configPage = results[state];
  }

  assert.ok(results.esc, "esc: no result");
  assert.equal(results.esc.before, "true", "esc: annotate mode was not armed first");
  assert.equal(results.esc.after, "false", "esc: Escape did not leave annotate mode");

  assert.ok(results["esc-native"], "esc-native: no result");
  assert.equal(results["esc-native"].error, null, "esc-native: overlay dispatch failed");
  assert.equal(results["esc-native"].before, true, "esc-native: annotate mode was not armed first");
  assert.equal(results["esc-native"].after, false, "esc-native: Escape inside the iframe did not leave annotate mode");

  assert.ok(results["force-native"], "force-native: no result");
  assert.equal(results["force-native"].root, true, "force-native: the native panel did not mount");
  assert.equal(results["force-native"].frame, true, "force-native: the proxy iframe did not mount");
  assert.equal(results["force-native"].warn, true, "force-native: the same-origin warning is missing");
  assert.ok(
    results["force-native"].src.startsWith("/api/sidepanel-web/p/f."),
    `force-native: proxy token is not forced (${results["force-native"].src})`
  );

  assert.ok(results["force-native-menu"], "force-native-menu: no result");
  assert.equal(results["force-native-menu"].found, true, "force-native-menu: the Force native view item was not rendered");
  assert.equal(results["force-native-menu"].frame, true, "force-native-menu: the proxy iframe did not mount");
  assert.equal(results["force-native-menu"].warn, true, "force-native-menu: the same-origin warning is missing");
  assert.ok(
    results["force-native-menu"].src.startsWith("/api/sidepanel-web/p/f."),
    `force-native-menu: proxy token is not forced (${results["force-native-menu"].src})`
  );

  assert.ok(results.insert, "insert: no result");
  // The chat block is compact: the note is the headline, then element,
  // selector, page and the structured detail pointer. No HTML/styles dump and
  // no screenshot path — the image is attached separately.
  const insertDraft = results.insert.draft || "";
  assert.ok(
    insertDraft.includes('[Annotation 1] "Make the primary action sticky on mobile"'),
    `insert: the note must headline the block (${insertDraft})`
  );
  assert.match(insertDraft, /· Element: button#place-order/, "insert: the element is missing");
  // The mock's file path depends on os.tmpdir(); only the pointer shape is ours.
  assert.match(insertDraft, /· Details JSON: .*annotation\.json#1$/m, "insert: the detail pointer is missing");
  assert.ok(!/· HTML:|· Styles:|Screenshot:|<button/i.test(insertDraft), "insert: the block must stay compact");
  assert.ok(Array.isArray(results.insert.attached) && results.insert.attached.length > 0, "insert: no attachment id reached the composer");
  assert.ok(results.insert.draftFiles && results.insert.draftFiles.length > 0, "insert: conversation.createDrafts received no file");
  assert.equal(results.insert.draftFiles.length, 1, "insert: expected exactly one annotated image, not one per pick");
  assert.equal(results.insert.draftFiles[0].name, "annotations.png", "insert: the attached image is not the composite");
  assert.equal(results.insert.draftFiles[0].type, "image/png", "insert: composite is not an image/png File");
  assert.ok(results.insert.draftFiles[0].size > 0, "insert: composite File is empty");
  // DSH 0.3.0-rc.4: createDrafts(sessionId, files, uploadImages) takes a third
  // argument; an omitted/falsy value leaves the image draft without an upload.
  assert.ok(Array.isArray(results.insert.createDraftsCalls) && results.insert.createDraftsCalls.length === 1, "insert: expected one createDrafts call");
  assert.equal(results.insert.createDraftsCalls[0].sessionId, "preview-session", "insert: createDrafts lost the slot sessionId");
  assert.equal(results.insert.createDraftsCalls[0].uploadImages, true, "insert: rc.4 createDrafts must be told to upload the image (uploadImages=true)");
  assert.ok(results.insert.metrics.statusSessions.every((id) => id === "preview-session"), "insert: status requests lost the rc.4 sessionId");
  assert.ok(results["insert-native"], "insert-native: no result");
  assert.equal(results["insert-native"].error, null, "insert-native: picking inside the iframe failed");
  assert.equal(results["insert-native"].picked, true, "insert-native: the fixture button was not picked");
  const nativeDraft = results["insert-native"].draft || "";
  assert.equal(
    nativeDraft.split("\n")[0],
    '[Annotation 1] "Make the primary action sticky on mobile"',
    `insert-native: the note must be the headline (${nativeDraft.split("\n")[0]})`
  );
  assert.match(nativeDraft, /· Element: button#cta/, "insert-native: the element is missing");
  assert.match(nativeDraft, /· Selector: #cta/, "insert-native: the selector is missing");
  assert.match(nativeDraft, /· Details JSON: .*annotation\.json#1$/m, "insert-native: the detail pointer is missing");
  assert.ok(!/· HTML:|· Styles:|Screenshot:|<button/i.test(nativeDraft), "insert-native: the block must stay compact");
  assert.equal(results["insert-native"].files.length, 1, "insert-native: expected exactly one annotated image");
  assert.equal(results["insert-native"].files[0].name, "annotations.png", "insert-native: the image is not the composite");
  assert.equal(results["insert-native"].files[0].type, "image/png", "insert-native: composite is not a PNG");
  assert.ok(results["insert-native"].attached.length > 0, "insert-native: no attachment reached the composer");
  assert.ok(Array.isArray(results["insert-native"].createDraftsCalls) && results["insert-native"].createDraftsCalls.length === 1, "insert-native: expected one createDrafts call");
  assert.equal(results["insert-native"].createDraftsCalls[0].uploadImages, true, "insert-native: rc.4 createDrafts must receive uploadImages=true");
  assert.equal(results["insert-native"].createDraftsCalls[0].fileCount, 1, "insert-native: one composite File must be handed to createDrafts");

  // The native image must be captured from the proxy path the iframe shows,
  // not from a second direct render (that is what breaks redirected ports).
  const last = await (await fetch(`${BASE}/__last`)).json();
  assert.ok(last.composite, "insert-native: no composite request was recorded");
  assert.match(
    String(last.composite.proxyPath || ""),
    /^\/api\/sidepanel-web\/p\//,
    "insert-native: the composite did not go through the proxy"
  );
  assert.match(String(last.composite.url || ""), /shop\.local/, "insert-native: the real page URL was lost");
  assert.ok(!last.composite.proxyPath.includes("undefined"), "insert-native: the proxy path is malformed");

  // Error state -> Browser settings: the panel is the only place to set
  // chromePath in a packaged DSH desktop build, so the whole round trip has to
  // work from the real UI: open, pick a detected browser, save, reach the host.
  assert.ok(results.errorStateSettings || results.settings, "settings: no result");
  const cfg = results.errorStateSettings || results.settings;
  assert.equal(cfg.opened, true, "settings: the connection error has no settings entry point");
  assert.equal(cfg.modal, true, `settings: the dialog did not open (${cfg.error || ""})`);
  assert.ok(cfg.chips >= 1, "settings: the detected browsers were not listed");
  // The host decides where a browser lives: assert the shape and that the pick
  // survives the round trip, never a distribution's file layout.
  assert.match(String(cfg.path), /[\\/](google-chrome|chromium|chrome\.exe)$/i, `settings: the candidate did not fill the field (${cfg.path})`);
  assert.ok(cfg.saved && cfg.saved.chromePath === cfg.path, `settings: the patch never reached the host (${JSON.stringify(cfg.saved)})`);
  assert.equal(cfg.closed, true, "settings: the dialog stayed open after saving");

  // The plugin's configuration page must detect, let the user browse to a
  // binary, and persist the choice - the whole point of the page.
  assert.ok(results.configPage, "config page: no result");
  const cfgPage = results.configPage;
  assert.equal(cfgPage.error, null, `config page: script failed (${cfgPage.error})`);
  assert.ok(cfgPage.chips >= 1, "config page: Detect listed no browser");
  assert.match(String(cfgPage.detected), /[\\/](google-chrome|chromium|chrome\.exe)$/i, `config page: the detected chip did not fill the field (${cfgPage.detected})`);
  const detectedName = cfgPage.detected.split(/[\\/]/).pop();
  assert.ok(cfgPage.browsed.includes(detectedName), `config page: the file browser did not list ${detectedName} (${cfgPage.browsed})`);
  assert.equal(cfgPage.picked, cfgPage.detected, `config page: picking an executable did not fill the field (${cfgPage.picked})`);
  assert.ok(cfgPage.saved && cfgPage.saved.chromePath === cfgPage.detected, `config page: the choice never reached the host (${JSON.stringify(cfgPage.saved)})`);
  assert.equal(cfgPage.summary, true, "config page: saving showed no confirmation");
  console.log(`  plugin config page: ${cfgPage.chips} detected, browsed ${cfgPage.browsed.length}, saved ${cfgPage.saved.chromePath}`);
  console.log(`  browser settings dialog: ${cfg.chips} detected, saved ${cfg.saved.chromePath}`);

  // ---- DSH 0.3.0-rc.4 client contracts -------------------------------------
  const hiddenNative = results["rc4-hidden-native"];
  assert.ok(hiddenNative.root && hiddenNative.frame, "rc4-hidden-native: the hidden native carrier must stay mounted");
  assert.equal(hiddenNative.metrics.statusCount, 0, "rc4-hidden-native: a hidden native tab polled /status");
  assert.equal(hiddenNative.metrics.shots, 0, "rc4-hidden-native: a hidden native tab requested shots");
  assert.deepEqual(hiddenNative.metrics.statusSessions, [], "rc4-hidden-native: a hidden native tab claimed the active session");

  const hiddenCdp = results["rc4-hidden-cdp"];
  assert.equal(hiddenCdp.before.status, 0, "rc4-hidden-cdp: hidden tab polled /status");
  assert.equal(hiddenCdp.before.shots, 0, "rc4-hidden-cdp: hidden tab polled /shot");
  assert.ok(hiddenCdp.after.status >= 1, "rc4-hidden-cdp: showing the tab again did not resume /status");
  assert.ok(
    hiddenCdp.after.sessions.length >= 1 && hiddenCdp.after.sessions.every((id) => id === "preview-session"),
    `rc4-hidden-cdp: status requests lost the rc.4 sessionId (${JSON.stringify(hiddenCdp.after.sessions)})`
  );

  const hideArmed = results["rc4-hide-armed"];
  assert.equal(hideArmed.before, "true", "rc4-hide-armed: annotate mode was not armed first");
  assert.equal(hideArmed.after, "false", "rc4-hide-armed: hiding the rc.4 tab did not disarm annotation mode");

  const twoTabs = results["rc4-two-tabs"];
  assert.ok(twoTabs.rootA && twoTabs.rootB, "rc4-two-tabs: both kept-mounted tabs must render");
  assert.ok(
    twoTabs.metrics.statusSessions.length >= 2,
    `rc4-two-tabs: expected the visible tab to keep polling (${JSON.stringify(twoTabs.metrics.statusSessions)})`
  );
  assert.ok(
    twoTabs.metrics.statusSessions.every((id) => id === "session-a"),
    `rc4-two-tabs: a hidden tab hijacked activeSid (${JSON.stringify(twoTabs.metrics.statusSessions)})`
  );

  const appLease = results["app-lease"];
  assert.equal(appLease.root, true, "app-lease: the native app carrier did not mount");
  assert.equal(appLease.keys[0], "cwd:/workspace/preview", `app-lease: rc.4 lost the workspace cwd in the lease key (${JSON.stringify(appLease.keys)})`);
  assert.equal(appLease.metrics.statusCount, 0, "app-lease: a hidden app carrier polled /status");

  const navState = results["rc4-nav"];
  assert.deepEqual(navState.first, ["https://nav.example.com/a"], "rc4-nav: initial params.url was not navigated");
  assert.equal(navState.sawStatusA, true, "rc4-nav: the stub status never reported the page after navigating to a");
  assert.deepEqual(
    navState.second,
    ["https://nav.example.com/a", "https://nav.example.com/b"],
    "rc4-nav: a params.url change with revision bump was not navigated"
  );
  assert.equal(navState.sawStatusB, true, "rc4-nav: the stub status never reported the page after navigating to b");
  assert.equal(navState.pageUrl, "https://nav.example.com/b", "rc4-nav: the mock page did not settle on b");
  assert.equal(navState.lastStatusPage, "https://nav.example.com/b", "rc4-nav: status did not reflect the current page b");
  assert.deepEqual(
    navState.third,
    ["https://nav.example.com/a", "https://nav.example.com/b"],
    "rc4-nav: a revision bump whose params.url is already the current page must be a no-op (current === wanted)"
  );
  assert.ok(
    navState.metrics.statusSessions.length > 0 && navState.metrics.statusSessions.every((id) => id === "preview-session"),
    `rc4-nav: status requests lost the rc.4 sessionId (${JSON.stringify(navState.metrics.statusSessions)})`
  );

  console.log("behavior: ok");
  console.log("  Esc leaves annotate mode (CDP):", results.esc.before, "->", results.esc.after);
  console.log("  Esc leaves annotate mode (native iframe):", results["esc-native"].before, "->", results["esc-native"].after);
  console.log("  forced native on a public URL:", results["force-native"].src.split("?")[0], "warn:", results["force-native"].warn);
  console.log("  forced native via the ⋯ menu:", results["force-native-menu"].src.split("?")[0], "item:", results["force-native-menu"].found);
  const annotationLine = insertDraft.split("\n").find((line) => line.startsWith("[Annotation")) || insertDraft.split("\n")[0];
  console.log("  compact insertion:", JSON.stringify(annotationLine));
  console.log("  composite through proxy:", last.composite.proxyPath.split("?")[0]);
  console.log("  image attached:", results.insert.draftFiles[0], "ids:", results.insert.attached.join(","));
  console.log("  rc.4 hidden native status requests:", hiddenNative.metrics.statusCount);
  console.log("  rc.4 hidden->visible CDP status:", hiddenCdp.before.status, "->", hiddenCdp.after.status);
  console.log("  rc.4 hide disarms annotation:", hideArmed.before, "->", hideArmed.after);
  console.log("  rc.4 active-session headers:", JSON.stringify(twoTabs.metrics.statusSessions));
  console.log("  rc.4 app lease key:", appLease.keys[0]);
  console.log("  rc.4 navigation revisions:", JSON.stringify(navState.third));
  console.log("  rc.4 createDrafts uploadImages:", results.insert.createDraftsCalls[0].uploadImages);

  client.close();
  chrome.kill("SIGTERM");
  if (server) server.kill("SIGTERM");
  await sleep(250);
}

main().catch((error) => {
  console.error("behavior failed:", error);
  process.exit(1);
});
