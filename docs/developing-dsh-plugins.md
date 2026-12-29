# Developing DSH plugins: what this repository learned on 0.3.0-rc.4

The user-facing behaviour of dsh-sidepanel-web is documented in the
[README](../README.md). This guide is for contributors and coding agents who
are changing the plugin, porting it to another DSH release, or writing a
similar zero-dependency DSH Web bundle. It records only contracts exercised by
this repository against **DSH 0.3.0-rc.4**; the web runtime surfaces were
re-checked on **DSH 0.4.0-rc.1** with the scope recorded in
[`compatibility.json`](../compatibility.json). When the installed DSH ships its own
plugin-development references, those win for that version.

## Shape of a zero-build bundle

This plugin is one package with two halves that ship as plain ESM:

| File | Half | Role |
| --- | --- | --- |
| `lib/index.js` | host | `inject = ["webServer"]`; `apply(ctx, config)` registers 28 exact routes and the proxy prefix, owns the render cookie, routes HTTP work into the service |
| `lib/service.js` | host | CDP service: status, navigation, screenshots, element lookup, crops, composite render, annotation storage |
| `lib/proxy.js`, `lib/page.js` | host | Local/dev rewriting reverse proxy and the injected overlay |
| `lib/cookies.js`, `lib/human.js`, `lib/native.js`, `lib/build.js` | host | Cookie jar, human-mode profile, desktop webview carrier, build fingerprint |
| `lib/client.js` | browser | Single module for the right-sidebar tab, carriers, annotation card, composer writer and plugin config page |

`package.json` carries the bundle metadata:

- `exports`: `.` → `lib/index.js` (host), `./client` → `lib/client.js`
  (browser module), `./url` → `lib/url.js`, `./package.json`.
- `dsh.manifestVersion`: `1`.
- `dsh.bundle.patch`: `./cordis.patch.yml`; the patch inserts one row with
  `id: dsh-sidepanel-web` and `name: "dsh-sidepanel-web"`.
- `dsh.client`: `platform: "web"`, `immediately: true`, and `inject` naming
  `@deepseek-ai/dsh-client-ui-conversation` and
  `@deepseek-ai/dsh-client-ui-sidebar-right`.
- `engines.dsh`: the declared DSH window. `engines.node`: the Node floor.
- `files`: what `npm pack` ships. A linked local directory (`link:`) ignores
  `files`, so check the packed list before a release.

There are no runtime dependencies, no dev dependencies and no build step. A
change to `lib/` is the change that runs; keep it that way unless a proposal
argues otherwise in [CONTRIBUTING](../CONTRIBUTING.md).

## Host half

### Registration and disposal

`lib/index.js` exports `inject = ["webServer"]` and `apply(ctx, config)`.
Everything registered during `apply` goes through `ctx.effect(() => disposer)`
so DSH can tear the plugin down:

```js
const route = (path, handler) =>
  ctx.effect(() => ctx.webServer.register({
    kind: "exact",
    path,
    auth: "required",
    handler: (req, res) => (denied(ctx, req, res) ? undefined : svc.run(sessionOf(req), () => handler(req, res))),
  }));
```

`ctx.webServer.register` also returns a disposer; `ctx.effect` removes the
route or the prefix when its scope ends. `ctx.webServer.getOrigin()` is the
authoritative loopback origin for the renderer; `internalOrigin()` keeps a
fallback over `host`, `port` and `protocol` for servers that do not expose
`getOrigin()`.

### Route admission changed in 0.3.0-rc.4

Under rc.4 the host admits a request **before** the handler runs:

- `auth` omitted means `required`.
- `auth` may be a fixed policy or a synchronous selector over the request
  headers; the admitted values are `"anonymous"`, `"required"` and `"deny"`.
- A `required` policy without a live DSH session is answered with 401 before
  the handler executes.
- `connection.requestRejection(req)` is gone. Code that only checks it inside
  the handler sees nothing rejected by the host.

This plugin's policy:

- All **28 named routes** register `kind: "exact"` with `auth: "required"`.
- The proxy prefix `/api/sidepanel-web/p/` registers `kind: "prefix"` with a
  selector function (`proxyAuth`). It returns `"anonymous"` only when the
  request carries the current per-process `sidepanel_render` cookie, compared
  with `timingSafeEqual`, and `"required"` otherwise.
- The cookie is minted at `POST /api/sidepanel-web/composite` with
  `HttpOnly`, path `/api/sidepanel-web/p/`, 24 random bytes hex-encoded, and is
  deleted after the capture. The plugin's own Chromium has no DSH session;
  that cookie is the only reason it can render a proxied page. It must never
  unlock a named route.
