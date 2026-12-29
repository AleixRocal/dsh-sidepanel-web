# Maintenance, compatibility and release workflow

How this repository decides whether a DSH host can load the plugin, how a
verified host is recorded, and what to do before and after a release.

## Two facts, kept apart

| Fact | Where it lives | Who checks it | What it means |
| --- | --- | --- | --- |
| Declared window | `engines.dsh` in `package.json` | DSH at install/activation; `scripts/compatibility.mjs` | The range of DSH versions the package claims to load on. A host outside it gets `incompatible-version`. |
| Verified hosts | `verifiedHosts` in `compatibility.json` | `scripts/compatibility.mjs`, `scripts/doctor.mjs`, `scripts/verify-docs.mjs` | Only the hosts someone actually exercised, with evidence and a stated scope. A host inside the window but absent here is admitted by DSH, **not** verified by this project. |

`compatibility.json` mirrors `package.json` rather than replacing it:
`verify-docs` and `doctor` fail when `package`, `packageVersion` or
`declaredRange` disagree with `package.json`, when a verified host lies outside
`engines.dsh`, or when an entry has no evidence. Widening `engines.dsh` is a
compatibility claim and needs a proposal and review; it is never a way to make
a local install or CI pass.

DSH compares `engines.dsh` with prereleases participating in the range, so
`>=0.2.1-rc.2 <0.5.0-0` admits both `0.3.0-rc.4` and `0.4.0-rc.1`. The scripts use the same rule.
`docs/developing-dsh-plugins.md` has the DSH-side details of `engines.dsh`.

### Current record

| Item | Value |
| --- | --- |
| Current release | `0.5.7`, published to npm on 2026-12-29; adds support for DSH 0.4.0-rc.1 |
| Previous npm release | `0.5.6`; supports DSH 0.3.0-rc.4 and is refused by DSH 0.4.0-rc.1 (`incompatible-version`) |
| Declared DSH window | `>=0.2.1-rc.2 <0.5.0-0` |
| Verified hosts | `0.4.0-rc.1` — offline checks, real CLI/server/web shell in headless Chrome on a temporary `DSH_HOME`/profile; `0.3.0-rc.4` — previously recorded offline, preview and real-runtime baseline; exact scope and evidence in `compatibility.json` |
| Older npm releases | `0.5.5` and earlier declare `engines.dsh` `<0.3.0-0` (0.5.5) or narrower; DSH 0.3.0-rc.4 refuses them |
| Desktop GUI / real profile | **Not exercised** by the verified-host record: the Electron Desktop window, the `dshDesktop` `<webview>` carrier and a real daily profile remain on the manual checklist in [Verification guide](verification-guide.md); Desktop profile integration is handled separately |

### Compatibility commands

```bash
node scripts/compatibility.mjs                       # record agrees with package.json
node scripts/compatibility.mjs --host 0.4.0-rc.1     # admitted AND verified -> exit 0
node scripts/compatibility.mjs --host 0.4.0          # in window, not listed -> exit 1 (unverified)
node scripts/compatibility.mjs --host 0.5.0-rc.1     # outside window -> exit 1
node scripts/compatibility.mjs --host 0.3.0-rc.4     # admitted AND previously verified -> exit 0
node scripts/compatibility.mjs --host 0.4.0-rc.1 --json

node scripts/doctor.mjs                              # checkout health; host "not evaluated"
node scripts/doctor.mjs --host-version 0.4.0-rc.1
node scripts/doctor.mjs --asar "<path to resources/app.asar>" --json
node scripts/doctor.mjs --host-version 0.4.0-rc.1 --profile-root "<path to profile dir>"
```

Exit codes for both checkers: `0` healthy, `1` a failed or unverified check,
`2` bad arguments or unreadable files. `doctor` warnings (no host version
supplied, missing optional profile files) do not fail the run. Neither script
writes files, edits a profile, launches DSH or uses the network.

## Recording a newly verified host

1. Identify the exact host version from the running installation (for a
   packaged Desktop, `doctor --asar`; otherwise the version that installation
   reports). Do not use a range from a manifest as the host version.
