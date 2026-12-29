# Changelog

All notable changes to this project. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project uses
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.5.7] - 2026-12-29

### Fixed

- **DSH 0.4.0-rc.1 load compatibility.** `engines.dsh` now admits the 0.4 line up to `<0.5.0-0` while keeping the DSH 0.2.1/0.3 baseline. The real 0.4.0-rc.1 runtime had already loaded the host half and rendered the right-sidebar tab once the manifest admitted it; this release records that verification instead of relying on the old declaration.
- **Verified on the real 0.4.0-rc.1 web runtime.** On a temporary `DSH_HOME` and web-template profile, the real CLI accepted the linked checkout, the server answered the authenticated sidepanel routes, and headless Chrome opened "Navegador con anotaciones", rendered the live page frame and polled status/screenshot/tabs with no client errors. The Electron Desktop window and native carriers remain unexercised and are called out in `compatibility.json`.
- **Compatibility record and docs.** `compatibility.json` records `0.4.0-rc.1` beside the historical `0.3.0-rc.4` entry; README, SECURITY, CONTRIBUTING, maintenance, verification and the contributor skill describe the published 0.5.7 release and the earlier 0.5.6 baseline. `scripts/verify-docs.mjs` checks the new window and both hosts.

## [0.5.6] - 2026-12-18

### Added

- **Verification and contributor guides.** `docs/verification-guide.md` (verification levels, complete test matrix, real rc.4 runtime evidence and the manual Desktop/real-profile checklist), `docs/maintenance-workflow.md` (compatibility record, release/rollback checklist, pinned-install and pnpm 11 traps), `docs/developing-dsh-plugins.md` (rc.4 host/client contracts, reading the installed `app.asar`, pitfalls) and `docs/usage.md` (architecture, runtime state, troubleshooting), linked from the README's new **Documentation & development** table.
- **Executable offline checks.** `scripts/verify-docs.mjs` (`npm run verify:docs`: links, anchors, cited npm scripts, test matrix coverage, version/engine and packaging consistency), `scripts/compatibility.mjs` (`npm run compat`: `compatibility.json` against `package.json`, optional `--host`) and `scripts/doctor.mjs` (`npm run doctor`: read-only checkout, host and profile health; optional `--host-version`, `--asar`, `--profile-root`). All three are zero-dependency and never write to a profile or use the network.
- **Compatibility record and contributor skill.** `compatibility.json` lists only verified DSH hosts with evidence and an explicit scope: `0.3.0-rc.4` is backed by the offline contracts, the Chromium preview harness, and independent real-runtime verification with the rc.4 CLI, HTTP server and web shell in headless Chrome on a temporary `DSH_HOME`/profile. `skills/dsh-sidepanel-web/SKILL.md` is a short route map for contributors and coding agents.

### Fixed

- **Compatible with DSH 0.3.0-rc.4 (the current host).** `engines.dsh` now allows `<0.4.0-0` instead of `<0.3.0-0`, which excluded the whole 0.3.0 release line including the host's own `0.3.0-rc.4`.
- **DSH 0.3.0-rc.4 host admission.** rc.4 admits a request before the route handler runs: a route without `auth` is `required`, and `connection.requestRejection` is gone. Every named route now registers `auth: "required"`, and the proxy prefix uses an auth selector that returns `anonymous` only for a valid per-process `sidepanel_render` cookie and `required` otherwise. The composite renderer's probe and screenshot of a proxied page therefore reach the proxy handler again under rc.4, while ordinary routes, a missing or forged render cookie, and the render cookie on any non-proxy route stay rejected. Hosts that still expose `requestRejection` keep the legacy in-handler check.
- **DSH 0.3.0-rc.4 right-sidebar tab bridge.** The tab body receives `sessionId` and `useTabInfo`; flat `visible`, `workspacePath`, `workspace` and `tab` props are no longer sent. `BrowserTab` now derives `visible` from `useTabInfo().tab.visible` (still honoring the flat prop on older hosts) and passes it to `PanelTab`, `IframePanel`, `AppNativePanel` and `BuildBanner`. Hidden kept-mounted tabs no longer poll `/status` or screenshots, no longer overwrite the active session id used for host requests, and an armed annotation disarms when its tab becomes hidden. The desktop lease still keys on the workspace cwd: when `workspacePath` is absent it is read from the session via the framework `useSessions` hook.
- **A new `params.url` navigation reaches the carrier in the same render.** When `useTabInfo().tab.navigation` reports a new URL with a bumped revision, the panel no longer hands the carrier one stale `initialUrl` while its own hook already has the new target; that stale render could queue an older navigation that overwrote the new one (the A→B open lost B). The carrier is now seeded from the live params in that render, so the new navigation is not lost. A revision bump whose URL is already the current page is a no-op (`current === wanted`), not another navigation.
- **DSH 0.3.0-rc.4 composer drafts.** `conversation.createDrafts(sessionId, files, uploadImages)` requires `uploadImages` as its third argument; `DraftWriter` now passes `true` so an annotation image is staged with an upload like the host composer's own attachments instead of remaining an un-uploaded image draft.
- **Dead settings-section registration removed.** rc.4 no longer ships `installSettingsSection` / `settingsNamespace`; the guarded block that used them was unreachable. The plugin's own configuration page (`plugins.row.config` / `plugins.bundle.config`) and its overrides file remain unchanged.
- **Packaged files are complete.** Restored the `assets/` directory (icon, banner, screenshots) and the `LICENSE`, `SECURITY.md` and `CODE_OF_CONDUCT.md` files declared by the package manifest but missing from the workspace checkout.

