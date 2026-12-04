/**
 * Loaded-vs-disk build fingerprint.
 *
 * Unit half: clean, modified, added, removed, a mtime-only touch (no warning),
 * an empty baseline (must never warn), a transient I/O error (must not drop a
 * path) and a clean poll that reads no file content at all.
 * Endpoint half: the real plugin, copied to a temp dir, driven through a stub
 * host — never touch lib/ itself.
 */
import assert from "node:assert/strict";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { readdir, readFile, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { diff, snapshot, trackBaseline } from "../lib/build.js";

const PLUGIN = fileURLToPath(new URL("../", import.meta.url));

const put = (root, rel, body) => {
  const file = join(root, rel);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, body);
};

const cleanups = [];
const temp = (prefix) => {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  cleanups.push(dir);
  return dir;
};

/** A copy of the real plugin: its index.js imports its own lib/, so the test
 *  can modify the folder without touching the workspace. */
const pluginCopy = () => {
  const dir = temp("sidepanel-plugin-");
  cpSync(join(PLUGIN, "lib"), join(dir, "lib"), { recursive: true });
  cpSync(join(PLUGIN, "package.json"), join(dir, "package.json"));
  return dir;
};

/** Mount one copy of the plugin on a stub host and return a /status caller. */
const mount = async (dir) => {
  const mod = await import(pathToFileURL(join(dir, "lib/index.js")).href);
  const routes = new Map();
  mod.apply(
    {
      logger: null,
      effect(fn) {
        try {
          const off = fn();
          return typeof off === "function" ? off : () => {};
        } catch {
          return () => {};
        }
      },
      get() {
        return null;
      },
      webServer: {
        register(spec) {
          if (spec && spec.path) routes.set(spec.path, spec);
          return () => {};
        },
        getOrigin() {
          return "http://127.0.0.1:1";
        }
      },
      inject() {},
      slots: { inject() {}, register() {} },
      locale: { register() {}, bind() { return (s) => s; } },
      sidebarRightTabs: { register() {} }
    },
    // autoLaunch off: answering /status must never start a browser.
    { autoLaunch: false, headless: true }
  );
  const route = routes.get(mod.ROUTES.status);
  assert.ok(route && typeof route.handler === "function", "the status route was not registered");
  const call = async () => {
    const reply = { code: 0, body: "" };
    await route.handler(
      { url: mod.ROUTES.status, headers: {} },
      { writeHead(code) { reply.code = code; }, setHeader() {}, end(body) { reply.body = String(body || ""); } }
    );
    assert.equal(reply.code, 200, "the status route did not answer 200");
    return JSON.parse(reply.body);
  };
  return { mod, call, routes };
};