2. Run the checks that match the claim, as described in
   [Verification guide](verification-guide.md): the offline suite of course;
   the Chromium-backed preview checks when the client contracts matter; and,
   for runtime evidence, install this checkout with the real DSH CLI under a
   temporary `DSH_HOME`/throwaway profile and exercise the real server and web
   shell. A host counts as verified only for the scope the evidence supports:
   state which of offline, preview, real runtime and real Desktop profile were
   actually run, and which were not. Temporary-profile runtime evidence does
   not cover the Electron window, the `dshDesktop` `<webview>` carrier or the
   user's daily desktop profile.
3. If the version is outside `engines.dsh`, first decide whether the plugin
   actually works there. If yes, change the range through a reviewed PR with
   the evidence; if no, fix the plugin. Do not add the host to
   `compatibility.json` while the range rejects it: the checker fails that as
   inconsistent.
4. Add or update the `verifiedHosts` entry in `compatibility.json` with
   `version`, `verifiedOn`, `scope` (separating offline/preview, runtime and
   what was not exercised) and concrete `evidence` strings (test file or
   command plus what it proves). Add the host to the "Current record" table
   above when it changes the summary.
5. Run `npm run verify:docs`, `node scripts/compatibility.mjs` and
   `node scripts/doctor.mjs --host-version <version>`.

When the package version changes, update `packageVersion` in
`compatibility.json` and the version in `SECURITY.md`; `verify-docs` fails
until both agree with `package.json`.

## Release checklist

Only the maintainer publishes. This section is the procedure to follow, not an
authorization or a promise that a release has happened.

1. **Sync docs and record.** `CHANGELOG.md` has an entry for the version;
   `README*.md`, `CONTRIBUTING.md`, `SECURITY.md`, `compatibility.json` and
   the guide pages describe the code that is actually on disk. No personal
   paths, tokens or real data in docs or screenshots.
2. **Offline gate.**

   ```bash
   npm run check
   npm test
   npm run verify:docs
   node scripts/compatibility.mjs
   node scripts/doctor.mjs --host-version 0.4.0-rc.1
   ```

3. **Browser-backed checks** for changes that reach them: `npm run test:ui`,
   `npm run test:composite`, `npm run smoke`. They need Chromium on the host;
   record which ran and which did not.
4. **Runtime and live checks** on the target DSH version with an isolated or
   disposable profile, following [Verification guide](verification-guide.md):
   the real CLI/server/web-shell procedure for runtime evidence, and the manual
   checklist for the Desktop window, webview carrier and real-profile surfaces.
   A linked checkout ignores `files`, so also install the packed tarball at
   least once before publishing.
5. **Pack inspection.**

   ```bash
   npm pack --dry-run
   ```

   The list must contain `lib/`, `assets/`, `docs/`, `skills/`, `scripts/`,
   `compatibility.json`, `cordis.patch.yml`, `screenshots.json`, `LICENSE`,
   `SECURITY.md`, `CODE_OF_CONDUCT.md`, `CONTRIBUTING.md`, `CHANGELOG.md` and
   the three READMEs. `package.json#files` is the source of that list;
   `verify-docs` fails if the guides' directories or `compatibility.json` are
   dropped from it.
6. **Version and tag.** The maintainer chooses the next version, updates
   `package.json`, `compatibility.json#packageVersion`, `SECURITY.md` and the
   changelog, then tags `vX.Y.Z` and publishes through the project's normal
   release flow. Do not bump the version or publish as a side effect of an
   unrelated repair, and do not advertise a version as published until it is.
   The scoped GitHub Packages mirror follows the published release; it does not
   make an unpublished checkout installable.
7. **Post-release smoke.** Install the published version pinned
   (`dsh plugin --profile web add dsh-sidepanel-web@<version>`) in a
   disposable profile, restart DSH `web`, and repeat the first three manual
   checks (tab appears, local page renders, Insert attaches one image).

### Rollback

- If a release is refused or breaks on a host, do not ask users to widen
  ranges or hand-edit profile lockfiles. Point the profile back at the
  previous known-good spec with the same plugin command (a pinned version or a
  `file:` tarball you kept), restart DSH, and verify the manual checklist
  again. For a local repair, `link:` the known-good checkout or `file:` its
  packed tarball.
- Keep the previous tarball or tag until the new release has passed the live
  check on the verified host.
- Record the bad version and the host in `compatibility.json` notes only when
  it is true and useful; never list a failed host as verified.

## Known traps

### DSH 0.4.0-rc.1 requires published 0.5.7; 0.5.6 is the rc.4 baseline

