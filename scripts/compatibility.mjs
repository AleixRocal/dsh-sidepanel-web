#!/usr/bin/env node
/**
 * Offline DSH compatibility check for dsh-sidepanel-web.
 *
 * Two different facts are kept apart on purpose:
 *
 *   1. The declared window: `engines.dsh` in package.json. DSH checks it when
 *      it loads a bundle.
 *   2. The verified hosts: `verifiedHosts` in compatibility.json. Only versions
 *      this project actually exercised are listed there. A host inside the
 *      window but absent from that list is admitted by DSH, not claimed as
 *      verified here.
 *
 * Usage:
 *   node scripts/compatibility.mjs
 *   node scripts/compatibility.mjs --host 0.4.0-rc.1
 *   node scripts/compatibility.mjs --host 0.3.0 --json
 *
 * Exit codes:
 *   0  compatibility.json agrees with package.json, and --host (when given)
 *      is both admitted by the declared window and listed as verified
 *   1  an inconsistency, an unverified host, or a host outside the window
 *   2  bad command line or unreadable files
 *
 * No network and no writes. The SemVer comparison follows DSH's admission rule:
 * prerelease versions take part in matching, so `>=0.2.1-rc.2 <0.4.0-0`
 * admitted `0.3.0-rc.4` and `>=0.2.1-rc.2 <0.5.0-0` admits `0.4.0-rc.1`
 * (plain `semver.satisfies` with default options would
 * exclude prereleases whose major.minor.patch has no comparator of its own).
 */
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export const REPO_ROOT = dirname(dirname(fileURLToPath(import.meta.url)));