try {
  /* ---------------------------------------------------------------- unit half */
  const dir = temp("sidepanel-build-");
  put(dir, "package.json", JSON.stringify({ name: "dsh-sidepanel-web", version: "0.5.2" }));
  put(dir, "lib/index.js", "export const host = 1;\n");
  put(dir, "lib/client.js", "export const panel = 1;\n");
  put(dir, "assets/icon.png", "not really a png");

  const loaded = { ...(await snapshot(dir)), loadedAt: "2026-12-03T09:00:00.000Z" };
  assert.deepEqual(Object.keys(loaded.files).sort(), ["lib/client.js", "lib/index.js", "package.json"]);
  assert.match(loaded.files["lib/client.js"].sha, /^[0-9a-f]{64}$/);
  assert.equal(typeof loaded.files["lib/client.js"].size, "number");
  assert.deepEqual(await diff(loaded, dir), {
    stale: false,
    version: "0.5.2",
    diskVersion: "0.5.2",
    loadedAt: "2026-12-03T09:00:00.000Z",
    changes: []
  });

  // The poll cost: nothing moved, so no file content is read at all.
  let reads = 0;
  const counting = {
    readdir: (path, options) => readdir(path, options),
    stat: (path) => stat(path),
    readFile: async (path, encoding) => {
      reads += 1;
      return readFile(path, encoding);
    }
  };
  await diff(loaded, dir, counting);
  assert.equal(reads, 0, "a clean poll must not read file contents");

  // A touched mtime re-hashes the file but must not report a change.
  utimesSync(join(dir, "lib/index.js"), new Date(), new Date(Date.now() - 60000));
  assert.deepEqual((await diff(loaded, dir)).changes, []);

  put(dir, "lib/client.js", "export const panel = 2;\n");
  put(dir, "lib/shim.js", "export const shim = 1;\n");
  rmSync(join(dir, "lib/index.js"));
  assert.deepEqual(await diff(loaded, dir), {
    stale: true,
    version: "0.5.2",
    diskVersion: "0.5.2",
    loadedAt: "2026-12-03T09:00:00.000Z",
    changes: [
      { path: "lib/client.js", kind: "modified" },
      { path: "lib/index.js", kind: "removed" },
      { path: "lib/shim.js", kind: "added" }
    ]
  });

  // A version bump on disk is the case the notice explains: the process keeps
  // the version it loaded, and the diff names the one the folder carries now.
  const versionDir = temp("sidepanel-version-");
  put(versionDir, "package.json", JSON.stringify({ name: "dsh-sidepanel-web", version: "0.5.2" }));
  put(versionDir, "lib/page.js", "export const page = 1;\n");
  const versionLoaded = { ...(await snapshot(versionDir)), loadedAt: "2026-12-03T09:00:00.000Z" };
  put(versionDir, "package.json", JSON.stringify({ name: "dsh-sidepanel-web", version: "0.5.3" }));
  const bumped = await diff(versionLoaded, versionDir);
  assert.equal(bumped.version, "0.5.2", "the loaded version stays what the process read");
  assert.equal(bumped.diskVersion, "0.5.3", "the diff reports the version on disk");
  assert.equal(bumped.stale, true, "a new package.json version is a change");
  assert.deepEqual(bumped.changes, [{ path: "package.json", kind: "modified" }]);

  // Baseline that could not be read: "everything is new" would be a permanent warning.
  assert.deepEqual(await diff({ version: "0.5.2", loadedAt: "2026-12-03T09:00:00.000Z", files: {} }, dir), {
    stale: false,
    version: "0.5.2",
    diskVersion: "0.5.2",
    loadedAt: "2026-12-03T09:00:00.000Z",
    changes: []
  });
  assert.deepEqual(await snapshot(join(dir, "does-not-exist")), { version: "", files: {} });

  // Transient I/O errors are not changes: client.js stays untouched (not removed,
  // not modified) while a real change to another file is still reported.
  const stuck = (path) => String(path).endsWith("client.js");
  const io = {
    readdir: (path, options) => readdir(path, options),
    stat: async (path) => {
      if (stuck(path)) throw Object.assign(new Error("EBUSY: resource busy"), { code: "EBUSY" });
      return stat(path);
    },
    readFile: async (path, encoding) => {
      if (stuck(path)) throw Object.assign(new Error("EBUSY: resource busy"), { code: "EBUSY" });
      return readFile(path, encoding);
    }
  };
  put(dir, "lib/index.js", "export const host = 1;\n");
  put(dir, "lib/client.js", "export const panel = 9;\n");
  const reloaded = { ...(await snapshot(dir)), loadedAt: "2026-12-03T10:00:00.000Z" };
  put(dir, "lib/index.js", "export const host = 2;\n");
  put(dir, "lib/client.js", "export const panel = 3;\n");
  assert.deepEqual((await diff(reloaded, dir, io)).changes, [{ path: "lib/index.js", kind: "modified" }]);
  const blind = await snapshot(dir, io);
  assert.equal(blind.files["lib/client.js"].sha, "", "an unreadable file keeps its slot, without a digest");

  // The tracker's baseline is taken when it is created (import time), and a
  // snapshot it could not complete is dropped so the next read retries.
  let busy = true;
  let scans = 0;
  const wobbling = {
    readdir: (path, options) => {
      scans += 1;
      return readdir(path, options);
    },
    stat: async (path) => {
      if (busy && String(path).endsWith("client.js")) throw Object.assign(new Error("EBUSY"), { code: "EBUSY" });
      return stat(path);
    },
    readFile: async (path, encoding) => {
      if (busy && String(path).endsWith("client.js")) throw Object.assign(new Error("EBUSY"), { code: "EBUSY" });
      return readFile(path, encoding);
    }
  };
  const track = trackBaseline(dir, wobbling);
  assert.ok(scans > 0, "the baseline must be taken when the tracker is created, not on the first read");
  assert.equal(await track(), null, "an incomplete snapshot must not be cached as the baseline");
  busy = false;
  const recoveredBaseline = await track();
  assert.ok(recoveredBaseline && recoveredBaseline.files["lib/client.js"].sha, "the next read must retry after a failed snapshot");

  /* ------------------------------------------------------------ endpoint half */
  const plugin = pluginCopy();
  const { call, mod, routes } = await mount(plugin);

  const first = (await call()).build;
  assert.deepEqual(Object.keys(first || {}).sort(), ["changes", "diskVersion", "loadedAt", "stale", "version"]);
  assert.equal(first.stale, false, "a freshly loaded build must not be stale");
  const diskVersion = JSON.parse(readFileSync(join(plugin, "package.json"), "utf8")).version;
  assert.equal(first.version, diskVersion, "the endpoint reports the version on disk");
  assert.match(first.loadedAt, /^\d{4}-\d{2}-\d{2}T/);
  assert.deepEqual(first.changes, []);

  // R3: the plugin config page learns about a rejected UA from the same route.
  const settingsRoute = routes.get(mod.ROUTES.settings);
  assert.ok(settingsRoute && typeof settingsRoute.handler === "function", "the settings route was not registered");
  const settingsReply = { code: 0, body: "" };
  await settingsRoute.handler(
    { method: "GET", url: mod.ROUTES.settings, headers: {} },
    { writeHead(code) { settingsReply.code = code; }, setHeader() {}, end(body) { settingsReply.body = String(body || ""); } }
  );
  assert.equal(settingsReply.code, 200, "the settings route did not answer 200");
  const settingsBody = JSON.parse(settingsReply.body);
  assert.equal(typeof settingsBody.human, "object", "the settings payload must carry the human state");
  assert.equal(typeof settingsBody.human.uaRejected, "boolean", "the config page needs uaRejected as a boolean");

  // Touch a lib file after the baseline: the same endpoint must say stale and
  // name the file. (mtime only first: that must stay quiet.)
  utimesSync(join(plugin, "lib/page.js"), new Date(), new Date(Date.now() - 60000));
  assert.equal((await call()).build.stale, false, "a touched mtime is not a new build");

  writeFileSync(join(plugin, "lib/page.js"), readFileSync(join(plugin, "lib/page.js"), "utf8") + "\n// hot update probe\n");
  const stale = (await call()).build;
  assert.equal(stale.stale, true, "a changed lib file must report stale");
  assert.deepEqual(stale.changes, [{ path: "lib/page.js", kind: "modified" }]);

  // The baseline is taken at import: a file replaced before the first /status is
  // a change, not the loaded build. Waiting on the exported baseline keeps the
  // race out of the fixture.
  const early = pluginCopy();
  const earlyMount = await mount(early);
  await earlyMount.mod.loadedBuild();
  writeFileSync(join(early, "lib/page.js"), readFileSync(join(early, "lib/page.js"), "utf8") + "\n// replaced before the first /status\n");
  const replaced = (await earlyMount.call()).build;
  assert.equal(replaced.stale, true, "a file replaced before the first poll must be reported");
  assert.deepEqual(replaced.changes, [{ path: "lib/page.js", kind: "modified" }]);
  writeFileSync(join(early, "lib/page.js"), readFileSync(join(early, "lib/page.js"), "utf8") + "\n// and now after it\n");
  assert.equal((await earlyMount.call()).build.stale, true, "a later change must still surface");

  console.log("build-smoke ok");
} finally {
  for (const dir of cleanups) rmSync(dir, { recursive: true, force: true });
}