Release 0.5.7 is the first published npm version with the
`>=0.2.1-rc.2 <0.5.0-0` window for DSH 0.4.0-rc.1. Install it as
`dsh-sidepanel-web@0.5.7`. Release 0.5.6 uses the
`>=0.2.1-rc.2 <0.4.0-0` window for DSH 0.3.0-rc.4; DSH 0.4.0-rc.1 refuses it
because the window ends below 0.4.0. Older releases, including 0.5.5, declare
`<0.3.0-0` and are refused by DSH 0.3.0-rc.4. Pin a compatible release
explicitly instead of trusting an unpinned `latest`, especially while a
registry mirror or local cache may still serve older metadata. For local
development, install the checkout from a local clone (`link:`) or a tarball
from `npm pack` (`file:`).

### pnpm 11 blocks dependency install scripts

DSH 0.3.0-rc.4's plugin manager documents this behaviour: when pnpm 11 blocks
dependency scripts, the failed installation reports every pending
`allowBuilds` key in the profile under `pendingBuilds`, including keys left by
earlier attempts and keys suggested for git-hosted packages. The Web Plugins
page offers **Allow these scripts and retry**; the tool equivalent is
`approvedBuilds` on `install_bundle`, after the user approves those scripts.
A failed run restores `package.json` and `pnpm-lock.yaml` but deliberately not
`pnpm-workspace.yaml`. Approval is persisted by the recorded key, pins a
git-hosted package to its commit, and permits commands with the host user's
permissions.

dsh-sidepanel-web has **no dependencies and no install scripts**, so it never
needs a build-script approval. If an installation reports `pendingBuilds`,
read the names: they belong to other packages in the profile. Approve only
names you recognise and never a wildcard or blanket rule; do not hand-edit
`pnpm-workspace.yaml` or a lockfile to force it through. Installing this
plugin from a `link:` or `file:` spec needs no build step.

### Stale copies and dead APIs look like "the fix did not work"

- DSH keeps imported host modules in memory. Restart DSH after changing host
  files; changing only `lib/client.js` is picked up by a GUI refresh from a
  linked checkout.
- A profile can still resolve an old copy (for example npm 0.5.6 or a stale
  `vendor/` copy). `node scripts/doctor.mjs --profile-root <dir>
  --host-version <version>` reads the profile's dependency spec, bundle
  membership, installed package version and installed `engines.dsh` without
  writing anything. It does not repair the profile.
- `installSettingsSection` and `settingsNamespace` no longer exist in rc.4.
  If a change appears to do nothing, check whether it lives inside a guard for
  one of those removed APIs. The plugin's supported settings entry points are
  its own `plugins.row.config` / `plugins.bundle.config` pages and the
  overrides file.
- A refused bundle and a disabled plugin row both look inactive. Read the
  launcher output (`skipping profile bundle` or `disabling profile plugin`),
  then use `doctor` to separate "outside the window" from "inside the window
  but unverified" from "profile resolves another copy".

### Documentation drift

`npm run verify:docs` is the offline guard for the traps this repository has
already hit: links to files that were never committed, `requestRejection`
described as the rc.4 admission mechanism, Node floor or DSH window stated
differently in a README and `package.json`, npm installs presented as working
on rc.4, dead `npm run` names in docs, and a test script missing from
[Verification guide](verification-guide.md). Fix the document or the script;
do not weaken the check to hide a true failure. When a new document or script
legitimately changes the invariant, update `scripts/verify-docs.mjs` in the
same PR and say why.

## Where things live

| Path | Purpose |
| --- | --- |
| `scripts/verify-docs.mjs` | offline link, anchor, script, matrix, version and packaging checks |
| `scripts/compatibility.mjs` | SemVer window matcher and `compatibility.json` consistency check |
| `scripts/doctor.mjs` | read-only checkout, host (`--host-version` / `--asar`) and profile (`--profile-root`) health |
| `compatibility.json` | declared window mirror + verified hosts with evidence |
| `docs/verification-guide.md` | verification levels, complete test matrix, live checklist (0.3.0-rc.4 baseline and 0.4.0-rc.1) |
| `docs/developing-dsh-plugins.md` | rc.4 host and client contracts, re-checked on the 0.4.0-rc.1 web runtime where the compatibility record says so |
| `docs/usage.md` | architecture, runtime state and troubleshooting |
| `skills/dsh-sidepanel-web/SKILL.md` | short contributor/agent route map into these guides |