const VERSION_RE = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/;
const PARTIAL_VERSION_RE = /^v?(\d+)(?:\.(\d+))?(?:\.(\d+))?(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/;
const COMPARATOR_RE = /^(>=|<=|>|<|=)?\s*(.+)$/;

/** Parse a SemVer 2.0 version. Build metadata is accepted and ignored in order. */
export function parseVersion(input) {
  if (typeof input !== "string") throw new Error(`version must be a string, got ${typeof input}`);
  const match = VERSION_RE.exec(input.trim());
  if (!match) throw new Error(`not a SemVer version: ${JSON.stringify(input)}`);
  const prerelease = match[4] === undefined ? null : match[4].split(".");
  if (prerelease) {
    for (const part of prerelease) {
      if (!part) throw new Error(`empty prerelease identifier in ${JSON.stringify(input)}`);
      if (/^\d+$/.test(part) && part.length > 1 && part.startsWith("0")) {
        throw new Error(`numeric prerelease identifier with a leading zero in ${JSON.stringify(input)}`);
      }
    }
  }
  return {
    raw: input.trim(),
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    prerelease,
  };
}

function comparePrerelease(a, b) {
  if (!a && !b) return 0;
  if (!a) return 1; // a release has higher precedence than a prerelease
  if (!b) return -1;
  const length = Math.max(a.length, b.length);
  for (let index = 0; index < length; index += 1) {
    const left = a[index];
    const right = b[index];
    if (left === undefined) return -1;
    if (right === undefined) return 1;
    if (left === right) continue;
    const leftNumeric = /^\d+$/.test(left);
    const rightNumeric = /^\d+$/.test(right);
    if (leftNumeric && rightNumeric) return Number(left) < Number(right) ? -1 : 1;
    if (leftNumeric) return -1; // numeric identifiers sort below alphanumeric ones
    if (rightNumeric) return 1;
    return left < right ? -1 : 1;
  }
  return 0;
}

/** Compare two SemVer versions or parsed versions; -1, 0 or 1. */
export function compareVersions(left, right) {
  const a = typeof left === "string" ? parseVersion(left) : left;
  const b = typeof right === "string" ? parseVersion(right) : right;
  for (const key of ["major", "minor", "patch"]) {
    if (a[key] !== b[key]) return a[key] < b[key] ? -1 : 1;
  }
  return comparePrerelease(a.prerelease, b.prerelease);
}

/**
 * Range endpoints may omit minor or patch (`>=22` in engines.node). Missing
 * parts are zero-filled for comparison, which is all this checker needs for
 * partial versions.
 */
function parseRangeVersion(input) {
  try {
    return parseVersion(input);
  } catch (error) {
    const match = PARTIAL_VERSION_RE.exec(String(input).trim());
    if (!match) throw error;
    const padded = `${match[1]}.${match[2] ?? "0"}.${match[3] ?? "0"}${match[4] === undefined ? "" : `-${match[4]}`}`;
    return parseVersion(padded);
  }
}

/**
 * Parse a range into OR-ed comparator sets. Supported: `>=`, `>`, `<=`, `<`,
 * `=`, bare versions, `^` and `~`, joined by spaces (AND) or `||` (OR).
 * An empty or malformed range throws: DSH rejects every version for those.
 */
export function parseRange(range) {
  if (typeof range !== "string" || !range.trim()) throw new Error("range is empty");
  const alternatives = range.split("||").map((part) => part.trim());
  return alternatives.map((alternative) => {
    if (!alternative) throw new Error(`empty alternative in range ${JSON.stringify(range)}`);
    return alternative.split(/\s+/).map((token) => {
      const prefix = token.startsWith("^") || token.startsWith("~") ? token[0] : "";
      const rest = prefix ? token.slice(1) : token;
      const match = COMPARATOR_RE.exec(rest);
      if (!match) throw new Error(`unsupported comparator ${JSON.stringify(token)} in range ${JSON.stringify(range)}`);
      const op = match[1] || (prefix ? "range" : "=");
      const version = parseRangeVersion(match[2]);
      if (!prefix) return { op, version };
      const upper =
        prefix === "~"
          ? `${version.major}.${version.minor + 1}.0-0`
          : version.major > 0
            ? `${version.major + 1}.0.0-0`
            : version.minor > 0
              ? `0.${version.minor + 1}.0-0`
              : `0.0.${version.patch + 1}-0`;
      return [
        { op: ">=", version },
        { op: "<", version: parseVersion(upper) },
      ];
    }).flat();
  });
}

function testComparator(version, { op, version: bound }) {
  const order = compareVersions(version, bound);
  switch (op) {
    case ">=": return order >= 0;
    case ">": return order > 0;
    case "<=": return order <= 0;
    case "<": return order < 0;
    case "=": return order === 0;
    default: throw new Error(`unknown operator ${op}`);
  }
}

/** True when `version` satisfies `range`; prereleases participate in matching. */
export function satisfies(version, range) {
  const parsed = typeof version === "string" ? parseVersion(version) : version;
  return parseRange(range).some((set) => set.every((comparator) => testComparator(parsed, comparator)));
}

function readJson(file) {
  let raw;
  try {
    raw = readFileSync(file, "utf8");
  } catch (error) {
    throw new Error(`cannot read ${file}: ${error.code || error.message}`);
  }
  try {
    return JSON.parse(raw);
  } catch (error) {
    throw new Error(`invalid JSON in ${file}: ${error.message}`);
  }
}

/** Read package.json and compatibility.json from a project root. */
export function loadProject(root = REPO_ROOT) {
  return {
    pkg: readJson(join(root, "package.json")),
    compat: readJson(join(root, "compatibility.json")),
  };
}

/**
 * Check that compatibility.json describes this package and does not claim a
 * host outside the declared window.
 * @returns {{failures: string[], range: string|undefined, verified: string[]}}
 */
export function verifyCompatibility(pkg, compat) {
  const failures = [];
  const range = pkg && pkg.engines ? pkg.engines.dsh : undefined;
  if (typeof range !== "string" || !range.trim()) {
    failures.push("package.json engines.dsh is missing, empty or not a string");
  } else {
    try {
      parseRange(range);
    } catch (error) {
      failures.push(`package.json engines.dsh is not a range this checker understands: ${error.message}`);
    }
  }
  if (!compat || typeof compat !== "object" || Array.isArray(compat)) {
    failures.push("compatibility.json must be an object");
    return { failures, range, verified: [] };
  }
  if (compat.package !== pkg.name) {
    failures.push(`compatibility.json package ${JSON.stringify(compat.package)} does not match package.json name ${JSON.stringify(pkg.name)}`);
  }
  if (compat.packageVersion !== pkg.version) {
    failures.push(`compatibility.json packageVersion ${JSON.stringify(compat.packageVersion)} does not match package.json version ${JSON.stringify(pkg.version)}`);
  }
  if (compat.declaredRange !== range) {
    failures.push(`compatibility.json declaredRange ${JSON.stringify(compat.declaredRange)} does not match package.json engines.dsh ${JSON.stringify(range)}`);
  }
  const hosts = Array.isArray(compat.verifiedHosts) ? compat.verifiedHosts : [];
  if (!hosts.length) failures.push("compatibility.json verifiedHosts is empty: record at least the host that was exercised");
  const verified = [];
  const seen = new Set();
  for (const host of hosts) {
    const version = host && host.version;
    if (typeof version !== "string" || !version.trim()) {
      failures.push("a verifiedHosts entry has no version string");
      continue;
    }
    if (seen.has(version)) failures.push(`verifiedHosts lists ${version} more than once`);
    seen.add(version);
    try {
      parseVersion(version);
    } catch (error) {
      failures.push(`verifiedHosts entry ${JSON.stringify(version)} is not SemVer: ${error.message}`);
      continue;
    }
    if (typeof range === "string" && range.trim()) {
      try {
        if (!satisfies(version, range)) {
          failures.push(`verified host ${version} is outside the declared window ${JSON.stringify(range)}`);
        }
      } catch {
        // The range error is already recorded above.
      }
    }
    if (!Array.isArray(host.evidence) || !host.evidence.length || host.evidence.some((item) => typeof item !== "string" || !item.trim())) {
      failures.push(`verified host ${version} must list at least one evidence string`);
    }
    verified.push(version);
  }
  return { failures, range, verified };
}

/**
 * Evaluate one DSH host version against the declared window and the verified
 * list. `ok` is true only when the range admits the host AND it is listed.
 */
export function evaluateHost(pkg, compat, hostVersion) {
  const range = pkg && pkg.engines ? pkg.engines.dsh : undefined;
  const base = { hostVersion, range: range || null, inRange: false, verified: false, ok: false, error: "" };
  let parsed;
  try {
    parsed = parseVersion(hostVersion);
  } catch (error) {
    return { ...base, error: error.message };
  }
  if (typeof range !== "string" || !range.trim()) {
    return { ...base, error: "package.json engines.dsh is missing or empty" };
  }
  try {
    base.inRange = satisfies(parsed, range);
  } catch (error) {
    return { ...base, error: `cannot evaluate the declared window: ${error.message}` };
  }
  const hosts = compat && Array.isArray(compat.verifiedHosts) ? compat.verifiedHosts : [];
  const listed = hosts.find((host) => host && host.version === parsed.raw);
  base.verified = Boolean(listed);
  if (listed) base.evidence = listed.evidence || [];
  base.ok = base.inRange && base.verified;
  return base;
}

function usage() {
  return [
    "Usage: node scripts/compatibility.mjs [--host <version>] [--json] [--help]",
    "",
    "  --host <version>  evaluate one DSH host version (e.g. 0.4.0-rc.1);",
    "                    exit 0 only when the declared window admits it AND",
    "                    compatibility.json lists it as verified",
    "  --json            print machine-readable JSON",
    "  --help            show this help",
    "",
    "Without --host, checks that compatibility.json agrees with package.json",
    "(name, version, engines.dsh) and that every verified host is inside the window.",
  ].join("\n");
}

function parseArgs(argv) {
  const options = { host: null, json: false, help: false };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--help" || arg === "-h") options.help = true;
    else if (arg === "--json") options.json = true;
    else if (arg === "--host") {
      const value = argv[index + 1];
      if (value === undefined || value.startsWith("--")) throw new Error("--host needs a version value");
      options.host = value;
      index += 1;
    } else if (arg.startsWith("--host=")) {
      const value = arg.slice("--host=".length);
      if (!value) throw new Error("--host needs a version value");
      options.host = value;
    } else {
      throw new Error(`unknown argument ${JSON.stringify(arg)}`);
    }
  }
  return options;
}

