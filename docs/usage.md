# Architecture and operations

A companion for operators and contributors: how the running plugin is put
together, which state it writes, and where to look when it does not work. The
user-facing walkthrough, screenshots and configuration table are in the
[README](../README.md); this page links there instead of repeating them.

## Mental model

The plugin has a **host half** running inside DSH and a **client half** running
in the Web GUI's browser:

```text
DSH Web GUI (browser)
  └─ Browser tab  (sidebar.right.pane.tab → BrowserTab in lib/client.js)
       ├─ native carrier  → sandboxed iframe
       │                     └─ /api/sidepanel-web/p/<origin>/<path>
       │                          └─ lib/proxy.js rewriting proxy → local/dev server
       ├─ app carrier     → DSH Desktop webview through globalThis.dshDesktop.browser
       │                     (only when the bridge exists; else falls back to CDP)
       └─ remote carrier  → CDP Chromium (lib/service.js + lib/cdp.js + lib/launcher.js)

host half (lib/index.js)
  ├─ 28 exact routes under /api/sidepanel-web/   auth: "required"
  ├─ /api/sidepanel-web/p/ prefix proxy          auth selector: render cookie → anonymous
  ├─ per-session service state (svc.run(sessionKey, ...))
  └─ annotations JSON, cookie jar, build fingerprint, settings overrides
```