### Changed

- **Repository artwork refreshed from the current client.** `assets/banner.png` and the four `assets/screenshots/*.png` mockups were regenerated with `npm run mockups` against the rc.4 client and preview harness. They remain fictional Northwind Supply / `example.com` mockups with no real account, customer or GUI capture.
- **Release `0.5.6`.** This is the first npm release that supports DSH 0.3.0-rc.4, superseding 0.5.5 whose `engines.dsh` refused rc.4; `engines.dsh` stays `>=0.2.1-rc.2 <0.4.0-0`.
- **Docs and packaging follow the rc.4 reality.** `package.json#files` now ships `docs/`, `skills/`, `scripts/` and `compatibility.json`; READMEs, CONTRIBUTING and SECURITY state the real rc.4 route admission, the 13-script offline suite, the Node 22+ floor, published-install instructions (pin `dsh-sidepanel-web@0.5.6`; older 0.5.5 is refused by rc.4) and the historical status of `docs/browser-integration.md`. The rc.4 record explicitly separates offline/preview checks, real-runtime evidence on a temporary profile, and the Desktop Electron window, `dshDesktop` webview and real desktop profile that remain unexercised.

## [0.5.4] - 2026-12-10

### Added

- **The restart notice names both builds and copies the restart command.** `/status` also reports
  `build.diskVersion`; the notice now reads "loaded X · disk Y" and offers the `dsh web` command as a
  copy button, so the gap is named before the restart.
- **A rejected custom UA is announced.** A UA that is not a Chrome UA is ignored on purpose; the
  browser settings dialog and the plugin config page now say so, in EN/ES/CA, instead of silently
  keeping the real Chrome version.

### Fixed

- **A file replaced before the panel opens still counts as a change.** The build fingerprint is
  taken when the plugin loads, not on the first `/status`, so an update that lands during DSH boot
  still raises the restart notice. A failed read is retried on the next poll and logged once per
  outage, instead of staying silent for the process lifetime.
- **The stale-build notice is readable.** A translucent amber over a light surface sat at 1.7:1;
  the notice now uses a solid warn fill (7.3:1 text, 4.1:1 edge) with a visible focus ring in both
  carriers, and it reuses the `/status` poll the panel already makes instead of a second request.
- **The locales match the UI.** `ca`, `en` and `es` carry the restart-notice and rejected-UA keys,
  and the annotation-detail keys no longer in use are gone.

## [0.5.3] - 2026-12-04

### Added

- **The panel says when the loaded build is not the one on disk.** DSH keeps imported
  modules in memory, so replacing `lib/` while it runs leaves the old build active with
  nothing said (2026-12-03: the login fix was on disk, the panel kept the previous shim
  and logins failed). `/status` now reports `build.stale` with the changed paths, and the
  Browser tab shows a notice asking for a DSH restart. Detection stats every file and only
  hashes the ones whose size or mtime moved.
- **The restart notice names both builds and copies the restart command.** `/status` also reports
  `build.diskVersion`; the notice now reads "loaded X · disk Y" and offers the `dsh web` command as a
  copy button, so the gap is named before the restart.
- **A rejected custom UA is announced.** A UA that is not a Chrome UA is ignored on purpose; the
  browser settings dialog now says so, in EN/ES/CA, instead of silently keeping the real Chrome version.
- **Catalan UI.** `ca` joins `en` and `es`, with all 172 keys translated.