- `denied(ctx, req, res)` keeps calling `connection.requestRejection(req)`
  when an older host still exposes it. On rc.4 it is a no-op because `ctx.get`
  has no such method. Keep both paths when editing admission.

`test/rc4-host-smoke.mjs` reproduces rc.4's admission order over a real
`http.Server` and mounts the real plugin on it; it is part of `npm test`.
`docs/browser-integration.md` is historical research from 0.2.1-rc.2 and
describes neither this policy nor later client props.

### Request session key and state

The client names its conversation with the `x-sidepanel-session` header or a
`?s=` query parameter (EventSource cannot set headers). `sessionOf(req)` reads
both and sanitises the value in `service.js`'s `sessionKey`; every route runs
inside `svc.run(sessionKey, ...)`. State paths and environment variables are in
[Architecture and operations](usage.md).

## Client half

### Module form

`lib/client.js` is not imported by the host. The browser loads it through
`window.__ModuleLoader__.load({ id: "dsh-sidepanel-web", factory(require) { … } })`.
React comes from `require("react")`; the factory returns:

```js
return { inject: ["slots", "locale", "sidebarRightTabs"], apply, /* test hooks */ };
```

Rules that keep it loadable:

- The file must stay self-contained: relative `import` statements do not
  resolve in the browser module table. `lib/native.js` and the URL rules of
  `lib/url.js` are embedded as mirrored blocks; change both copies and let
  `test/url-smoke.mjs` and `test/native-smoke.mjs` prove they agree.
- Register resources inside `apply(ctx)` with `ctx.effect`; mutations during
  render or module evaluation are a bug.
- Translate visible UI text through `ctx.locale`. This plugin registers a
  `sidebarAnnotator` dictionary with `en`, `es` and `ca` and binds it in
  `apply`.

### Slots and the right-sidebar tab

Slot registration uses the inject/register pair:

```js
ctx.slots.inject("sidebar.right.pane.tab", () =>
  ctx.slots.register({ name: "sidebar.right.pane.tab", key: "dsh-sidepanel-web" }, BrowserTab));
```

The tab type itself is registered synchronously before the slot:

```js
ctx.sidebarRightTabs.register({
  id: "dsh-sidepanel-web",
  kind: "browser",          // chat links land here
  multiple: false,          // one host CDP page, one tab
  keepMounted: true,        // hidden tabs stay mounted
  priority: "extension",
  title: () => t("Navegador"),
  guide: [{ id: "open", order: 30, icon: BrowserGlyph, title: () => …, description: () => … }],
});
```

`keepMounted: true` is why visibility matters. On **DSH 0.3.0-rc.4** the tab
body receives `sessionId` and `useTabInfo`; the flat `visible`,
`workspacePath`, `workspace` and `tab` props are no longer passed.

- `useTabInfo()` returns `{ tab, sessionId }`-shaped data. Read visibility from
  `tab.visible`. The plugin still honours a flat `props.visible` from older
  hosts as a fallback: `flatVisible && navTab.visible !== false`.
- Pass `visible` down to `PanelTab`, `IframePanel`, `AppNativePanel` and
  `BuildBanner`. Hidden panels must not poll `/status` or screenshots, and an
  armed annotation disarms when the tab hides. `activeSid` only changes while
  visible so host requests keep the right conversation key.
- A host navigation arrives as `tab.navigation.params.url` with a bumped
  `revision`. Use both in the same render (the `liveSeed` logic in
  `BrowserTab`); waiting for an effect passes one stale `initialUrl` to the
  carrier and an older navigation can overwrite the new one.
- `workspacePath` is absent. The desktop `app` carrier keys its webview lease
  on the workspace cwd; read the session `cwd` from the framework
  `useSessions` hook (`props.useSessions`), falling back to the session id
  prefix when no cwd is known.
- `data-sidebar-right-session` on the host container is still read by a probe
  before the first request so a first screenshot is not attributed to
  `default`.

The desktop webview carrier is optional. `globalThis.dshDesktop.browser`
(`acquire` / `release` / `onOpenRequested`) is used only when present; without
it, or if the webview never reaches `dom-ready`, the panel falls back to the
CDP carrier. Chrome for the CDP carrier is discovered from `chromePath`,
`DSH_SIDEPANEL_CHROME`, `DSH_CHROME_PATH`, `CHROME_PATH`,
`PUPPETEER_EXECUTABLE_PATH`, common install paths and the Playwright cache, or
started with the persistent `profileDir`; `cdpUrl` / `wsUrl` /
`DSH_SIDEPANEL_WS_URL` attach to an existing browser instead.

