#!/usr/bin/env node
/**
 * Read-only health check for a dsh-sidepanel-web checkout, and optionally for
 * one DSH host version and one profile directory.
 *
 * Usage:
 *   node scripts/doctor.mjs
 *   node scripts/doctor.mjs --host-version 0.3.0-rc.4
 *   node scripts/doctor.mjs --asar "<path to resources/app.asar>"
 *   node scripts/doctor.mjs --profile-root "<path to a DSH profile directory>"
 *   node scripts/doctor.mjs --json
 *
 * What it does:
 *   - checks the running Node version against package.json engines.node;
 *   - checks the manifest's files/exports and runs the offline docs checks
 *     from scripts/verify-docs.mjs;
 *   - checks compatibility.json against package.json, and (when a host version
 *     is supplied directly or read from an app.asar) reports whether the
 *     declared window admits it AND whether compatibility.json lists it as
 *     verified;
 *   - with --profile-root, reads that profile's package.json, cordis.patch.yml
 *     presence and node_modules/dsh-sidepanel-web/package.json, read-only.
 *
 * It never edits a profile, never launches DSH or a browser, and never uses the
 * network. Without --host-version or --asar the host verdict is reported as
 * "not evaluated", never guessed.
 *
 * Exit codes: 0 no failed check (warnings allowed), 1 at least one failed check,
 * 2 bad command line or unreadable project files.
 */
import { closeSync, existsSync, openSync, readFileSync, readSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { evaluateHost, loadProject, satisfies, verifyCompatibility } from "./compatibility.mjs";
import { verifyDocs } from "./verify-docs.mjs";

export const REPO_ROOT = dirname(dirname(fileURLToPath(import.meta.url)));

/**
 * Read one file from an Electron asar archive without extracting anything.
 * Layout used by Electron's asar: 16-byte prefix, header JSON at offset 16 with
 * length at offset 12, file data starting at 8 + header pickle size.
 */
export function readAsarFile(asarPath, innerPath) {
  const fd = openSync(asarPath, "r");
  try {
    const head = Buffer.alloc(16);
    if (readSync(fd, head, 0, 16, 0) !== 16) throw new Error("file is too short to be an asar archive");
    if (head.readUInt32LE(0) !== 4) throw new Error("unexpected asar prefix (not a standard asar archive)");
    const headerPickleSize = head.readUInt32LE(4);
    const headerStringSize = head.readUInt32LE(12);
    if (headerPickleSize < 8 || headerStringSize < 2 || headerStringSize > 64 * 1024 * 1024 || headerStringSize > headerPickleSize) {
      throw new Error("asar header sizes are not plausible");
    }
    const headerBytes = Buffer.alloc(headerStringSize);
    if (readSync(fd, headerBytes, 0, headerStringSize, 16) !== headerStringSize) throw new Error("truncated asar header");
    let header;
    try {
      header = JSON.parse(headerBytes.toString("utf8"));
    } catch (error) {
      throw new Error(`asar header is not JSON: ${error.message}`);
    }
    let node = header;
    for (const part of innerPath.split("/")) {
      node = node && node.files ? node.files[part] : null;
      if (!node) throw new Error(`${innerPath} was not found in the asar archive`);
    }
    if (node.files) throw new Error(`${innerPath} is a directory in the asar archive`);
    if (node.unpacked) throw new Error(`${innerPath} is stored unpacked outside the asar archive`);
    const offset = 8 + headerPickleSize + Number(node.offset);
    const size = Number(node.size);
    if (!Number.isFinite(offset) || !Number.isFinite(size) || size < 0) throw new Error("asar entry has no valid offset/size");
    const data = Buffer.alloc(size);
    if (size && readSync(fd, data, 0, size, offset) !== size) throw new Error("truncated asar entry");
    return data;
  } finally {
    closeSync(fd);
  }
}

/** Read the DSH desktop version from an app.asar's root package.json. */
export function hostVersionFromAsar(asarPath) {
  let pkg;
  try {
    pkg = JSON.parse(readAsarFile(asarPath, "package.json").toString("utf8"));
  } catch (error) {
    throw new Error(`cannot read the host version from ${asarPath}: ${error.message}`);
  }
  if (!pkg || typeof pkg.version !== "string" || !pkg.version.trim()) {
    throw new Error(`package.json in ${asarPath} has no version`);
  }
  return { version: pkg.version.trim(), packageName: typeof pkg.name === "string" ? pkg.name : "" };
}

function usage() {
  return [
    "Usage: node scripts/doctor.mjs [options]",
    "",
    "Read-only. Checks this checkout against package.json, compatibility.json and",
    "the docs checks; never edits a profile, launches a browser or uses the network.",
    "",
    "Options:",
    "  --host-version <version>   DSH host version to evaluate (e.g. 0.3.0-rc.4)",
    "  --asar <path>              app.asar of a packaged DSH install; its root",
    "                             package.json version is used as the host version",
    "  --profile-root <dir>       a DSH profile directory to inspect read-only",
    "  --json                     print machine-readable JSON",
    "  --help, -h                 show this help",
    "",
    "Examples:",
    "  node scripts/doctor.mjs --host-version 0.3.0-rc.4",
    '  node scripts/doctor.mjs --asar "%LOCALAPPDATA%\\Programs\\DeepSeek Harness\\resources\\app.asar"',
    '  node scripts/doctor.mjs --host-version 0.3.0-rc.4 --profile-root "%USERPROFILE%\\.dsh\\profiles\\web"',
    "",
    "A host listed in neither branch exits 1: outside the declared window DSH",
    "refuses the bundle; inside the window but not in compatibility.json it is",
    "admitted but unverified. Without --host-version/--asar the verdict is",
    "reported as not evaluated.",
  ].join("\n");
}

function parseArgs(argv) {
  const options = { hostVersion: null, asar: null, profileRoot: null, json: false, help: false };
  const takeValue = (name, inline, index) => {
    if (inline !== undefined) {
      if (!inline) throw new Error(`${name} needs a value`);
      return [inline, index];
    }
    const value = argv[index + 1];
    if (value === undefined || value.startsWith("--")) throw new Error(`${name} needs a value`);
    return [value, index + 1];
  };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    const eq = arg.indexOf("=");
    const name = arg.startsWith("--") && eq !== -1 ? arg.slice(0, eq) : arg;
    const inline = arg.startsWith("--") && eq !== -1 ? arg.slice(eq + 1) : undefined;
    if (name === "--help" || name === "-h") options.help = true;
    else if (name === "--json") options.json = true;
    else if (name === "--host-version") [options.hostVersion, index] = takeValue(name, inline, index);
    else if (name === "--asar") [options.asar, index] = takeValue(name, inline, index);
    else if (name === "--profile-root") [options.profileRoot, index] = takeValue(name, inline, index);
    else throw new Error(`unknown argument ${JSON.stringify(arg)}`);
  }
  return options;
}