## [0.5.2] - 2026-12-03

### Fixed

- **A proxied site's login form submits again.** The HTML rewriter now proxies
  `data-login-url`, the path a page compares against `form.action` to recognise its own
  login form. Left raw, that comparison never matched the proxied path, so the app treated
  its own login form as a protected form and replaced the submit with the "log in to
  continue" prompt. `data-complete-url` stays upstream-relative on purpose: it is forwarded
  as `next`, not resolved against the document.
- **Native-carrier annotations wait for the Insert button.** Picking an element in the
  same-origin iframe carrier wrote its annotation into the chat immediately, one insertion
  per pick, and Insert only attached the composite image. Picks now accumulate in the
  pending list, and the toolbar button writes one block holding every queued annotation,
  with the single composite image.

## [0.5.1] - 2026-12-03

### Fixed

- **One browser tab per conversation works again.** The panel sends its conversation id
  (`x-sidepanel-session`, `?s=` for the stream) and the host scopes every tab route with
  `svc.run(sessionOf(req), ...)`. Both halves had been dropped by the settings refactor in
  152a89b, so every conversation shared the `default` tab; `test/session-smoke.mjs` was left
  importing a `sessionOf` that no longer existed and now runs as part of `npm test`.
- **No cross-host cookies through `document.cookie`.** Only `Set-Cookie` headers from the host
  the page actually landed on are mirrored to the browser; a cookie from an SSO hop on another
  subdomain no longer becomes readable (or replayable) on the final page.
- **Oversized bodies fail loudly.** An HTML/JS/CSS response over the rewrite cap used to be cut
  mid-token and served with a matching `content-length`; it now returns 502 with a message
  pointing at the remote view.
- **A broken auth check denies.** `denied()` fails closed (403) when `requestRejection` throws;
  a host without the connection service still allows requests, as before.
- **The state directory follows the environment.** `DSH_SIDEPANEL_STATE_DIR` wins, then
  `XDG_STATE_HOME`, then the XDG default. `os.homedir()` ignores `HOME` on Windows, which is why
  the settings smoke test could not isolate itself there.
- **The Windows smoke tests run on Windows.** The browse fixture names its executable
  `chrome.exe` there, the settings test relocates the state dir, and the apex to www redirect
  case is skipped on a platform that cannot resolve `www.localhost.`.
- **Leaving annotate mode unfreezes the page**, and the app carrier loads a newly opened link
  instead of keeping the previous page.

- **A screencast that arms while the panel closes is undone.** `stopStream()` now stops the
  CDP session that is actually casting (a tab switch used to stop the wrong one and leave the
  old target encoding), and an in-flight start is cancelled when the last watcher leaves. A
  destroyed app `<webview>` now shows its error and falls back to the CDP carrier instead of a
  blank pane.

### Changed

- **One CDP round trip per status poll instead of two, or four with human mode off.** `_ensure`
  reads URL, title and viewport from the page in a single `Runtime.evaluate` (the
  `Target.getTargets` fallback stays for a page that cannot answer), `/status` reuses that
  viewport, and the human-profile undo is idempotent: once nothing is installed it sends
  nothing. Measured with `perf-status4.mjs`: 2 to 1 calls per poll with human mode on, 4 to 1
  with it off. The panel also stops polling tabs and per-hover frames while hidden or streaming,
  and keeps the previous status object when the payload did not change, so an idle panel no
  longer re-renders every poll.

- **The cookie jar is indexed by domain.** A proxied request visits its own host and parent
  domains instead of scanning every stored cookie: with 3000 cookies and 50 matches per request,
  a lookup went from 172 us to 30 us.

## [0.5.0] — 2026-11-27

### Added

