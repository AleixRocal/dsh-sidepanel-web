#!/usr/bin/env node
/**
 * Offline documentation and repository consistency checks (zero dependencies).
 *
 * Usage:
 *   node scripts/verify-docs.mjs          (or: npm run verify:docs)
 *   node scripts/verify-docs.mjs --json
 *
 * What it checks, without network access:
 *   - every relative Markdown link and every own-repository GitHub link
 *     resolves to a file in this checkout, and `#anchors` exist;
 *   - every `npm run <name>` cited in a Markdown file is a script in
 *     package.json, and every file those scripts hand to `node` exists;
 *   - docs/verification-guide.md lists every runnable test script under test/
 *     and only names scripts that exist;
 *   - README.md's "Documentation & development" table links each guide;
 *   - README*.md, CONTRIBUTING.md, SECURITY.md, package.json, compatibility.json
 *     and the skill agree on version, DSH window, Node floor and rc.4 wording;
 *   - package.json `files` ships the files the docs and scripts need.
 *
 * Exit codes: 0 all checks pass, 1 at least one check failed, 2 bad arguments.
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { verifyCompatibility } from "./compatibility.mjs";

export const REPO_ROOT = dirname(dirname(fileURLToPath(import.meta.url)));

const SKIP_DIRS = new Set([
  ".git",
  "node_modules",
  "vendor",
  ".cache",
  "dist",
  ".agent-teams",
  ".chrome-profile",
  "shots",
  "assets",
]);

function toPosix(path) {
  return path.split(sep).join("/");
}

function readText(path) {
  return readFileSync(path, "utf8");
}

function walkFiles(dir, accept, acc = []) {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return acc;
  }
  for (const entry of entries) {
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name)) continue;
      walkFiles(join(dir, entry.name), accept, acc);
    } else if (entry.isFile() && accept(entry.name)) {
      acc.push(join(dir, entry.name));
    }
  }
  return acc;
}

/** Blank fenced code blocks, keeping the line count for line numbers. */
function withoutFences(text) {
  const lines = [];
  let fence = null;
  for (const line of text.split(/\r?\n/)) {
    const marker = /^\s{0,3}(`{3,}|~{3,})/.exec(line);
    if (marker) {
      if (!fence) {
        fence = { char: marker[1][0], length: marker[1].length };
        lines.push("");
        continue;
      }
      if (marker[1][0] === fence.char && marker[1].length >= fence.length && /^\s{0,3}(`{3,}|~{3,})\s*$/.test(line)) {
        fence = null;
        lines.push("");
        continue;
      }
    }
    lines.push(fence ? "" : line);
  }
  return lines;
}

/** Replace inline code spans with spaces so examples inside backticks are not links. */
function maskInlineCode(line) {
  return line.replace(/(`+)([\s\S]*?)\1/g, (match) => " ".repeat(match.length));
}

function extractLinks(text) {
  const links = [];
  const lines = withoutFences(text);
  const inline = /!?\[[^\]]*\]\(\s*(<[^>]*>|[^)\s]+)(?:\s+(?:"[^"]*"|'[^']*'))?\s*\)/g;
  const html = /\b(?:href|src)\s*=\s*"([^"]+)"/g;
  const reference = /^\s{0,3}\[[^\]]+\]:\s*(<[^>]*>|\S+)/g;
  lines.forEach((raw, index) => {
    const line = maskInlineCode(raw);
    for (const match of line.matchAll(inline)) {
      links.push({ target: match[1].replace(/^<|>$/g, ""), line: index + 1 });
    }
    for (const match of line.matchAll(html)) {
      links.push({ target: match[1], line: index + 1 });
    }
    for (const match of line.matchAll(reference)) {
      links.push({ target: match[1].replace(/^<|>$/g, ""), line: index + 1 });
    }
  });
  return links;
}

function githubSlug(rawHeading) {
  const text = rawHeading
    .replace(/<[^>]+>/g, "")
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/`/g, "")
    .trim()
    .replace(/\s+#+\s*$/, "");
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\p{M}\p{Pc}\- ]/gu, "")
    .replace(/ /g, "-");
}