### Composer and drafts

The dock seat `conversation.input.dock` is the only place that receives
`inputActions`; the client registers `DraftWriter` there
(`id: "sidepanel-web-writer-v1"`). Text insertion prefers
`actions.captureInsertion()` + `actions.insertText(text, span)` and falls back
to merging into `setDraft` without clobbering the user's draft.

For the annotated image on rc.4:

```js
const drafts = conversation.createDrafts(sessionId, files, true); // uploadImages = true
actions.addAttachments(drafts.map((draft) => draft.id).filter(Boolean));
```

The third argument is required: without `uploadImages: true` the draft stays
an un-uploaded image and never reaches the composer. The service is obtained
from the optional `conversation` injection, scoped through `sessions.scope`
when available. `pasteChip` is also optional; without it, long text takes the
ordinary insertion path.

### Configuration page

DSH no longer ships `installSettingsSection` / `settingsNamespace`; code that
only runs inside their guard is dead. The plugin's own page registers in
`plugins.row.config` (key `dsh-sidepanel-web#dsh-sidepanel-web`) and
`plugins.bundle.config` (key `dsh-sidepanel-web`), each guarded so a host that
does not declare the slot loses only the config page. It saves the keys listed
in `lib/settings.js` to the overrides file, layered over the plugin's declared
config. `lib/index.js` writes and reads its own override keys; adding a key
means touching `OVERRIDE_KEYS`, the page, the merge and the docs together.

## `engines.dsh` and version evidence

- DSH checks `engines.dsh` at installation/activation. When present it alone
  decides; DSH peer dependencies are then ignored. A missing declaration
  falls back to `peerDependencies`; an empty, invalid or `workspace:` range
  rejects every version.
- Prereleases take part in matching: `>=0.2.1-rc.2 <0.4.0-0` admits
  `0.3.0-rc.4`. A refusal is reported with the `incompatible-version` code,
  `runtimeVersion` and the unmet `requirements`. Fix the range or the code;
  do not request a version exemption for a range that is merely stale.
- `scripts/compatibility.mjs` implements that comparison offline for this
  repository. `compatibility.json` records only hosts with evidence;
  `scripts/doctor.mjs` checks both. The release procedure is in
  [Maintenance workflow](maintenance-workflow.md).
- Installed plugins can be refused for two different reasons under the same
  "inactive" appearance: a bundle skipped by its requirements and a row
  disabled after a refusal. Read the launcher output
  (`skipping profile bundle` / `disabling profile plugin`) and the resolved
  package version before changing code.

## Reading the installed host read-only

A packaged DSH Desktop keeps its runtime in `resources/app.asar`. On Windows
the default location is
`%LOCALAPPDATA%\Programs\DeepSeek Harness\resources\app.asar`; on other
platforms use the equivalent `resources/app.asar` inside the installation.
The archive header is JSON and can be read without extracting anything:

```powershell
node scripts/doctor.mjs --asar "$env:LOCALAPPDATA\Programs\DeepSeek Harness\resources\app.asar"
```

The doctor prints the DSH version read from the root `package.json` and
evaluates it through `engines.dsh` and `compatibility.json`. For deeper
version-specific API questions, the rc.4 runtime also contains its own
`dsh-doc` references inside the archive under the agent preset's `dsh-doc`
skill directory; read them read-only and cite the version you inspected.
Do not unpack or edit the installation, and do not infer the running version
from a profile's `node_modules`, a lockfile or an unrelated checkout.

## Pitfalls checklist

- A route added without `auth: "required"` is a security bug, not a shortcut.
- Never mint or log `sidepanel_render`, never widen its path, and never compare
  it with `===` before admission.
- A hidden tab that keeps polling `/status`, taking screenshots or updating the
  active session id is a regression; `test/banner-smoke.mjs` and the preview
  harness cover visibility-driven behaviour.
- A new navigation path that waits an effect before reaching the carrier
  reintroduces stale `initialUrl`.
- `lib/client.js` and its mirrored blocks must be edited together.
- Every `ctx.effect` must return its disposer; tests that mount the plugin on a
  fake host rely on disposal to clean up servers and timers.
- Do not add a runtime dependency, a build step, a vendored file or a second
  React copy to the browser bundle.
- Do not copy feature code or state from another plugin without checking it
  against this plugin's zero-dependency contract and the rc.4 host rules.
- A green offline suite does not prove the GUI. Follow the checklist in
  [Verification guide](verification-guide.md) and report what was not run.