- **A real cookie jar for the native carrier.** `lib/cookies.js` replaces the per-origin `Map` with the parts of RFC 6265 a login needs: domain, path, `Max-Age`/`Expires`, `Secure`, `HttpOnly`, `SameSite`, the `__Host-`/`__Secure-` prefix rules and a compact public-suffix check. A domain cookie set on `example.test` now reaches `app.example.test` and `auth.example.test`, so an SSO hop between subdomains works; session cookies are stored too, so a login survives a restart. The jar is written atomically to `~/.local/state/dsh-sidepanel-web/cookies.json` (`0600` in a `0700` directory, one write per 50 ms plus a `flush()` on shutdown), reloaded at start and tolerant of a corrupt file. New `cookieStore` and `persistentCookies` options; `persistentCookies: false` keeps everything in memory and deletes any previous file. New metadata-only `GET /api/sidepanel-web/cookies` and `POST {"action":"clear"}`. The proxy keeps a separate jar per hop and never sends a DSH cookie to the target site.
- **Human mode for the CDP carrier.** `lib/human.js` (new, zero dependencies) makes the launched Chromium look like a human Chrome: no `--enable-automation`, `--disable-blink-features=AutomationControlled`, a UA derived from the real Chrome version with matching client hints and `navigator.platform`, a pinned locale and time zone (the host's by default) and `navigator.webdriver === false` patched per session. New `humanMode`, `locale`, `ua` and `timezone` options; a custom UA that is not a Chrome UA is ignored and reported as `uaRejected` in `/status`. When the plugin attaches to an external browser it keeps that browser's own platform and UA. **Open a visible window** restarts the browser with `headless: false` (keeping `profileDir`) so a captcha or a 2FA prompt can be solved, and the panel only reports success when the browser is really visible.
- **The app carrier (DSH Desktop `<webview>`).** In a DSH Desktop window that exposes `globalThis.dshDesktop.browser`, a public page now opens in the app's own `<webview>` instead of the CDP screencast: the host lends the view per lease (`acquire`/`release`), the panel attaches it and waits for `dom-ready` before `loadURL`, and any failure falls back to the CDP carrier. The carrier is called `app` in the code because "native" already means the iframe/proxy carrier here. Its session is the partition the host returns; Electron treats a partition without the `persist:` prefix as in-memory, so a webview login survives a restart only with a persistent partition (use the CDP carrier otherwise). New `lib/native.js` and `test/native-smoke.mjs`.
- **Address-bar history.** Both carriers remember the pages this tab opened and
  offer them as native suggestions while you type: newest first, deduped, capped
  at 30. The remote carrier feeds the list from the URL the `/status` poll
  reports, so redirects and in-page links land there too; the native carrier
  reuses its own back/forward stack, so the two cannot disagree. A tab opened at
  a URL seeds the list with it before the first poll.

### Changed

- **The native carrier no longer loses logins.** Cookies are matched per hop, every `Set-Cookie` is stored instead of only the first, and the jar keeps domain, path and expiry across a restart; the previous per-origin bag could not express any of that.
- **Packaging.** `package.json` moves to 0.5.0: `npm run check` also syntax-checks `lib/cookies.js`, `lib/human.js` and `lib/native.js`, and `npm test` runs `test/cookies-smoke.mjs`, `test/human-smoke.mjs` and `test/native-smoke.mjs`, also exposed as `test:cookies`, `test:human` and `test:native`.

## [0.4.6] — 2026-11-25

### Added

- **A configuration page for the plugin.** It registers into the Plugins page
  (`plugins.row.config` and `plugins.bundle.config`), detects the
  Chromium-based browsers on this machine, and — when none is found or the
  wrong one is — opens a read-only file browser (new
  `GET /api/sidepanel-web/browse`, session-gated, metadata only, executables
  filter, hidden entries skipped, list capped) to pick the executable. The
  page saves through the same override store the panel dialog uses, so both
  surfaces agree.
- **Browser settings inside the panel.** A gear button (and the connection
  error state) opens a dialog for the Chrome executable path, a CDP `ws://`
  endpoint, auto-launch and headless mode. It lists the Chromium-based
  browsers found on the machine and fills the field on click. The choice is
  written to `~/.local/state/dsh-sidepanel-web/settings.json` and layered over
  the plugin config, so a wrong path is fixable from the panel itself — the
  only practical route in packaged DSH desktop builds. Saving reconnects with
  the new settings immediately.

### Changed

- **Chrome detection covers more installs.** Beyond the macOS app bundles and
  `/usr/bin/google-chrome`, the launcher now checks Snap, Flatpak, `/opt`,
  Edge, Brave, Vivaldi and the canary/beta channels, the `PATH` entries for
  those binaries, and the `DSH_SIDEPANEL_CHROME`, `DSH_CHROME_PATH`,
  `CHROME_PATH`, `CHROME_BIN`, `GOOGLE_CHROME_SHIM` and
  `PUPPETEER_EXECUTABLE_PATH` variables. A configured path that does not exist
  is reported as such instead of silently falling back to another browser, and
  the "not found" error now lists where it looked.

## [0.4.5] — 2026-11-16

### Changed

- **The annotation block is compact.** The note is the headline, followed by
  the element, selector, page and a `file#n` pointer; HTML, computed styles,
  geometry and framework source moved into the annotation JSON. The chat stays
  readable and the agent opens the structured detail only when it needs it.
- **One image, captured from the proxied page.** The native carrier's Insert
  screenshot now loads the same proxy path as the iframe, so a dev server that
  redirects to another path or to an internal port is captured exactly as it
  renders in the panel. The renderer gets a short-lived, path-scoped cookie
  (HttpOnly, deleted after the capture) because it has no DSH browser session;
  if the proxy refuses, the direct render stays as a fallback.
- Annotation numbers in the JSON continue across sessions, so `file#n` never
  points at two annotations on the same day.

### Added

- **Redirect-aware proxy.** A page that answers `/` with `/app/`, or with a
  port hop (a container forward, a dev server on another port), is redirected
  once to the canonical proxy URL of the final page. Relative assets and the
  overlay's `__AB_TARGET__` then agree with the URL the browser actually shows.
  The target fence is re-checked on every redirect hop, and the overlay reports
  the final URL so annotations cite the page the user is looking at.

### Tests

- `test/proxy-smoke.mjs` covers path redirects, port hops, nonce preservation
  on the canonical redirect, and a redirect that tries to reach a refused host.
- `test/preview/behavior.mjs` asserts the compact block (note first, no
  HTML/styles/screenshot paths) and that the native composite carries the proxy
  path; the harness records the composite request.
- `test/composite-smoke.mjs` captures through a cookie-gated proxy fixture that
  redirects once, and checks the direct-render fallback when the proxy refuses.

## [0.4.4] — 2026-11-12

### Documentation

- Rewrote the npm and market one-line descriptions around what the plugin does
  for the agent — a Browser tab in the right sidebar that turns an element pick
  into its selector, HTML, styles, size and a pinned screenshot. The previous
  text led with carrier jargon (`CDP`, "same-origin proxy") and made the plugin
  read like a browser-automation tool; the new one says what the agent receives
  and what it can do with it. Added search keywords (`element-picker`,
  `ui-feedback`, `screenshot`, `frontend`, `web-inspector`) for market discovery.
- Added an "At a glance" block to the three READMEs: what the plugin is, what
  the agent gets, why that helps, and what it deliberately does not do (no agent
  tools, no automation).

## [0.4.2] — 2026-11-11

### Documentation

- Published the npm weekly-downloads and GitHub-stars badges in all three
  READMEs, each linked to the npm package and the repository's stargazers. The
  download badge uses npm's weekly window (`npm/dw`), the same period npm shows
  on the package page, instead of the previous monthly one.
- Republished the package so npm renders the new README; the page had been
  showing the 0.4.1 tarball, which predates the badges.

## [0.4.1] — 2026-11-09

### Documentation

- Rewrote the README around the main flow: a browser in the right sidebar, DOM
  annotations that reach the chat, what the payload contains, why a DOM
  annotation beats a screenshot, and how the two carriers work. Added the
  step-by-step "How it feels", the payload example and the image-sizing
  rationale; mirrored in the Catalan and Chinese READMEs.
- Updated the npm package description to match the README.

## [0.4.0] — 2026-11-09

### Added

- **Force native view** for a public origin, from the panel's `⋯` menu. The
  choice is remembered per origin; the proxy accepts that host only when the
  page carries the explicit `f.` token, and the panel warns that the forced
  page shares DSH's origin. The default policy is unchanged (local/dev → proxy,
  public → CDP).