/** GitHub-style heading slugs (duplicates get -1, -2, …) plus explicit HTML ids. */
function collectAnchors(text) {
  const anchors = new Set();
  const seen = new Map();
  for (const line of withoutFences(text)) {
    const heading = /^\s{0,3}(#{1,6})\s+(.*?)\s*$/.exec(line);
    if (heading) {
      const base = githubSlug(heading[2]);
      const count = seen.get(base) || 0;
      seen.set(base, count + 1);
      anchors.add(count ? `${base}-${count}` : base);
    }
    for (const match of line.matchAll(/\b(?:id|name)\s*=\s*["']([^"']+)["']/g)) {
      anchors.add(match[1].toLowerCase());
    }
  }
  return anchors;
}

function decodePart(value) {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/**
 * Classify one link target.
 * @returns {{skip?: boolean, missingAnchor?: boolean, anchor?: string, path?: string, directory?: boolean}}
 */
function resolveTarget(rawTarget, fromFile, root) {
  let target = rawTarget.trim();
  if (!target) return { skip: true };
  if (/^(mailto:|tel:|data:|javascript:|blob:|irc:)/i.test(target)) return { skip: true };
  let anchor = "";
  const hashAt = target.indexOf("#");
  if (hashAt !== -1) {
    anchor = decodePart(target.slice(hashAt + 1));
    target = target.slice(0, hashAt);
  }
  if (target === "") return { path: fromFile, anchor };
  if (/^[a-z][a-z0-9+.-]*:/i.test(target)) {
    let url;
    try {
      url = new URL(target);
    } catch {
      return { skip: true };
    }
    const repoPrefix = "/AleixRocal/dsh-sidepanel-web/";
    if (url.hostname === "github.com" && url.pathname.startsWith(`${repoPrefix}blob/main/`)) {
      return {
        path: join(root, decodePart(url.pathname.slice(`${repoPrefix}blob/main/`.length))),
        anchor: decodePart(url.hash.slice(1)) || anchor,
      };
    }
    if (url.hostname === "github.com" && url.pathname.startsWith(`${repoPrefix}tree/main/`)) {
      return {
        path: join(root, decodePart(url.pathname.slice(`${repoPrefix}tree/main/`.length))),
        anchor,
        directory: true,
      };
    }
    if (url.hostname === "raw.githubusercontent.com" && url.pathname.startsWith("/AleixRocal/dsh-sidepanel-web/main/")) {
      return {
        path: join(root, decodePart(url.pathname.slice("/AleixRocal/dsh-sidepanel-web/main/".length))),
        anchor,
      };
    }
    return { skip: true };
  }
  if (target.startsWith("/")) {
    return { path: join(root, decodePart(target.slice(1))), anchor };
  }
  return { path: resolve(dirname(fromFile), decodePart(target)), anchor };
}

/**
 * Run every documentation check for a project root.
 * @param {string} root
 * @returns {{checks: {group: string, name: string, ok: boolean, detail: string}[], total: number, failed: number}}
 */
export function verifyDocs(root = REPO_ROOT) {
  const checks = [];
  const add = (group, name, ok, detail = "") => {
    checks.push({ group, name, ok: Boolean(ok), detail: String(detail) });
  };
  const pkgPath = join(root, "package.json");
  const pkg = JSON.parse(readText(pkgPath));
  const markdown = walkFiles(root, (name) => /\.md$/i.test(name));
  const anchorCache = new Map();
  const anchorsFor = (file) => {
    if (!anchorCache.has(file)) anchorCache.set(file, collectAnchors(readText(file)));
    return anchorCache.get(file);
  };

  /* ------------------------------------------------------------- links */
  const brokenLinks = [];
  const brokenAnchors = [];
  const linksByFile = new Map();
  let linkCount = 0;
  for (const file of markdown) {
    const relFile = toPosix(relative(root, file));
    const links = extractLinks(readText(file));
    linksByFile.set(relFile, links);
    for (const link of links) {
      const resolved = resolveTarget(link.target, file, root);
      if (resolved.skip) continue;
      linkCount += 1;
      if (!existsSync(resolved.path) || (resolved.directory && !statSync(resolved.path).isDirectory())) {
        brokenLinks.push(`${relFile}:${link.line}: ${link.target}`);
        continue;
      }
      if (resolved.anchor && /\.md$/i.test(resolved.path)) {
        const anchors = anchorsFor(resolved.path);
        if (!anchors.has(resolved.anchor.toLowerCase())) {
          brokenAnchors.push(`${relFile}:${link.line}: ${link.target} (no heading or id "${resolved.anchor}")`);
        }
      }
    }
  }
  add(
    "links",
    `relative and own-repository links resolve (${linkCount} links in ${markdown.length} Markdown files)`,
    brokenLinks.length === 0,
    brokenLinks.slice(0, 25).join("; ") + (brokenLinks.length > 25 ? `; … ${brokenLinks.length - 25} more` : ""),
  );
  add(
    "links",
    "in-page and cross-file #anchors match a heading or id",
    brokenAnchors.length === 0,
    brokenAnchors.slice(0, 25).join("; ") + (brokenAnchors.length > 25 ? `; … ${brokenAnchors.length - 25} more` : ""),
  );

  /* ------------------------------------------------------- npm scripts */
  const scripts = pkg.scripts || {};
  const missingScriptFiles = [];
  for (const [name, command] of Object.entries(scripts)) {
    const pattern = /\bnode\s+(?:--check\s+)?([^\s&|]+)/g;
    for (const match of String(command).matchAll(pattern)) {
      const target = match[1];
      if (target.startsWith("-") || !/\.(?:mjs|cjs|js)$/.test(target)) continue;
      if (!existsSync(join(root, target))) missingScriptFiles.push(`${name}: ${target}`);
    }
  }
  add(
    "scripts",
    "every file handed to node by package.json scripts exists",
    missingScriptFiles.length === 0,
    missingScriptFiles.join("; "),
  );

  const unknownRun = [];
  const citedRunNames = new Set();
  for (const file of markdown) {
    const relFile = toPosix(relative(root, file));
    for (const match of readText(file).matchAll(/\bnpm run ([a-z][a-z0-9:-]*)/g)) {
      citedRunNames.add(match[1]);
      if (!(match[1] in scripts)) unknownRun.push(`${relFile}: npm run ${match[1]}`);
    }
  }
  add(
    "scripts",
    `every "npm run <name>" cited in docs exists (${citedRunNames.size} distinct scripts cited)`,
    unknownRun.length === 0,
    unknownRun.join("; "),
  );
  const badNpmArgs = [];
  for (const file of markdown) {
    const relFile = toPosix(relative(root, file));
    for (const match of readText(file).matchAll(/\bnpm run (?:compat|doctor) -- /g)) {
      badNpmArgs.push(`${relFile}: ${match[0].trim()}`);
    }
  }
  add(
    "scripts",
    "compat/doctor options are shown as `node scripts/…` (npm 12 rejects flags after `npm run <script> --`)",
    badNpmArgs.length === 0,
    badNpmArgs.join("; "),
  );

  /* -------------------------------------------------------- test matrix */
  const guidePath = join(root, "docs", "verification-guide.md");
  const guide = existsSync(guidePath) ? readText(guidePath) : "";
  const runnableTests = [];
  const collectTests = (dir, prefix) => {
    let entries = [];
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.isDirectory()) {
        if (["vendor", "shots", ".chrome-profile", "support"].includes(entry.name)) continue;
        collectTests(join(dir, entry.name), `${prefix}${entry.name}/`);
      } else if (entry.isFile() && /\.mjs$/.test(entry.name)) {
        runnableTests.push(`${prefix}${entry.name}`);
      }
    }
  };
  collectTests(join(root, "test"), "test/");
  runnableTests.sort();
  const undocumentedTests = runnableTests.filter((name) => !guide.includes(name));
  add(
    "tests",
    `docs/verification-guide.md lists every runnable test script (${runnableTests.length})`,
    Boolean(guide) && undocumentedTests.length === 0,
    !guide ? "docs/verification-guide.md is missing" : undocumentedTests.join(", "),
  );
  const phantomTests = [...new Set([...guide.matchAll(/\btest\/[A-Za-z0-9_./-]+\.mjs\b/g)].map((match) => match[0]))]
    .filter((name) => !existsSync(join(root, name)));
  add(
    "tests",
    "docs/verification-guide.md names no test file that does not exist",
    phantomTests.length === 0,
    phantomTests.join(", "),
  );
  const chain = String(scripts.test || "");
  add(
    "tests",
    "npm test includes the DSH host-admission contract smoke",
    chain.includes("test/rc4-host-smoke.mjs"),
    chain.includes("test/rc4-host-smoke.mjs") ? "" : "test/rc4-host-smoke.mjs is not in the npm test chain",
  );

  /* --------------------------------------------------- documentation map */
  const readmeLinks = new Set();
  for (const link of linksByFile.get("README.md") || []) {
    const resolved = resolveTarget(link.target, join(root, "README.md"), root);
    if (!resolved.skip && resolved.path) readmeLinks.add(toPosix(relative(root, resolved.path)));
  }
  const requiredReadmeLinks = [
    "docs/verification-guide.md",
    "docs/maintenance-workflow.md",
    "docs/developing-dsh-plugins.md",
    "docs/usage.md",
    "compatibility.json",
    "skills/dsh-sidepanel-web/SKILL.md",
    "CONTRIBUTING.md",
    "SECURITY.md",
    "CHANGELOG.md",
    "test/preview/README.md",
  ];
  const unlinked = requiredReadmeLinks.filter((name) => !readmeLinks.has(name) || !existsSync(join(root, name)));
  add(
    "docs",
    'README.md links every guide from a "Documentation & development" section',
    /^## Documentation & development\s*$/m.test(readText(join(root, "README.md"))) && unlinked.length === 0,
    unlinked.length
      ? `missing or unlinked: ${unlinked.join(", ")}`
      : /^## Documentation & development\s*$/m.test(readText(join(root, "README.md")))
        ? ""
        : 'README.md has no "## Documentation & development" heading',
  );

  /* ------------------------------------------ versions, engines, wording */
  const version = String(pkg.version || "");
  const range = pkg.engines && pkg.engines.dsh;
  let compatibility = null;
  try {
    compatibility = JSON.parse(readText(join(root, "compatibility.json")));
  } catch (error) {
    add("versions", "compatibility.json parses", false, error.message);
  }
  if (compatibility) {
    const result = verifyCompatibility(pkg, compatibility);
    add("versions", "compatibility.json agrees with package.json and its verified hosts stay inside engines.dsh", result.failures.length === 0, result.failures.join("; "));
  }
  const securityPath = join(root, "SECURITY.md");
  const security = existsSync(securityPath) ? readText(securityPath) : "";
  add(
    "versions",
    `SECURITY.md covers the current version (${version}) and not the stale 0.3.x line`,
    security.includes(version) && !/\|\s*0\.3\.x\s*\|\s*yes/i.test(security),
    security.includes(version) ? (/\|\s*0\.3\.x\s*\|\s*yes/i.test(security) ? "stale 0.3.x row still marked supported" : "") : `${version} is not mentioned`,
  );

  const readmeFiles = ["README.md", "README.ca.md", "README.zh.md"];
  const readmes = Object.fromEntries(readmeFiles.map((name) => [name, readText(join(root, name))]));
  const staleWindow = [];
  for (const name of readmeFiles) {
    const text = readmes[name];
    if (!text.includes("0.2.1-rc.2") || !text.includes("0.4.0-rc.1") || !text.includes("0.5.0")) {
      staleWindow.push(`${name}: missing 0.2.1-rc.2, 0.4.0-rc.1 or 0.5.0`);
    }
    if (typeof range === "string" && !text.includes(range)) staleWindow.push(`${name}: missing the exact engines.dsh window ${range}`);
    if (/below `0\.[34]\.0`|per sota de `0\.[34]\.0`|低于 `0\.[34]\.0`/.test(text)) {
      staleWindow.push(`${name}: still says the window ends below 0.3.0 or 0.4.0`);
    }
  }
  add("versions", `README requirements state the DSH window ${range} (rc.4 and rc.1 included)`, staleWindow.length === 0, staleWindow.join("; "));

  const nodeRange = String((pkg.engines && pkg.engines.node) || "");
  const nodeMatch = /^>=\s*(\d+(?:\.\d+)?)/.exec(nodeRange);
  const nodeCore = nodeMatch ? nodeMatch[1] : "";
  const nodeProblems = [];
  if (!nodeCore) nodeProblems.push(`engines.node ${JSON.stringify(nodeRange)} has no >= floor to compare`);
  else {
    for (const name of readmeFiles) {
      if (!readmes[name].includes(`Node.js **${nodeCore}+**`)) nodeProblems.push(`${name}: expected Node.js **${nodeCore}+**`);
      if (nodeCore !== "22.19" && /22\.19/.test(readmes[name])) nodeProblems.push(`${name}: stale 22.19 mention`);
    }
    const contributing = readText(join(root, "CONTRIBUTING.md"));
    if (!contributing.includes(`Node.js ${nodeCore}+`)) nodeProblems.push(`CONTRIBUTING.md: expected Node.js ${nodeCore}+`);
    if (nodeCore !== "22.19" && /22\.19/.test(contributing)) nodeProblems.push("CONTRIBUTING.md: stale 22.19 mention");
  }
  add("versions", `Node floor in docs matches package.json engines.node (${nodeRange})`, nodeProblems.length === 0, nodeProblems.join("; "));

  const contributing = readText(join(root, "CONTRIBUTING.md"));
  add(
    "versions",
    "CONTRIBUTING.md names the exact engines.dsh window and both verified hosts",
    typeof range === "string" && contributing.includes(range) && contributing.includes("0.3.0-rc.4") && contributing.includes("0.4.0-rc.1"),
    typeof range === "string" && contributing.includes(range) && contributing.includes("0.3.0-rc.4") && contributing.includes("0.4.0-rc.1") ? "" : `expected ${JSON.stringify(range)}, 0.3.0-rc.4 and 0.4.0-rc.1`,
  );

  /* ------------------------------------------------- rc.4 wording / install honesty */
  const drift = [];
  const en = readmes["README.md"];
  const ca = readmes["README.ca.md"];
  const zh = readmes["README.zh.md"];
  if (/Every host route calls `connection\.requestRejection/.test(en)) drift.push("README.md still describes rc.4 admission through requestRejection on every route");
  if (!en.includes('auth: "required"') || !en.includes("proxyAuth") || !en.includes("sidepanel_render")) drift.push("README.md security section lacks auth: required / proxyAuth / sidepanel_render");
  if (/Totes les rutes del host criden `connection\.requestRejection/.test(ca)) drift.push("README.ca.md still describes rc.4 admission through requestRejection on every route");
  if (!ca.includes("proxyAuth") || !ca.includes("sidepanel_render")) drift.push("README.ca.md security section lacks proxyAuth / sidepanel_render");
  if (/宿主机的每条路由都会调用 `connection\.requestRejection/.test(zh)) drift.push("README.zh.md still describes rc.4 admission through requestRejection on every route");
  if (!zh.includes("proxyAuth") || !zh.includes("sidepanel_render")) drift.push("README.zh.md security section lacks proxyAuth / sidepanel_render");
  add("docs", "README security sections describe rc.4 route admission, not the legacy requestRejection-only model", drift.length === 0, drift.join("; "));

  const install = [];
  if (!en.includes(`dsh-sidepanel-web@${version}`) || !en.includes("dsh-sidepanel-web@0.5.6") || !en.includes("0.5.5") || !en.includes("incompatible-version") || !en.includes("link:") || !en.includes("file:")) {
    install.push(`README.md install section must pin published dsh-sidepanel-web@${version}, name the previous dsh-sidepanel-web@0.5.6 baseline, the older-0.5.5 refusal and local link:/file: options`);
  }
  for (const [name, text] of [["README.ca.md", ca], ["README.zh.md", zh]]) {
    if (!text.includes(`dsh-sidepanel-web@${version}`) || !text.includes("dsh-sidepanel-web@0.5.6") || !text.includes("0.5.5") || !text.includes("incompatible-version") || !text.includes("link:") || !text.includes("file:")) {
      install.push(`${name} install section lacks pinned published dsh-sidepanel-web@${version}, the previous dsh-sidepanel-web@0.5.6 baseline, the older-0.5.5 refusal or local link:/file: options`);
    }
  }
  add("docs", `install instructions pin published ${version} and distinguish the previous 0.5.6 baseline`, install.length === 0, install.join("; "));

  const releaseDrift = [];
  const releaseDocs = [
    ["README.md", en], ["README.ca.md", ca], ["README.zh.md", zh],
    ["SECURITY.md", readText(join(root, "SECURITY.md"))],
    ["CONTRIBUTING.md", contributing],
    ["docs/maintenance-workflow.md", readText(join(root, "docs", "maintenance-workflow.md"))],
    ["docs/verification-guide.md", readText(join(root, "docs", "verification-guide.md"))],
    ["compatibility.json", readText(join(root, "compatibility.json"))],
  ];
  for (const [name, text] of releaseDocs) {
    if (!text.includes(version)) releaseDrift.push(`${name}: does not name ${version}`);
    if (new RegExp(`${version.replace(/\./g, "\\.")}[^\\n]{0,80}(?:not (?:yet )?published|not yet on npm|encara no s'ha publicat|尚未发布|working version)`, "i").test(text)) {
      releaseDrift.push(`${name}: still says ${version} is unpublished`);
    }
  }
  add("docs", `published-release wording is current for ${version}`, releaseDrift.length === 0, releaseDrift.join(", "));

  /* ----------------------------------------------- packaging and skill */
  const files = Array.isArray(pkg.files) ? pkg.files : [];
  const requiredFiles = [
    "lib", "assets", "cordis.patch.yml", "screenshots.json", "CHANGELOG.md", "README.md", "README.ca.md", "README.zh.md",
    "CODE_OF_CONDUCT.md", "CONTRIBUTING.md", "SECURITY.md", "LICENSE", "docs", "skills", "scripts", "compatibility.json",
  ];
  const missingFiles = requiredFiles.filter((name) => !files.includes(name) || !existsSync(join(root, name)));
  add("packaging", "package.json files ships lib, assets, docs, skills, scripts and compatibility.json", missingFiles.length === 0, missingFiles.join(", "));
  const missingExtras = [];
  for (const name of ["verify:docs", "compat", "doctor", "test:rc4-host"]) {
    if (!(name in scripts)) missingExtras.push(`scripts.${name}`);
  }
  for (const name of ["scripts/verify-docs.mjs", "scripts/compatibility.mjs", "scripts/doctor.mjs"]) {
    if (!existsSync(join(root, name))) missingExtras.push(name);
  }
  add("packaging", "documentation, compatibility and doctor commands are wired", missingExtras.length === 0, missingExtras.join(", "));

  const skillPath = join(root, "skills", "dsh-sidepanel-web", "SKILL.md");
  let skillProblems = [];
  if (!existsSync(skillPath)) skillProblems.push("skills/dsh-sidepanel-web/SKILL.md is missing");
  else {
    const skill = readText(skillPath);
    const frontmatter = /^---\r?\n([\s\S]*?)\r?\n---\r?\n/.exec(skill);
    if (!frontmatter) skillProblems.push("frontmatter is missing");
    else {
      if (!/^name:\s*dsh-sidepanel-web\s*$/m.test(frontmatter[1])) skillProblems.push("frontmatter name must be dsh-sidepanel-web");
      if (!/^description:\s*\S.+$/m.test(frontmatter[1])) skillProblems.push("frontmatter needs a non-empty description");
    }
    for (const name of ["docs/developing-dsh-plugins.md", "docs/verification-guide.md", "docs/maintenance-workflow.md"]) {
      if (!skill.includes(name)) skillProblems.push(`skill does not link ${name}`);
    }
  }
  add("packaging", "skills/dsh-sidepanel-web/SKILL.md has valid frontmatter and links the guides", skillProblems.length === 0, skillProblems.join("; "));

  /* ------------------------------------------- historical docs + privacy */
  const historicalPath = join(root, "docs", "browser-integration.md");
  const historical = existsSync(historicalPath) ? readText(historicalPath) : "";
  add(
    "docs",
    "docs/browser-integration.md is marked as historical research (0.2.1-rc.2) and points to current guides",
    /hist[òo]ric/i.test(historical) && historical.includes("0.2.1-rc.2") && historical.includes("0.3.0-rc.4") && historical.includes("developing-dsh-plugins.md"),
    /hist[òo]ric/i.test(historical) && historical.includes("0.2.1-rc.2") && historical.includes("0.3.0-rc.4") && historical.includes("developing-dsh-plugins.md") ? "" : "missing historical note, version statement or link to the current guides",
  );
  const privatePaths = [];
  const scanFiles = [...markdown, ...walkFiles(join(root, "scripts"), (name) => /\.mjs$/.test(name))];
  for (const file of scanFiles) {
    if (/[A-Za-z]:\\Users\\[^\\\s`"']+/.test(readText(file))) privatePaths.push(toPosix(relative(root, file)));
  }
  add("docs", "no Windows user-profile absolute paths in docs or scripts", privatePaths.length === 0, privatePaths.join(", "));

  const failed = checks.filter((check) => !check.ok).length;
  return { checks, total: checks.length, failed };
}

function main(argv) {
  let json = false;
  for (const arg of argv) {
    if (arg === "--json") json = true;
    else if (arg === "--help" || arg === "-h") {
      console.log("Usage: node scripts/verify-docs.mjs [--json]");
      console.log("Offline checks for links, anchors, npm script citations, test matrix, versions and packaging.");
      return 0;
    } else {
      console.error(`verify-docs: unknown argument ${JSON.stringify(arg)}`);
      return 2;
    }
  }
  const result = verifyDocs();
  if (json) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    let group = "";
    for (const check of result.checks) {
      if (check.group !== group) {
        group = check.group;
        console.log(`\n[${group}]`);
      }
      console.log(`  ${check.ok ? "ok  " : "FAIL"} ${check.name}`);
      if (!check.ok && check.detail) console.log(`       ${check.detail}`);
    }
    console.log(`\nverify-docs: ${result.total} checks, ${result.failed} failed`);
  }
  return result.failed ? 1 : 0;
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  process.exitCode = main(process.argv.slice(2));
}