function main(argv) {
  let options;
  try {
    options = parseArgs(argv);
  } catch (error) {
    console.error(`compatibility: ${error.message}\n`);
    console.error(usage());
    return 2;
  }
  if (options.help) {
    console.log(usage());
    return 0;
  }
  let project;
  try {
    project = loadProject();
  } catch (error) {
    console.error(`compatibility: ${error.message}`);
    return 2;
  }
  const { pkg, compat } = project;
  const consistency = verifyCompatibility(pkg, compat);
  const evaluation = options.host === null ? null : evaluateHost(pkg, compat, options.host);
  const ok = consistency.failures.length === 0 && (!evaluation || evaluation.ok);

  if (options.json) {
    console.log(JSON.stringify({
      ok,
      package: pkg.name,
      version: pkg.version,
      declaredRange: consistency.range || null,
      verifiedHosts: consistency.verified,
      consistencyFailures: consistency.failures,
      host: evaluation,
    }, null, 2));
    return ok ? 0 : 1;
  }

  console.log(`${pkg.name} ${pkg.version}`);
  console.log(`  declared DSH window (package.json engines.dsh): ${consistency.range || "(missing)"}`);
  console.log(`  verified hosts (compatibility.json): ${consistency.verified.length ? consistency.verified.join(", ") : "(none)"}`);
  if (consistency.failures.length) {
    console.log("  compatibility.json consistency: FAILED");
    for (const failure of consistency.failures) console.log(`    - ${failure}`);
  } else {
    console.log("  compatibility.json consistency: ok");
  }
  if (evaluation) {
    if (evaluation.error) {
      console.log(`  host ${evaluation.hostVersion}: CANNOT EVALUATE (${evaluation.error})`);
    } else if (evaluation.ok) {
      console.log(`  host ${evaluation.hostVersion}: admitted by declared window AND listed as verified -> OK`);
    } else if (evaluation.inRange && !evaluation.verified) {
      console.log(`  host ${evaluation.hostVersion}: admitted by declared window, but NOT listed as verified -> UNVERIFIED`);
      console.log("    DSH may load the bundle; this project has no verification record for that host.");
    } else {
      console.log(`  host ${evaluation.hostVersion}: NOT admitted by declared window -> refused by DSH (incompatible-version)`);
      if (!evaluation.verified) console.log("    (it is not in compatibility.json either)");
    }
  }
  console.log(ok ? "compatibility: ok" : "compatibility: FAILED");
  return ok ? 0 : 1;
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  process.exitCode = main(process.argv.slice(2));
}