The carrier rules, switching buttons and annotation flow are described in
[The two carriers](../README.md#the-two-carriers) and
[How it works](../README.md#how-it-works). For plugin-development level detail
of the rc.4 contracts, see
[Developing DSH plugins](developing-dsh-plugins.md).

### Host routes and admission

All route paths live in `ROUTES` in `lib/index.js`. The named routes are:
`status`, `page`, `shot`, `fullshot`, `composite`, `element`, `navigate`,
`stop`, `start`, `nav`, `viewport`, `hover`, `stream`, `mark`,
`marks/clear`, `annotations`, `annotations/count`, `input`, `selection`,
`tabs`, `mobile`, `device`, `freeze`, `crop`, `marks/remove`, `settings`,
`browse`, `cookies` — 28 exact routes under `/api/sidepanel-web/`.

- On **DSH 0.3.0-rc.4** each exact route registers `auth: "required"`; the host
  admits only a request with a live DSH session, before the handler runs.
- The only anonymous admission is the proxy prefix `/api/sidepanel-web/p/`,
  through the `proxyAuth` selector and only with the current per-process
  `sidepanel_render` cookie (constant-time compare). That cookie is minted for
  the composite screenshot renderer and is scoped to that prefix.
- Older hosts that still expose `connection.requestRejection` keep being
  enforced by the legacy `denied()` check in the handler.

`test/rc4-host-smoke.mjs` proves this policy offline; the independent rc.4
runtime run recorded in [`compatibility.json`](../compatibility.json) also
exercised it against the real rc.4 server (28/28 named routes 401 without a
session, authenticated proxy 200, render cookie limited to the proxy prefix).
See [Verification guide](verification-guide.md).

## Runtime state

Paths use `~` for the user's home directory. Defaults are what the code uses
when no environment variable or config key overrides them.

| State | Default location | Set by | Notes |
| --- | --- | --- | --- |
| Settings overrides | `~/.local/state/dsh-sidepanel-web/settings.json` | `DSH_SIDEPANEL_STATE_DIR`, else `XDG_STATE_HOME` + `/dsh-sidepanel-web`, else the XDG default | Written by the plugin's config page and the browser settings dialog. Layered over the plugin's declared `config` in the profile patch. |
| Native-carrier cookie jar | `~/.local/state/dsh-sidepanel-web/cookies.json` | config `cookieStore`; `persistentCookies: false` keeps it in memory only | RFC 6265 jar keyed by domain, path and name. `0600` file in a `0700` directory by default; changing the path or turning persistence off purges the old file. |
| Annotation JSON | `~/.dsh/data/dsh-sidepanel-web/annotations/<day>-<host>.json` | no override | One file per day and host; holds the annotation detail the chat message points to as `file#n`. |
| CDP attach state | `~/.local/state/dsh-sidepanel-web/browser.json` | `DSH_SIDEPANEL_WS_URL` / `wsUrl` / `cdpUrl` take priority | The legacy `~/.local/state/ego-lite-linux/browser.json` is also read. |
| Chromium profile | `~/.local/share/dsh-sidepanel-web/profile` | config `profileDir` | Persistent browser profile used when the plugin launches Chromium; dedicated to the plugin. |
| Renderer cookie | memory only | generated per process at plugin start | 24 random bytes, hex; `sidepanel_render`; never written to disk. |
| Restart/build state | memory only | tracked at plugin import | `/status` reports `build.stale`, changed paths, loaded and disk versions. |

`DSH_SIDEPANEL_STATE_DIR` relocates the **settings override file only**. The
cookie jar, the Chromium profile and annotation JSON keep their own paths and
overrides (`cookieStore`, `profileDir`, and the home directory). Tests use temp
directories and explicit `cookieStore` values so they do not touch the real
state.

### Configuration precedence

1. `DEFAULTS` in `lib/index.js` (documented in the [README configuration
   table](../README.md#configuration)).
2. The plugin row's `config` in the profile patch.
3. The override file written by the plugin page. Only `OVERRIDE_KEYS` from
   `lib/settings.js` can be written there: `wsUrl`, `cdpUrl`, `chromePath`,
   `headless`, `autoLaunch`, `profileDir`, `humanMode`, `locale`, `ua`,
   `timezone`. An empty string removes the key from the override file; a
   corrupt or mistyped file is ignored rather than breaking startup.

Chrome discovery also honours `DSH_SIDEPANEL_CHROME`, `DSH_CHROME_PATH`,
`CHROME_PATH` and `PUPPETEER_EXECUTABLE_PATH` (see `lib/launcher.js` and the
README). With `cdpUrl` or `wsUrl` the plugin attaches to an existing browser
instead of launching its own.

### Sessions and visibility

The client identifies its conversation with `x-sidepanel-session` or `?s=`;
the host scopes service work per conversation so two tabs in different chats
do not share one CDP page. Under rc.4 the tab body has `sessionId` and
`useTabInfo`; it derives visibility from `useTabInfo().tab.visible` and stops
background polling, screenshots and active-session updates while hidden.

## Troubleshooting

Start with the read-only doctor against the version and, when relevant, the
profile that is actually running:

```bash
node scripts/doctor.mjs --host-version 0.3.0-rc.4 --profile-root "<profile dir>"
```

| Symptom | Likely cause | Where to look / what to run |
| --- | --- | --- |
| Install refused with `incompatible-version` | `engines.dsh` of the resolved package rejects the running DSH | `node scripts/compatibility.mjs --host <version>`; pin `dsh-sidepanel-web@0.5.6` for DSH 0.3.0-rc.4. Older releases, including 0.5.5, declare `<0.3.0-0` and fail on rc.4. Do not widen ranges to force it. |
| Browser tab missing or panel never appears | Bundle not installed, disabled, not in `dsh.profile.bundles`, or profile resolves a stale copy | `doctor --profile-root`; read DSH launcher output for `skipping profile bundle` / `disabling profile plugin`; restart DSH; check the GUI console for a module load error. |
| Local page is blank in the native view; Network shows 401 on `/api/sidepanel-web/p/…` | A normal authenticated request should pass `auth: "required"`; the renderer path needs the `sidepanel_render` cookie selector | Confirm the device is DSH 0.3.0-rc.4 and the host code has the rc.4 `auth` wiring (`npm run test:rc4-host`). Do not work around it by making the prefix anonymous. |
| Public page blank, or local page with HMR misbehaves, in native view | WebSocket/HMR is not proxied; public pages run through CDP unless forced | Use **Remote view (CDP)**; see [Known limitations](../README.md#known-limitations). Force native only for origins you trust. |
| Insert adds text but no image | Composer draft upload path unavailable or called without `uploadImages` | On rc.4 `createDrafts(sessionId, files, true)` is required before `addAttachments(ids)`; verify the `conversation` injection is present. `npm run test:ui` covers the composer path with Chromium. |
| Panel keeps polling while hidden or reacts for another chat | Visibility/session handling regressed | Check `useTabInfo().tab.visible` derivation and `activeSid` updates in `lib/client.js`; `test/banner-smoke.mjs` and the preview harness cover this. |
| Config page saves nothing | Overrides path differs from where you look, or the key is not in `OVERRIDE_KEYS` | Check `DSH_SIDEPANEL_STATE_DIR` / `XDG_STATE_HOME`; the page reports HTTP errors; a corrupt file is ignored on read. |
| Restart notice appears after editing `lib/` | Loaded modules are still the old build on disk | Restart DSH; the notice names loaded and disk versions. A GUI refresh only reloads `lib/client.js` from a linked checkout. |
| Chrome not found | No detected browser or packed app | Set `chromePath` in the config page or plugin config, or point `cdpUrl` / `wsUrl` at an existing browser. |

## Operational notes

- **Logs and test output are not proof of live GUI success.** The recorded
  rc.4 runtime evidence covers the real web shell in headless Chrome on a
  temporary profile, not the Electron Desktop window, the webview carrier or a
  real daily profile. Follow the checklist in
  [Verification guide](verification-guide.md) for those and record what was not
  run.
- **Do not hand-edit profiles to fix a refusal.** The plugin's own config page
  writes only its override file. Profile installation and composition belong
  to DSH's plugin tooling; `doctor --profile-root` is read-only.
- **Keep secrets out of docs, issues and screenshots.** Tokens, session
  cookies, private paths and real customer data never belong in a report; see
  [SECURITY.md](../SECURITY.md).
- **Screenshots are mockups.** `npm run mockups` renders the fictional
  storefront and invented conversation; do not replace them with captures of
  a real session.
- **Release or rollback** follows
  [Maintenance workflow](maintenance-workflow.md) and its checklist.