function readJsonFile(path, label) {
  try {
    return { value: JSON.parse(readFileSync(path, "utf8")), error: "" };
  } catch (error) {
    return { value: null, error: `${label}: ${error.code === "ENOENT" ? "file not found" : error.message}` };
  }
}

function runChecks(root, options) {
  const results = [];
  const add = (group, name, status, detail = "") => {
    results.push({ group, name, status, detail: String(detail) });
  };
  let project;
  try {
    project = loadProject(root);
  } catch (error) {
    return { results, fatal: error.message };
  }
  const { pkg, compat } = project;

  /* -------------------------------------------------------------- runtime */
  const nodeRange = pkg.engines && pkg.engines.node;
  let nodeOk = false;
  let nodeDetail = "";
  try {
    nodeOk = typeof nodeRange === "string" && satisfies(process.version, nodeRange);
    nodeDetail = nodeOk ? "" : `package.json engines.node is ${JSON.stringify(nodeRange)}`;
  } catch (error) {
    nodeDetail = error.message;
  }
  add("runtime", `Node ${process.version} satisfies package.json engines.node ${JSON.stringify(nodeRange || null)}`, nodeOk ? "ok" : "fail", nodeDetail);

  /* ------------------------------------------------------------- manifest */
  const manifestProblems = [];
  if (pkg.name !== "dsh-sidepanel-web") manifestProblems.push(`unexpected package name ${JSON.stringify(pkg.name)}`);
  if (typeof pkg.version !== "string" || !pkg.version) manifestProblems.push("package.json has no version");
  if (pkg.type !== "module") manifestProblems.push('package.json type is not "module"');
  if (typeof pkg.engines?.dsh !== "string" || !pkg.engines.dsh.trim()) manifestProblems.push("engines.dsh is missing");
  for (const [key, target] of Object.entries(pkg.exports || {})) {
    if (typeof target !== "string" || !existsSync(join(root, target))) manifestProblems.push(`exports[${JSON.stringify(key)}] -> ${target} does not exist`);
  }
  add("manifest", "package.json name, version, module type, engines.dsh and exports are intact", manifestProblems.length === 0 ? "ok" : "fail", manifestProblems.join("; "));

  const fileProblems = [];
  for (const entry of Array.isArray(pkg.files) ? pkg.files : []) {
    if (entry.includes("*")) continue;
    if (!existsSync(join(root, entry))) fileProblems.push(`files entry ${entry} does not exist on disk`);
  }
  add("manifest", `every literal package.json files entry exists (${(pkg.files || []).length} entries)`, fileProblems.length === 0 ? "ok" : "fail", fileProblems.join("; "));

  const docsResult = verifyDocs(root);
  const docsFailures = docsResult.checks.filter((check) => !check.ok);
  add(
    "docs",
    `offline documentation checks (${docsResult.total} checks)`,
    docsFailures.length === 0 ? "ok" : "fail",
    docsFailures.length === 0
      ? "run node scripts/verify-docs.mjs for the full list"
      : docsFailures.map((check) => `${check.name}: ${check.detail || "failed"}`).join(" | "),
  );

  /* -------------------------------------------------------- compatibility */
  const consistency = verifyCompatibility(pkg, compat);
  add(
    "compatibility",
    "compatibility.json agrees with package.json and verified hosts stay inside engines.dsh",
    consistency.failures.length === 0 ? "ok" : "fail",
    consistency.failures.join("; "),
  );

  let hostVersion = options.hostVersion || null;
  let hostSource = hostVersion ? "--host-version" : "";
  if (options.asar) {
    try {
      const fromAsar = hostVersionFromAsar(options.asar);
      if (hostVersion && hostVersion !== fromAsar.version) {
        add("compatibility", "host versions from --host-version and --asar agree", "fail", `--host-version ${hostVersion} vs ${options.asar} (${fromAsar.version})`);
      }
      if (!hostVersion) {
        hostVersion = fromAsar.version;
        hostSource = "--asar";
        add("compatibility", `host version read from app.asar: ${fromAsar.version}${fromAsar.packageName ? ` (${fromAsar.packageName})` : ""}`, "ok");
      }
    } catch (error) {
      add("compatibility", `host version read from ${options.asar}`, "fail", error.message);
    }
  }
  let evaluatedHost = null;
  if (!hostVersion) {
    add(
      "compatibility",
      "DSH host version: not evaluated",
      "warn",
      "pass --host-version <version> or --asar <path to resources/app.asar> to evaluate one; this script never guesses the running host",
    );
  } else {
    const evaluation = evaluateHost(pkg, compat, hostVersion);
    evaluatedHost = evaluation;
    if (evaluation.error) {
      add("compatibility", `host ${hostVersion} (${hostSource})`, "fail", evaluation.error);
    } else if (evaluation.ok) {
      add("compatibility", `host ${hostVersion} (${hostSource}) is admitted by ${evaluation.range} and listed as verified`, "ok");
    } else if (evaluation.inRange && !evaluation.verified) {
      add(
        "compatibility",
        `host ${hostVersion} (${hostSource}) is admitted by the declared window but NOT listed as verified`,
        "fail",
        "DSH may load the bundle; this project has no verification record for that host. Do not report it as verified.",
      );
    } else {
      add(
        "compatibility",
        `host ${hostVersion} (${hostSource}) is outside the declared window ${evaluation.range}`,
        "fail",
        "DSH refuses the bundle with incompatible-version. Do not widen engines.dsh just to force it through.",
      );
    }
  }

  /* --------------------------------------------------------------- profile */
  if (options.profileRoot) {
    const profileDir = resolve(options.profileRoot);
    if (!existsSync(profileDir) || !statSync(profileDir).isDirectory()) {
      add("profile", `profile directory ${profileDir}`, "fail", "not found or not a directory");
    } else {
      const profilePkg = readJsonFile(join(profileDir, "package.json"), "profile package.json");
      if (!profilePkg.value) {
        add("profile", "profile package.json", "fail", profilePkg.error);
      } else {
        const profile = profilePkg.value;
        const spec = profile.dependencies?.["dsh-sidepanel-web"] ?? profile.devDependencies?.["dsh-sidepanel-web"] ?? null;
        add(
          "profile",
          "dsh-sidepanel-web is a dependency of the profile",
          typeof spec === "string" ? "ok" : "fail",
          typeof spec === "string" ? `specifier: ${spec}` : "not listed in dependencies or devDependencies",
        );
        const bundles = Array.isArray(profile.dsh?.profile?.bundles) ? profile.dsh.profile.bundles : [];
        add(
          "profile",
          "dsh-sidepanel-web is selected in dsh.profile.bundles",
          bundles.includes("dsh-sidepanel-web") ? "ok" : "fail",
          bundles.includes("dsh-sidepanel-web") ? "" : `bundles: ${JSON.stringify(bundles)}`,
        );
        const patchPath = join(profileDir, "cordis.patch.yml");
        add(
          "profile",
          "profile cordis.patch.yml is present",
          existsSync(patchPath) ? "ok" : "warn",
          existsSync(patchPath) ? "presence only; YAML is not parsed or changed" : "not present; the bundle patch may still apply",
        );
        const installed = readJsonFile(join(profileDir, "node_modules", "dsh-sidepanel-web", "package.json"), "installed dsh-sidepanel-web/package.json");
        if (!installed.value) {
          add("profile", "profile resolves dsh-sidepanel-web under node_modules", "warn", installed.error);
        } else {
          const installedPkg = installed.value;
          const installedVersion = String(installedPkg.version || "");
          const installedRange = installedPkg.engines?.dsh;
          add(
            "profile",
            `profile resolves dsh-sidepanel-web ${installedVersion}`,
            installedVersion === pkg.version ? "ok" : "warn",
            installedVersion === pkg.version
              ? "matches this checkout"
              : `differs from this checkout (${pkg.version}); a stale linked or installed copy can explain a refusal that this checkout does not reproduce`,
          );
          add(
            "profile",
            `installed copy declares engines.dsh ${JSON.stringify(installedRange ?? null)}`,
            installedRange === pkg.engines.dsh ? "ok" : "warn",
            installedRange === pkg.engines.dsh ? "same as this checkout" : `this checkout declares ${JSON.stringify(pkg.engines.dsh)}`,
          );
          if (hostVersion && evaluatedHost && !evaluatedHost.error && typeof installedRange === "string" && installedRange.trim()) {
            let admits = false;
            let error = "";
            try {
              admits = satisfies(hostVersion, installedRange);
            } catch (failure) {
              error = failure.message;
            }
            add(
              "profile",
              `installed copy ${installedVersion} admits host ${hostVersion}`,
              admits ? "ok" : "fail",
              admits ? "" : error || `its engines.dsh ${installedRange} refuses ${hostVersion}; install a release that admits it or link:/file: this ${pkg.version} checkout instead of relying on an older resolved copy`,
            );
          }
        }
      }
    }
  }

  return { results, fatal: "" };
}