- **One annotated image per Insert.** The host renders a viewport screenshot,
  re-applies every pick's pin (by selector for the native carrier, from the live
  page for CDP) and attaches that single image. DSH renders a lone image at
  240px and several images in one message as 64px squares, so this replaces the
  per-annotation crops that made annotations look tiny.

### Changed

- Annotation crops are no longer attached one by one: their paths stay in the
  text, and the first crop is the fallback image when the composite render
  fails. The composite is a fresh render for native pages, so state that lived
  only in the panel (an open modal, a half-filled form) may not appear.
- The Quick start documents the npm install route
  (`dsh plugin --profile web add dsh-sidepanel-web`) and the README links are
  npm-safe (absolute images and repository links).

### Tests

- `test/proxy-smoke.mjs` covers the forced token, the target fence and the
  token's persistence in rewritten links; `test/composite-smoke.mjs` renders a
  real Chromium page with two pins and checks the composite PNG and its grown
  viewport; `test/preview/behavior.mjs` covers the forced native carrier, the
  native Insert path and the single composite attachment.

## [0.3.1] — 2026-11-06

### Fixed

- Esc did not leave annotate mode in the CDP carrier: the handler was on the
  panel root, which never has focus while the pointer is over the screencast.
  It now listens on `window` in capture, and the native overlay forwards Esc
  from inside the proxied iframe (including after in-page navigation).
