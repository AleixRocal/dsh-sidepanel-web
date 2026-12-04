/**
 * Loaded-vs-disk check for the plugin's own files.
 *
 * DSH keeps the modules it imported in memory. Overwriting lib/ on disk while it
 * runs leaves the old build active with nothing telling the user (2026-12-03: the
 * login fix was on disk, the panel kept the previous shim and logins failed).
 * `snapshot(dir)` freezes what a process loaded; `diff(loaded, dir)` compares it
 * with the folder as it is now. Both take everything from their arguments — dir
 * plus an injectable fs — so the same pair runs in a smoke test over any temp
 * directory and can be fault-injected.
 *
 * Cost: every call stats the shipped files, and a file is only read when its
 * size or mtime moved. A poll every few seconds stays a handful of stats.
 *
 * Safety: an empty baseline (the load-time snapshot could not be taken) never
 * turns every file into "added"; a transient EBUSY/EPERM never drops a path.
 */
import { createHash } from "node:crypto";
import { readFile, readdir, stat } from "node:fs/promises";
import { join, relative, sep } from "node:path";

/**
 * Bytes that change behaviour. Artwork is deliberately excluded: assets are
 * ~86% of the package, and a re-encode on install must not look like a new build.
 */
const TREES = ["lib"];
const FILES = ["package.json", "cordis.patch.yml"];

const DEFAULT_IO = { readdir, readFile, stat };

function slash(local) {
  return local.split(sep).join("/");
}

async function collect(dir, base, out, io) {
  let entries;
  try {
    entries = await io.readdir(dir, { withFileTypes: true });
  } catch {
    return;
  }
  entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  for (const entry of entries) {
    if (entry.name.startsWith(".") || entry.name === "node_modules") continue;
    const abs = join(dir, entry.name);
    if (entry.isDirectory()) await collect(abs, base, out, io);
    else if (entry.isFile()) out.add(slash(relative(base, abs)));
  }
}

/** Metadata for one path: {size, mtimeMs}, {error} when it cannot be stat'ed, null when it is not a file. */
async function lookup(file, io) {
  try {
    const info = await io.stat(file);
    return info.isFile() ? { size: info.size, mtimeMs: info.mtimeMs } : null;
  } catch (error) {
    return { error: String((error && error.code) || "EIO") };
  }
}

async function digest(file, io) {
  try {
    return createHash("sha256").update(await io.readFile(file)).digest("hex");
  } catch {
    return "";
  }
}

async function versionOf(root, io) {
  try {
    const pkg = JSON.parse(await io.readFile(join(root, "package.json"), "utf8"));
    return String((pkg && pkg.version) || "");
  } catch {
    return "";
  }
}

/** Every shipped path with its metadata; unreadable paths keep an {error} entry. */
async function scan(root, io) {
  const paths = new Set();
  for (const tree of TREES) await collect(join(root, tree), root, paths, io);
  for (const name of FILES) paths.add(name);
  const out = new Map();
  for (const path of paths) out.set(path, await lookup(join(root, path), io));
  return out;
}

/**
 * Frozen fingerprint of a build directory: { version, files } where files maps
 * every shipped path to { size, mtimeMs, sha }. A path whose bytes could not be
 * read keeps sha:"" instead of vanishing; diff() treats that as "unknown", never
 * as a change. An unreadable directory yields an empty snapshot, not a throw.
 */
export async function snapshot(dir, io = DEFAULT_IO) {
  const root = String(dir || "");
  if (!root) return { version: "", files: {} };
  const files = {};
  for (const [path, info] of await scan(root, io)) {
    // A path that is simply absent is not part of this build; one that exists
    // but cannot be read right now keeps its slot with an unknown digest.
    if (!info || info.error === "ENOENT") continue;
    if (info.error) {
      files[path] = { sha: "" };
      continue;
    }
    files[path] = { size: info.size, mtimeMs: info.mtimeMs, sha: await digest(join(root, path), io) };
  }
  return { version: await versionOf(root, io), files };
}

/**
 * Compare a snapshot taken at load time with the directory as it is now:
 * { stale, version, diskVersion, loadedAt, changes } where changes lists
 * { path, kind } with kind = modified | added | removed, sorted by path.
 * `version` is the build this process loaded, `diskVersion` the one the folder
 * carries now (the same string unless package.json itself changed). `loadedAt`
 * rides along on the loaded snapshot so the host records when that build was read.
 *
 * An empty baseline means the load-time snapshot failed: report nothing, because
 * "every file was added" would be a permanent warning.
 */
export async function diff(loaded, dir, io = DEFAULT_IO) {
  const root = String(dir || "");
  const before = (loaded && loaded.files) || {};
  const version = (loaded && loaded.version) || "";
  const loadedAt = (loaded && loaded.loadedAt) || "";
  const changes = [];
  let diskVersion = version;
  const known = Object.keys(before);
  if (root && known.length) {
    const now = await scan(root, io);
    for (const path of known) {
      const was = before[path] || {};
      // No digest at load: this path is unknown, not evidence of anything.
      if (!was.sha) continue;
      const current = now.get(path);
      if (!current) {
        const probe = await lookup(join(root, path), io);
        if (probe === null || (probe && probe.error === "ENOENT")) changes.push({ path, kind: "removed" });
        continue;
      }
      if (current.error) continue;
      if (current.size === was.size && current.mtimeMs === was.mtimeMs) continue;
      const sha = await digest(join(root, path), io);
      if (!sha) continue;
      if (sha !== was.sha) changes.push({ path, kind: "modified" });
    }
    for (const [path, info] of now) {
      if (info && !info.error && !(path in before)) changes.push({ path, kind: "added" });
    }
    changes.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
    // Reading package.json again is only honest when it actually moved: an
    // untouched manifest means the loaded version is the one on disk.
    const wasPkg = before["package.json"];
    const nowPkg = now.get("package.json");
    if (nowPkg && !nowPkg.error && (!wasPkg || nowPkg.size !== wasPkg.size || nowPkg.mtimeMs !== wasPkg.mtimeMs)) {
      diskVersion = (await versionOf(root, io)) || version;
    }
  }
  return { stale: changes.length > 0, version, diskVersion, loadedAt, changes };
}

/**
 * Baseline owned by one process: the first snapshot starts when this is called
 * (import time), and an incomplete result is not cached, so a busy disk retries
 * on the next poll instead of silencing the warning for the process lifetime.
 */
export function trackBaseline(dir, io = DEFAULT_IO) {
  let pending = null;
  const take = () => {
    pending = snapshot(dir, io)
      .then((frozen) => {
        const files = Object.values(frozen.files);
        if (files.length && files.every((file) => file.sha)) return frozen;
        // Empty or partially unreadable: no evidence of anything, and the
        // warning would stay silent forever if this became the baseline.
        pending = null;
        return null;
      })
      .catch(() => {
        pending = null;
        return null;
      });
    return pending;
  };
  take();
  return () => pending || take();
}