function main(argv) {
  let options;
  try {
    options = parseArgs(argv);
  } catch (error) {
    console.error(`doctor: ${error.message}\n`);
    console.error(usage());
    return 2;
  }
  if (options.help) {
    console.log(usage());
    return 0;
  }
  const { results, fatal } = runChecks(REPO_ROOT, options);
  if (fatal) {
    console.error(`doctor: ${fatal}`);
    return 2;
  }
  const summary = {
    ok: results.filter((item) => item.status === "ok").length,
    warn: results.filter((item) => item.status === "warn").length,
    fail: results.filter((item) => item.status === "fail").length,
  };
  const healthy = summary.fail === 0;
  if (options.json) {
    console.log(JSON.stringify({ ok: healthy, summary, checks: results }, null, 2));
  } else {
    console.log("dsh-sidepanel-web doctor (read-only)\n");
    let group = "";
    for (const item of results) {
      if (item.group !== group) {
        group = item.group;
        console.log(`[${group}]`);
      }
      const tag = item.status === "ok" ? "ok  " : item.status === "warn" ? "warn" : "FAIL";
      console.log(`  ${tag} ${item.name}`);
      if (item.detail) console.log(`       ${item.detail}`);
    }
    console.log(`\nsummary: ${summary.ok} ok, ${summary.warn} warn, ${summary.fail} failed`);
    console.log(healthy ? (summary.warn ? "doctor: healthy with warnings" : "doctor: healthy") : "doctor: FAILED");
  }
  return healthy ? 0 : 1;
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  process.exitCode = main(process.argv.slice(2));
}