- Annotation crops were saved as a path but not shown in the chat; the composer
  now receives them as image drafts (`createDrafts` + `addAttachments`) while
  the text keeps the path for the agent.

### Documentation

- Rebuilt the README around a banner, status badges, a table of contents,
  quick start, screenshots, a carrier table, FAQ and a dedicated privacy
  section; added a full Catalan translation in `README.ca.md`.
- Added `CODE_OF_CONDUCT.md` and linked it from the README and CONTRIBUTING.
- The repository banner is generated from `test/preview/banner.html` by
  `npm run mockups`.

## [0.3.0] — 2026-11-06

### Added

- Address-bar normalisation: `example.com` opens `https://example.com/`;
  local/dev hosts (`localhost`, `*.local`, private, loopback and link-local
  addresses) use `http://`; non-web schemes are refused. The same rule is
  enforced on the host `/navigate` route and covered by `test/url-smoke.mjs`,
  which also checks the mirrored copy in the client bundle.
- Public pages are documented as a first-class carrier: any site renders in the
  host Chromium over CDP, including sites that send `X-Frame-Options`/CSP.
- Four storefront screenshots in `assets/screenshots/` and `screenshots.json`.
  They are mockups with invented data (Northwind Supply on `example.com`), not
  captures of a real session, and are reproducible via `npm run mockups`.
- Documentation and repository infrastructure: screenshot gallery, updated
  architecture diagram, `CONTRIBUTING.md`, `SECURITY.md`, issue/PR templates,
  GitHub Actions CI and Dependabot.
- Market entry draft for awesome-dsh-plugin (`market/entry.yml`).

### Changed

- README architecture, usage, configuration table and known limitations now
  describe both carriers and the automatic scheme.
- `package.json` version, exports (`./url`), package file list and scripts
  (`test`, `test:url`, `mockups`).
- Preview harness renders through the client's real EN dictionary instead of
  raw source strings, and the mock page is a fictional English storefront.
- Screenshots generated with a 1600×1000 CSS viewport at 2× (3200×2000 PNG).

### Fixed

- Native carrier address bar rejected scheme-less input while the proxy panel
  handled it; both now canonicalise through one rule.
- The preview server no longer leaks a device preset between screenshots.

## [0.2.5] — 2026-11-05

### Added

- Device emulation presets (`responsive`, `desktop`, `laptop`, `tablet`,
  `mobile`, `android`) with touch and DPR, plus `config.device`.
- `/device` route, `cdpUrl` discovery and a persistent browser profile.
- Carrier preference per origin and a native ↔ remote switch.

### Fixed

- Proxy rewriting for import maps, `data-src`, `<meta content>` URLs, script
  `src`, root-relative `fetch`, inline JS, and full proxy paths on link clicks.
- DSH session cookies are not forwarded to proxied targets.
- Correct pointer mapping with DPR and downscaled screencasts.

## [0.1.0] — 2026-11-05

### Added

- Initial right-sidebar Browser tab (`kind: "browser"`), annotation overlay,
  element picks, crops and composer insertion.
- Host-side Chromium over CDP, launcher discovery, and the first same-origin
  proxy for local/dev pages.
- English and Spanish UI.

[0.5.1]: https://github.com/AleixRocal/dsh-sidepanel-web/compare/v0.5.0...v0.5.1
[0.5.0]: https://github.com/AleixRocal/dsh-sidepanel-web/compare/v0.4.6...v0.5.0
[0.4.6]: https://github.com/AleixRocal/dsh-sidepanel-web/compare/v0.4.5...v0.4.6
[0.4.1]: https://github.com/AleixRocal/dsh-sidepanel-web/compare/v0.4.0...v0.4.1
[0.4.0]: https://github.com/AleixRocal/dsh-sidepanel-web/compare/v0.3.1...v0.4.0
[0.3.1]: https://github.com/AleixRocal/dsh-sidepanel-web/compare/v0.3.0...v0.3.1
[0.3.0]: https://github.com/AleixRocal/dsh-sidepanel-web/compare/v0.2.5...v0.3.0
[0.2.5]: https://github.com/AleixRocal/dsh-sidepanel-web/compare/v0.1.0...v0.2.5
[0.1.0]: https://github.com/AleixRocal/dsh-sidepanel-web/releases/tag/v0.1.0
