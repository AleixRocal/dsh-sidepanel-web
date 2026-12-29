# Verification guide

What each check in this repository proves, what it does not prove, and how to
verify dsh-sidepanel-web against DSH **0.4.0-rc.1** (with the
**0.3.0-rc.4** baseline retained in the compatibility record) without touching a daily profile.

The short version: `npm test` is an offline contract suite with no Chromium
requirement. It cannot prove that a live DSH window renders the panel, so a
green offline run is necessary, not sufficient. There is real-runtime evidence
for `0.3.0-rc.4` (historical baseline) and `0.4.0-rc.1` (the current target):
each run used the real CLI on a temporary `DSH_HOME`/profile, exercised the
real HTTP server, and loaded the real web shell in headless Chrome (see
[Real 0.4.0-rc.1 runtime evidence](#real-040-rc1-runtime-evidence) and the rc.4
section below). Neither run covered the Electron Desktop window, the
`dshDesktop` `<webview>` carrier or a real user's desktop profile. Report the
levels you actually ran.

## Verification levels

| Level | What runs | Command | Needs Chromium | Needs a DSH process |
| --- | --- | --- | --- | --- |
| 0. Static + docs | `node --check` on every `lib/*.js`; link, anchor, script, test-matrix and version checks | `npm run check`, `npm run verify:docs` | no | no |
| 1. Offline contracts | 13 smoke scripts against stubs, fake hosts, in-process HTTP upstreams and temp directories | `npm test` | no (see `human-smoke` note below) | no |
| 2. Client composition | The real `lib/client.js` in the preview harness with a mock backend and a real browser | `npm run test:ui` | yes | no |
| 3. Host + Chromium | Composite screenshot render and the host CDP flow against a real Chromium | `npm run test:composite`, `npm run smoke` | yes | no |
| 4. Real DSH runtime | Real 0.4.0-rc.1 (and recorded 0.3.0-rc.4) CLI installs this checkout with a temporary `DSH_HOME`/throwaway profile; real server; real web shell in headless Chrome | independent runtime procedure; result recorded in `compatibility.json` | yes | yes (temporary) |
| 5. Desktop GUI / real profile | Electron Desktop window, `dshDesktop` `<webview>` carrier and a real profile | manual checklist below | browser on the host | yes |

The offline levels are reproducible on Windows, Linux and macOS with Node 22+
(the `engines.node` floor in `package.json`). This round was verified with Node
24.15.0 on Windows; the commands are the same in PowerShell and POSIX shells.
Level 4 was run for `0.4.0-rc.1` and is recorded for the `0.3.0-rc.4` baseline;
level 5 remains manual and is not claimed by either record.

## What `npm test` runs

`npm test` chains the thirteen scripts below. All of them are designed to run
without a Chromium binary: they use stub CDP objects, fake bridges, real
loopback HTTP servers or temp directories. `human-smoke.mjs` additionally
launches a real browser when one exists on the host and records the probe as
`skipped` when none is available; `settings-smoke.mjs` skips cleanly when the
host refuses to spawn `node`. If a script prints `skipped`, read the reason
instead of counting that part as passed.

| Script | npm alias | What it pins | Chromium | In `npm test` |
| --- | --- | --- | --- | --- |
| `test/url-smoke.mjs` | `npm run test:url` | Address-bar rules in `lib/url.js` and the mirrored block inside `lib/client.js` agree on the same corpus; drift fails | no | yes |
| `test/session-smoke.mjs` | `npm run test:session` | Conversation key from `x-sidepanel-session` / `?s=`, with sanitising and fallback to `default` | no | yes |
| `test/status-smoke.mjs` | `npm run test:status` | `/status` costs one CDP round trip per poll; profile application is idempotent per session | no (stubbed CDP) | yes |
| `test/stream-smoke.mjs` | `npm run test:stream` | Screencast lifecycle: a release or tab switch while Chrome is arming does not leave frames encoding; `stopStream()` stops the casting session | no (stubbed service) | yes |
| `test/proxy-smoke.mjs` | `npm run test:proxy` | Rewriting proxy rules: import maps, `data-action` vs `action=`, form actions, inlined JS, `<script type="module">` sources, `<meta content>`, cookie jar wiring and `proxifyUrl` | no (local HTTP upstreams) | yes |
| `test/settings-smoke.mjs` | `npm run test:settings` | Override file read/write/clear, corrupt JSON ignored, detection order of Chrome candidates; runs in a child process with a temp state directory | no | yes |
| `test/browse-smoke.mjs` | `npm run test:browse` | `/browse` lists directories and executables without reading file contents; order, filtering and path refusals | no | yes |
| `test/cookies-smoke.mjs` | `npm run test:cookies` | RFC 6265 jar: parsing, attributes, domain/path matching, expiry, `__Host-`/`__Secure-`, persistence round-trip, corrupt file, `persistent: false` never touches disk | no | yes |
| `test/human-smoke.mjs` | `npm run test:human` | Human-mode flags, UA/client hints, locale/timezone script, script-id cleanup, device preset vs human profile, external endpoints; optional live-browser probe | optional probe | yes |
| `test/native-smoke.mjs` | `npm run test:native` | Desktop `app` carrier handshake with a fake `dshDesktop.browser` bridge: carrier choice, partition passthrough, lease release | no | yes |
| `test/banner-smoke.mjs` | `npm run test:banner` | Restart warning from the real client module loaded through `window.__ModuleLoader__` with a React stub and fake timers | no | yes |
| `test/build-smoke.mjs` | `npm run test:build` | Loaded-vs-disk build fingerprint units and the `/status` endpoint through the real plugin copied to a temp dir with a stub host | no | yes |
| `test/rc4-host-smoke.mjs` | `npm run test:rc4-host` | DSH 0.3.0-rc.4 host admission: all 28 named routes register `auth: "required"`; the proxy prefix uses a selector function; a valid `sidepanel_render` cookie is `anonymous` only on the proxy prefix; missing, empty or forged cookies get 401 before reaching the upstream; the composite route mints the cookie scoped to `/api/sidepanel-web/p/`; the cookie does not unlock `/status`; an authenticated session still works on both; legacy hosts exposing `connection.requestRejection` stay enforced | no (HTTP host reproducing rc.4 order) | no |

`npm run test:rc4-host` runs only the last script. The rc.4 client-side
contracts (visibility from `useTabInfo`, `useSessions`, `createDrafts` upload
argument) are exercised in the preview behaviour harness, which is
Chromium-backed; see the next table.

## Tests outside `npm test`

Every runnable `test/**/*.mjs` script is listed here. `test/support/env.mjs` is a
helper, not a test. `scripts/verify-docs.mjs` enforces that this table and the
one above mention every runnable test; add new scripts here when you add them.

| Script | npm alias / how to run | What it covers | Needs |
| --- | --- | --- | --- |
| `test/preview/behavior.mjs` | `npm run test:ui` | Real `lib/client.js` in the preview harness: Esc in CDP and native carriers, forced public origin, Insert payload, one composite image via `createDrafts` + `addAttachments`, rc.4 visibility/upload contracts | Chromium, React UMD in `test/preview/vendor/` (setup in [preview README](../test/preview/README.md)), preview server on port 7788 or `PORT`; starts one if missing |
| `test/preview/mockups.mjs` | `npm run mockups` | Re-renders `assets/banner.png` and the four storefront mockups; follow the screenshot privacy rule in [CONTRIBUTING](../CONTRIBUTING.md) | Chromium, preview vendor files, preview server (started if needed) |
| `test/preview/shoot.mjs` | `node test/preview/shoot.mjs` | Batch screenshots of panel states into `test/preview/shots/` (gitignored) | Chromium, preview server on port 7788 or `PREVIEW_URL`; its browser uses port 9333 |
| `test/preview/server.mjs` | `node test/preview/server.mjs` | Serves the preview harness at `http://127.0.0.1:7788/harness.html` (port via `PORT`); no DSH, no real browser needed to serve | Node only |
| `test/composite-smoke.mjs` | `npm run test:composite` | Real Chromium composite: one PNG with all pick pins, grown to fit picks over a tall page | Chromium (`CHROME_PATH` or a detected binary) |
| `test/host-smoke.mjs` | `npm run smoke` | Real service layer against Chromium over CDP: `status()`, `shot()`, `elementAt()`, `DevToolsActivePort` and page checks | Chromium; writes the documented default profile `~/.local/share/dsh-sidepanel-web/profile` and screenshots under `~/.cache/ab-host-smoke`; `HOME_URL` overrides the start page |
| `test/launcher-smoke.mjs` | `node test/launcher-smoke.mjs` | `launchChrome` → connect → screenshot → element → `stopChrome`; skips when the host has no browser binary | Chromium |
| `test/service-smoke.mjs` | `node test/service-smoke.mjs` | Direct call into the real service (`lib/service.js`): `status`, `shot`, `elementAt`; prints `hint` when no browser endpoint is available; writes `ab-service-shot.jpg` to the OS temp directory | a reachable Chromium / CDP endpoint |
| `test/cdp-smoke.mjs` | `node test/cdp-smoke.mjs` | Legacy direct-CDP probe against an already-attached local browser state file (`~/.local/state/ego-lite-linux/browser.json`); skips when absent | an already attached browser; not part of the normal suite |

## Running the checks

```bash
# every PR
npm run check
npm test
npm run verify:docs
node scripts/compatibility.mjs --host 0.3.0-rc.4
node scripts/doctor.mjs --host-version 0.3.0-rc.4

# browser-backed levels, when the change reaches them
npm run test:ui
npm run test:composite
npm run smoke
```

PowerShell and POSIX shells use the same npm commands. Environment variables
differ only in how you set them:

```powershell
$env:CHROME_PATH = "C:\Program Files\Google\Chrome\Application\chrome.exe"
npm run test:ui
```

```bash
CHROME_PATH=/usr/bin/google-chrome npm run test:ui
```

Environment variables read by the tests and preview harness:

- `CHROME_PATH`: browser binary for the Chromium-backed scripts.
  On Windows, `test/preview/behavior.mjs`, `mockups.mjs` and `shoot.mjs` do not
  auto-detect the default Chrome install path: they look for POSIX paths or
  `google-chrome` on `PATH` unless `CHROME_PATH` is set to the installed
  `chrome.exe`. Without it they fail with `spawn google-chrome ENOENT`.
- `PORT` (default 7788) and `PREVIEW_URL` (for `shoot.mjs`): preview server
  address. For example `$env:PORT = "7799"` in PowerShell or
  `PORT=7799 npm run test:ui` in a POSIX shell keeps a running preview on 7788.
- `DSH_SIDEPANEL_STATE_DIR`: relocates the settings override file
  (`<dir>/settings.json`); tests use it to stay out of your real state.
- `ONLY`: with `npm run mockups`, re-renders only images whose name contains the
  value (for example `ONLY=02`).
- `HOME_URL`: start page for `test/host-smoke.mjs`.

`node scripts/doctor.mjs --json` and `node scripts/compatibility.mjs --json`
emit machine-readable output for scripts; `node scripts/doctor.mjs --help` and
`node scripts/compatibility.mjs --help` list flags and exit codes. Neither uses
the network or writes files.

### Reading the compatibility verdicts

`scripts/compatibility.mjs --host <version>` and `doctor --host-version` keep
two facts apart:

- **Outside `engines.dsh`**: DSH refuses the bundle with
  `incompatible-version`. The scripts exit 1.
- **Inside `engines.dsh` but absent from `verifiedHosts` in
  `compatibility.json`**: DSH admits the bundle, but this project has no
  verification record for that host. The scripts exit 1 and call it unverified.
- **Inside the window and listed as verified**: exit 0. Today that is only
  `0.3.0-rc.4`.

To get the version of a packaged DSH Desktop without unpacking it:

```powershell
node scripts/doctor.mjs --asar "$env:LOCALAPPDATA\Programs\DeepSeek Harness\resources\app.asar"
```

```bash
node scripts/doctor.mjs --asar "/path/to/DeepSeek Harness/resources/app.asar"
```

The script reads the root `package.json` from the archive header, read-only.
On an npm or source installation, pass the version reported by that
installation with `--host-version` instead.

## Real 0.4.0-rc.1 runtime evidence

The current compatibility record was verified against the installed DSH
0.4.0-rc.1 runtime with a temporary `DSH_HOME` and a web-template profile
linked to this 0.5.7 checkout. Full scope and evidence strings are in
[`compatibility.json`](../compatibility.json); in summary:

- **Install and load.** The real 0.4.0-rc.1 CLI accepted the linked checkout
  and composed the bundle without `incompatible-version`.
- **Real routes.** With the temporary host's session cookie,
  `/api/sidepanel-web/status` returned 200 JSON (`ok: true`) and the live
  Chromium attached; `/shot`, `/viewport`, `/tabs`, `/annotations/count` and
  `/stream` returned 200. A probe without the session cookie was refused by
  the host.
- **Real web shell.** In headless Chrome the page booted the
  dsh-sidepanel-web client with no uncaught exceptions, console errors or
  failed network responses. The right-sidebar guide offered "Navegador con
  anotaciones"; it opened the "Navegador" tab, displayed the toolbar and live
  page frame, and polled status/screenshot/tabs successfully.
- **Not covered.** The Electron Desktop window, `dshDesktop` native carrier,
  native/embedded app carriers and the user's real desktop profile were not
  driven in this run. Use the checklist below for those surfaces.

## Real rc.4 runtime evidence (recorded baseline)

Beyond the offline and preview levels, `0.3.0-rc.4` was exercised against the
real DSH runtime in an independent verification. The exact scope and evidence
strings are in [`compatibility.json`](../compatibility.json); in summary:

- **Install and composition.** With a temporary `DSH_HOME` and throwaway web
  profile, `dsh plugin --profile web add link:<repo>` using the real
  `@deepseek-ai/dsh` 0.3.0-rc.4 CLI exited 0 with no `incompatible-version`;
  the bundle landed in `dsh.profile.bundles` and appeared in `--dump-config`.
- **Real server admission and proxy.** On a real rc.4 loopback server:
  28/28 exact routes answered 401 without a session; `/status` with a real rc.4
  session cookie answered 200 JSON; an authenticated proxy request answered
  200 and reached the upstream fixture. The composite route admitted only the
  proxy-path render cookie: the probe and Chrome carrying `sidepanel_render`
  reached the fixture (2 additional upstream hits), while proxy requests
  without the cookie or with a forged one answered 401 with 0 upstream hits.
  The render-cookie value did not open `/status`.
- **Real web shell.** In headless Chrome the rc.4 boot manifest included
  `dsh-sidepanel-web/client.js`, the combined client bundle returned 200
  (221378 bytes), and the page produced no uncaught exceptions or console
  errors. The right-sidebar guide showed "Navegador con anotaciones" and
  opened the "Navegador" tab with its toolbar, issuing real requests to
  `/api/sidepanel-web/{status,shot,annotations/count,tabs}`.
- **Edge cases.** With no Chrome available (`autoLaunch: false`), `/status`
  returned 200 `ok: false`, `/shot` 503 and `/start` `ok: false`. A build-stale
  check on a temporary copy moved `stale` from `false` to `true` with modified
  `lib/client.js`. Navigation/visibility and two-session behaviour were covered
  by the Chromium preview harness.

**Not covered by that record:** the user's real desktop profile, the DSH
Desktop Electron window and the `dshDesktop` `<webview>` app carrier. The
temporary-profile run is evidence about the real rc.4 CLI/server/web runtime,
not proof that the Desktop surface or a particular daily profile works;
Desktop profile integration is handled separately. Use the checklist below
for those surfaces.

## Live DSH check in an isolated profile (0.4.0-rc.1 and 0.3.0-rc.4)

The offline suite and the temporary-profile runtime run do not cover a real
desktop profile or the Electron Desktop window. Use this checklist for those
surfaces, after an upgrade, before a release, or whenever a report says the
tab does not load. Do not hand-edit a daily profile or use real
customer/session data.

1. **Choose the install for your host.** For DSH 0.4.0-rc.1, pin published
   0.5.7:

   ```bash
   dsh plugin --profile <name> add dsh-sidepanel-web@0.5.7
   ```

   For DSH 0.3.0-rc.4, pin 0.5.6 instead. Older releases, including npm 0.5.5,
   declare `engines.dsh` `<0.3.0-0` and rc.4 refuses them.

   ```bash
   dsh plugin --profile <name> add dsh-sidepanel-web@0.5.6
   ```

   To exercise local edits instead, link the checkout from its root:

   ```bash
   dsh plugin --profile <name> add link:"$PWD"
   ```

   For a throwaway profile, keep the same `--profile <name>` in the launch
   command; if your installation only has the standard profiles, use `web`
   and do not edit its files by hand. A profile lives under
   `~/.dsh/profiles/<name>`.

2. **Start DSH on a loopback port you control.** On rc.4 the documented Web
   start command is `dsh --profile web`; `--no-open` skips opening a browser,
   `--host 127.0.0.1` keeps it on loopback, and `--port 0` lets the OS pick a
   free port (or pass a specific port):

   ```bash
   dsh --profile web --no-open --host 127.0.0.1 --port 0
   ```

   Open the printed `dsh web:` root URL yourself. Restart after any host-side
   (`lib/index.js`, `lib/service.js`, …) change; a GUI refresh is enough only
   for `lib/client.js`, which the linked checkout serves directly.

3. **Run the manual checklist** and record each result as passed, failed or not
   run. "Not run" is a valid result; do not infer it from the offline suite.

   - [ ] The right-sidebar guide shows **Browser** with the plugin icon and
     title; clicking it opens the panel.
   - [ ] Open DevTools → Network: while the Browser tab is hidden (another
     sidebar tab is active), the panel sends no periodic `/status` polls or
     `/shot` requests; they resume when the tab becomes visible again.
   - [ ] Enter a local/dev URL: the page renders in the native proxy carrier
     under `/api/sidepanel-web/p/…` (not an empty frame, no 401 in the
     Network panel).
   - [ ] Pick an element, write a note and choose **Insert**: the composer gets
     the annotation text and one annotated image; no error toast about the
     image attachment.
   - [ ] Open a public URL that refuses framing: it renders through the remote
     carrier (CDP or the desktop `app` webview where the bridge exists).
   - [ ] Open the plugin configuration page (Plugins → dsh-sidepanel-web):
     detected browsers and the save/restore actions work; saving writes the
     override file below and reconnects.
   - [ ] Change a file under `lib/` and wait for a poll: the restart notice
     appears and its copy button copies the restart command; after restarting
     DSH the notice is gone.
   - [ ] DSH logs and the browser console show no slot or host registration
     error for `dsh-sidepanel-web`.

4. **Clean up.** Close the DSH process you started and delete only the
   throwaway profile directory you created. Leave your daily profile alone.

The state the manual check may create (see [Architecture and
operations](usage.md)): the override file
`~/.local/state/dsh-sidepanel-web/settings.json`, the cookie jar
`~/.local/state/dsh-sidepanel-web/cookies.json`, the Chromium profile under
`~/.local/share/dsh-sidepanel-web/profile`, and annotation JSON under
`~/.dsh/data/dsh-sidepanel-web/annotations/`. Tests that write these paths use
temporary directories; `npm run smoke` uses the real default profile and cache
paths listed above.

## Adding or changing a test

- Put zero-Chromium contract tests in `test/*-smoke.mjs` and add them to the
  `test` chain in `package.json`.
- Give browser-backed scripts their own `test:*` alias or document the direct
  `node` command here.
- Add the new script to the matching table in this file; `npm run
  verify:docs` fails until the matrix covers it.
- A behaviour fix needs a test that fails before the fix and passes after it.
  For a live-only defect, add the smallest offline assertion that captures the
  host/client contract and keep the manual step in the checklist above.
