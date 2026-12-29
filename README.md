<p align="center">
  <img src="https://raw.githubusercontent.com/AleixRocal/dsh-sidepanel-web/main/assets/banner.png" alt="dsh-sidepanel-web — a browser in the DSH right sidebar with DOM annotations that reach the chat" width="100%">
</p>

<p align="center">
  <strong>A browser in the DSH right sidebar — annotate any page in its DOM and send the annotation to the chat.</strong>
</p>

<p align="center">
  <a href="https://github.com/AleixRocal/dsh-sidepanel-web/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/AleixRocal/dsh-sidepanel-web/actions/workflows/ci.yml/badge.svg"></a>
  <a href="https://github.com/AleixRocal/dsh-sidepanel-web/releases"><img alt="Latest release" src="https://img.shields.io/github/v/release/AleixRocal/dsh-sidepanel-web?sort=semver&label=release&display_name=tag"></a>
  <a href="https://www.npmjs.com/package/dsh-sidepanel-web"><img alt="npm package" src="https://img.shields.io/npm/v/dsh-sidepanel-web"></a>
  <a href="https://www.npmjs.com/package/dsh-sidepanel-web"><img alt="npm downloads per week" src="https://img.shields.io/npm/dw/dsh-sidepanel-web"></a>
  <a href="https://github.com/AleixRocal/dsh-sidepanel-web/stargazers"><img alt="GitHub stars" src="https://img.shields.io/github/stars/AleixRocal/dsh-sidepanel-web"></a>
  <a href="https://github.com/AleixRocal/dsh-sidepanel-web/pkgs/npm/dsh-sidepanel-web"><img alt="GitHub Packages" src="https://img.shields.io/badge/GitHub%20Packages-mirror-24292f?logo=github"></a>
  <a href="https://github.com/AleixRocal/dsh-sidepanel-web/blob/main/LICENSE"><img alt="MIT license" src="https://img.shields.io/github/license/AleixRocal/dsh-sidepanel-web"></a>
  <img alt="DSH 0.2.1-rc.2 to 0.3" src="https://img.shields.io/badge/DSH-0.2.1--rc.2%20%E2%86%92%200.3-4f46e5">
  <img alt="Node 22+" src="https://img.shields.io/badge/node-%E2%89%A522-339933?logo=nodedotjs&logoColor=white">
  <a href="https://github.com/awesome-dsh-plugin/awesome-dsh-plugin"><img alt="Market: listed" src="https://img.shields.io/badge/market-listed-2ea44f"></a>
</p>

<p align="center">
  English · <a href="https://github.com/AleixRocal/dsh-sidepanel-web/blob/main/README.ca.md">Català</a> · <a href="https://github.com/AleixRocal/dsh-sidepanel-web/blob/main/README.zh.md">中文</a>
</p>

`dsh-sidepanel-web` adds a **Browser** tab to the right sidebar of DeepSeek Harness Web. It is a real browser next to your conversation, and it can turn any element on the page into a precise message for the agent.

Pick the button, field or card you are talking about, write what should change, and insert it. The message carries your note, the element's identity and selector, the page it lives on, and one screenshot with the annotation pinned. The full DOM payload — HTML, computed styles, size and position, framework source — is written to an annotation JSON the agent opens only when it needs to reason about the layout. The agent no longer has to guess which element you mean, and you no longer have to describe it with coordinates or a pile of screenshots.

**At a glance**

- **What it is:** a DSH Web plugin that adds a **Browser** tab to the right sidebar.
- **What the agent gets:** your note as the headline, the element's identity and selector, the page URL, a `file#n` pointer to the annotation JSON (HTML excerpt, computed styles, size and position, framework source), and one screenshot with the pick pinned.
- **Why it helps:** the agent can find the component in the code and make the change, instead of guessing from pixels or from “the blue button at the bottom”.
- **What it does not do:** it adds no agent tools and runs no automation. You still drive the browser and send the message.

**Source:** [github.com/AleixRocal/dsh-sidepanel-web](https://github.com/AleixRocal/dsh-sidepanel-web) · **Package:** [npmjs.com/package/dsh-sidepanel-web](https://www.npmjs.com/package/dsh-sidepanel-web)

> [!TIP]
> **Two carriers, one flow.** Pages you build — `localhost`, `*.local`, private IPs, self-signed dev servers — go through a same-origin proxy and stay fully interactive. Public pages are rendered by a real Chromium on the host over CDP, so `X-Frame-Options` and CSP cannot block them. The panel chooses automatically; the switch is one click away.

![DSH Web with the Browser panel open next to a conversation](https://raw.githubusercontent.com/AleixRocal/dsh-sidepanel-web/main/assets/screenshots/01-browser-panel.png)

<p align="center"><em>Mockup screenshots: the storefront, conversation and URLs are invented. No real account or customer data is shown.</em></p>

## Table of contents

- [How it feels](#how-it-feels)
- [What reaches the chat](#what-reaches-the-chat)
- [Why annotate in the DOM](#why-annotate-in-the-dom)
- [The two carriers](#the-two-carriers)
- [Features](#features)
- [Quick start](#quick-start)
- [Usage](#usage)
- [Configuration](#configuration)
- [How it works](#how-it-works)
- [Sessions and human mode](#sessions-and-human-mode)
- [FAQ](#faq)
- [Screenshots](#screenshots)
- [Screenshots and privacy](#screenshots-and-privacy)
- [Security](#security)
- [Known limitations](#known-limitations)
- [Development](#development)
- [Documentation & development](#documentation--development)
- [Changelog](https://github.com/AleixRocal/dsh-sidepanel-web/blob/main/CHANGELOG.md)
- [Market](#market)
- [Contributing](#contributing)
- [Credits](#credits)
- [License](#license)

## How it feels

1. **Open the page.** Expand the right sidebar and choose **Browser**. Type `localhost:5173`, `shop.local` or `example.com` — the scheme is added for you (`http://` for local hosts, `https://` for public ones).
2. **Point at the element.** Click **Annotate**, hover the page, and click the button, field or card you mean. A note card shows what you picked. Write what should change: *make this primary action sticky on mobile*, *this field should be required*, *match this card to the design*.
3. **Send it to the chat.** Choose **Add to list** to keep annotating, then **Insert**. The composer receives the annotation text and one annotated screenshot. Send it to the agent.

No coordinates and no “the blue button at the bottom”. The annotation names the element, shows where it lives, and carries the note that says what you want.

## What reaches the chat

Each annotation is one block of text, followed by one image with every pick pinned:

```text
[Annotation 1] "Make this primary action sticky on mobile"
· Element: button#save (Save changes)
· Selector: #save
· Page: Settings — localhost:5173/settings
· Details JSON: ~/.dsh/data/dsh-sidepanel-web/annotations/2026-11-16-localhost_5173.json#1
```

- **The note is the message; the rest is a pointer.** Your note headlines the block, then the element's identity, its selector, the page and a `file#n` pointer to the structured detail. The JSON holds the HTML excerpt, the computed styles that usually matter (display, position, colors, font, padding, radius), the size and position, the parent chain and the framework source. The agent reads it only when it needs to reason about layout, so the chat stays readable and no context is wasted on a dump you did not ask for.
- **The image is the context, and it comes from the page you are looking at.** Insert captures one viewport screenshot with every pick numbered and outlined. Local pages are captured through the proxy, so a dev server that redirects to another path or port is shown exactly as the iframe renders it; CDP pages are captured from the live page. DSH shows a lone image at 240px on its long edge (and several images in one message as 64px squares), so one image per Insert is deliberate: you see the page, the pins and what surrounds them, and you can open the original full size.
- **Several picks, one message.** Add as many elements as you need to the list; Insert sends all the annotation blocks plus a single image with all the pins.

## Why annotate in the DOM

A screenshot shows what the page looks like. A DOM annotation says what the element *is*.

| Only a screenshot | A DOM annotation |
| --- | --- |
| The agent sees pixels and guesses which element you mean. | The agent gets the tag, id, classes, selector and an HTML excerpt. |
| You describe the location in words. | The agent gets computed styles, size and position. |
| The visual context is clear. | The visual context is still there, with numbered pins. |

Both matter. The image tells the agent where the element sits and what surrounds it; the DOM payload tells it what the element is, so it can find the code, make the change, and reason about the layout without a round of “which button?”. The note adds intent — what you want changed, not just what exists.

## The two carriers

The panel can render a page in two ways. You normally do not need to think about it: the choice follows the URL and is remembered per origin.

| URL | Carrier | What it gives you |
| --- | --- | --- |
| `localhost`, `*.localhost`, `*.local`, private/loopback/link-local IPs | **Native** — same-origin proxy | The real page and its DOM, fully interactive, with the annotation overlay; self-signed certificates are accepted; cookies live in the host's own RFC 6265 jar (domain, path and expiry). |
| Any other `http(s)` page | **Remote** — CDP | A real Chromium on the host renders the page; frames and input are streamed into the panel. Works with `X-Frame-Options`, CSP and logins from the browser profile. |

**Native carrier.** DSH fetches the page, rewrites its URLs and injects a small shim plus the annotation overlay, so the page is same-origin with DSH and can be inspected and clicked like a normal tab. HTML, CSS, JS, images and API calls stay on the proxy; `fetch`, `XMLHttpRequest`, `history.pushState`/`replaceState` and `window.open` are kept on it; `<script type="importmap">` URLs are rewritten; `data-action="family"`-style action names are left alone. WebSockets/HMR are not proxied.

**Remote carrier.** The host Chromium loads the page for real and streams frames into the panel; clicks, wheel, typing and drags are forwarded. It is the carrier for public sites, pages that refuse to be framed, and sites behind a login.

**App carrier (DSH Desktop).** When a DSH Desktop window exposes the `globalThis.dshDesktop.browser` bridge, a public page opens in the app's `<webview>` instead of the CDP screencast: same window, its own partition and no host Chromium round-trip. The carrier is called `app` in the code (`AppNativePanel`) because in this repo "native" already means the iframe/proxy carrier. The host lends the webview per lease (`acquire`/`release`) and the panel attaches it; without the bridge, or if the webview never reaches `dom-ready`, the panel falls back to the CDP carrier. That webview's cookies belong to the partition the host returns — see [Sessions and human mode](#sessions-and-human-mode).

**Switching.** The native view has a **Remote view (CDP)** button. The remote view offers **Native view (proxy)** for local hosts and **Force native view (unsafe)** for any other origin, remembered per origin. Forcing a public page through the proxy shares DSH's origin with that page — only do it for sites you trust.

## Features

**In the sidebar**

- **A real browser tab** (`kind: "browser"`), so the chat's “open link in sidebar” preference lands here; `params.url` is navigated on arrival.
- **Automatic address-bar scheme.** `example.com` becomes `https://example.com/`; `shop.local:5173`, `127.0.0.1:5173` or `192.168.1.20:8080` use `http://`. Non-web schemes (`mailto:`, `file:`, `javascript:`, `data:`) are refused.
- **Address-bar history.** The pages this tab already opened come back as native suggestions while you type (newest first, deduped, capped at 30). The remote carrier feeds the list from the URL the `/status` poll reports, redirects and in-page links included; the native carrier reuses its own back/forward stack, so the two cannot disagree.
- **Bring your own browser.** Point `cdpUrl`/`wsUrl` at any Chrome started with `--remote-debugging-port`, let the plugin discover one, or let it launch its own with a persistent profile.
- **Device emulation.** Responsive (fits the panel), desktop 1280×800, laptop 1440×900, tablet 768×1024 (iPad UA), phone 390×844 (iPhone UA) and Android 412×915, with touch and matching `devicePixelRatio`.
- **English, Spanish and Catalan UI** through `ctx.locale`; other locales fall back to English.
- **Restart notice with both versions.** If `lib/` changes on disk after DSH loaded the plugin, the Browser tab says the loaded build is out of date and, when `package.json` changed too, names the version now on disk; it offers the `dsh web` restart command to copy.
- **A rejected custom UA is announced.** A custom UA that is not a Chrome UA is ignored; the browser settings dialog and the plugin config page say so instead of silently falling back to the real Chrome version.

**Annotating**

- **Hover inspector:** `tag#id.class  240×44  [role]`, so you can see what you are about to pick.
- **Element pick** with selector, text, classes, an HTML excerpt, computed styles, size/position and page URL, collected into the annotation JSON.
- **Numbered pins and notes.** Keep several picks in the list, then insert them together.
- **Composer hand-off** with `InputActions.insertText`, so the annotation is added at the caret without replacing your draft.
- **One annotated image** per Insert, with every pick pinned — not one tiny crop per element.
- **Esc leaves annotate mode** from the page or the toolbar; an open note card closes first.

## Quick start

### Requirements

- DSH **0.2.1-rc.2** or newer, below `0.5.0` (DSH 0.3.0-rc.4 and 0.4.0-rc.1 included; Web profile).
- Node.js **22+**.
- A Chromium-based browser on the host. The plugin auto-detects Chrome/Chromium; the Playwright Chromium cache also works.

### Install

```bash
# canonical npm package (0.5.7 supports DSH 0.4.0-rc.1; 0.5.6 supports DSH 0.3.0-rc.4)
dsh plugin --profile web add dsh-sidepanel-web@0.5.7

# DSH 0.3.0-rc.4
dsh plugin --profile web add dsh-sidepanel-web@0.5.6

# from a local clone (for development; this checkout is also 0.5.7)
git clone https://github.com/AleixRocal/dsh-sidepanel-web
cd dsh-sidepanel-web
dsh plugin --profile web add link:"$PWD"

# or from a tarball packed from this checkout
npm pack
dsh plugin --profile web add file:"$PWD/dsh-sidepanel-web-0.5.7.tgz"
```

Restart `dsh web` once and refresh the GUI. The **Browser** tab appears in the right-sidebar guide.

> [!IMPORTANT]
> **Use `dsh-sidepanel-web@0.5.7` for DSH 0.4.0-rc.1.** 0.5.7 is published to npm, declares `engines.dsh` `>=0.2.1-rc.2 <0.5.0-0` and is verified on 0.4.0-rc.1 while retaining the recorded 0.3.0-rc.4 baseline. The previous release, 0.5.6, declares `<0.4.0-0`, so DSH 0.4.0-rc.1 refuses it as `incompatible-version`; on DSH 0.3.0-rc.4, pin `dsh-sidepanel-web@0.5.6` explicitly. Releases including 0.5.5 declare `<0.3.0-0` and are refused there. Pin the compatible version explicitly, especially while a registry mirror or local cache may still serve older `latest` metadata. The same commands work in PowerShell, where `$PWD` is the current directory.

A scoped copy (`@aleixrocal/dsh-sidepanel-web`) is also published to [GitHub Packages](https://github.com/AleixRocal/dsh-sidepanel-web/pkgs/npm/dsh-sidepanel-web); the canonical package is the npmjs one. Installing the mirror needs a token with `read:packages` and `@aleixrocal:registry=https://npm.pkg.github.com`. Releases before 0.5.6 do not include the rc.4 host admission.

### First page

1. Expand the right sidebar and choose **Browser**.
2. Type `example.com` and press **Enter**. The panel opens `https://example.com/`; the scheme is added for you.
3. Click **Annotate**, hover the page, click an element, write the note and choose **Insert**.

> [!NOTE]
> If no browser is found on the usual CDP ports, the plugin launches a dedicated headless Chromium with a persistent profile. When auto-detection misses your binary — common in packaged DSH desktop builds — open the gear icon in the panel (**Browser settings**) and point it at the executable; the same dialog also takes a CDP `ws://` endpoint and toggles auto-launch. The same fields live on the plugin's own configuration page (sidebar **Plugins** → **dsh-sidepanel-web**), which detects the browsers on this machine and, when none is there, opens a file browser to pick the executable.
>
> The choice is saved to `~/.local/state/dsh-sidepanel-web/settings.json` and survives restarts, so no profile patch editing is needed.

### Use your own browser

To reuse the browser you already run (same cookies and logins), expose its CDP port and point the plugin at it — no separate install:

```sh
google-chrome --remote-debugging-port=9222 --user-data-dir="$HOME/.config/chrome-dsh" &
```

```yaml
- id: dsh-sidepanel-web
  config:
    cdpUrl: http://127.0.0.1:9222   # or wsUrl: ws://127.0.0.1:9222/devtools/browser/…
```

Chrome 136+ refuses `/json/version` on the default profile, hence the separate `--user-data-dir`. Without `cdpUrl`/`wsUrl` the plugin probes 9222–9225 and 9333, then `~/.local/state/dsh-sidepanel-web/browser.json`, then the ego bridge file.

## Usage

1. Open a session, expand the right sidebar, and choose **Browser**.
2. Enter a URL in the address bar.
   - `example.com` → `https://example.com/` (scheme added for you).
   - `localhost:3000`, `shop.local`, `192.168.1.20:8080` → `http://`, because local dev servers rarely have TLS.
   - A local/dev host is proxied through DSH and stays fully interactive; a public host is rendered by the host Chromium and streamed into the panel.
3. Click **Annotate** and hover the page. The inspector shows the element type and size.
4. Click the element, write the note, and choose **Add to list**. Repeat for every element you want to include.
5. Choose **Insert** to place the annotations and the annotated image in the composer; send the message.
6. Use the **⋯** menu for device presets, to clear pins, or to switch between **Native view (proxy)** and **Remote view (CDP)**. The choice is remembered per origin.

| URL | Carrier | Why |
| --- | --- | --- |
| `example.com`, any public site | CDP screencast | Works even when the site sends `X-Frame-Options`/CSP. |
| `localhost`, `*.local`, private/loopback/link-local IPs | Same-origin proxy | Native rendering, DOM access and annotation without a screencast. |

## Configuration

Set options in the profile patch, under the plugin's row:

```yaml
# ~/.dsh/profiles/web/cordis.patch.yml
- id: dsh-sidepanel-web
  config:
    chromePath: /path/to/chrome
    headless: true
```

| Key | Default | Meaning |
| --- | --- | --- |
| `chromePath` | auto-detect | Absolute path to a Chromium-based browser. Also settable from the panel's gear icon; `DSH_SIDEPANEL_CHROME`, `DSH_CHROME_PATH`, `CHROME_PATH` and `PUPPETEER_EXECUTABLE_PATH` are honoured too. |
| `headless` | `true` | Launch the host browser without a window. |
| `autoLaunch` | `true` | Start a browser when no CDP endpoint is available. |
| `humanMode` | `true` | Presents the launched browser as a human Chrome: coherent UA and client hints, pinned locale and time zone, `navigator.webdriver` false. |
| `locale` | host | Locale pinned on every page and sent as `Accept-Language` (e.g. `ca-ES`). Empty = the host's. |
| `ua` | empty | Custom user agent. Empty = derived from the real Chrome version; a UA that is not a Chrome UA is ignored. |
| `timezone` | host | Time zone pinned on every page (e.g. `Europe/Madrid`). Empty = the host's. |
| `wsUrl` | empty | Explicit CDP endpoint (`ws://127.0.0.1:port/devtools/browser/…`). |
| `cdpUrl` | empty | HTTP debugging endpoint of an existing browser, e.g. `http://127.0.0.1:9222`; resolved through `/json/version`. |
| `profileDir` | `~/.local/share/dsh-sidepanel-web/profile` | Browser profile directory (persistent: logins survive restarts). |
| `homeUrl` | `https://www.deepseek.com` | First page when the browser starts. |
| `device` | `responsive` | Emulation preset: `responsive`, `desktop`, `laptop`, `tablet`, `mobile`, `android`. |
| `cookieStore` | `~/.local/state/dsh-sidepanel-web/cookies.json` | Cookie jar file of the native carrier. Changing it purges the previous jar. |
| `persistentCookies` | `true` | Keep the native carrier's cookies on disk so logins survive a restart (`false` = memory only, nothing is written). |
| `pollMs` | `1200` | Screenshot polling interval for the legacy stream mode. |
| `quality` | `82` | JPEG quality for the legacy stream mode. |
| `streamMode` | `screencast` | `screencast` or `poll` (legacy stream mode). |
| `streamFps` | `15` | Frame-rate cap for the legacy stream mode. |

## How it works

```text
DSH Web GUI
  └─ Browser tab (sidebar.right.pane.tab)
       ├─ Carrier A · native (local/dev)
       │    proxy iframe ──► /api/sidepanel-web/p/<origin>/<path>
       │                         └─ rewriting proxy (HTML/CSS/JS/API)
       │                              └─ overlay: element pick → note → composite image
       └─ Carrier B · remote (any page)
            CDP Chromium (host) ──► screencast frames + forwarded input
                 └─ same panel, same annotation flow

  annotations + one pinned screenshot ──► composer (InputActions.insertText)
```

The **host half** owns the Chromium, the proxy, the screenshots and the composite render; the **client half** is the tab you see. The native carrier keeps the page same-origin so the overlay can read its DOM and you can click it; the remote carrier streams a real browser and forwards your input. Both feed the same annotation payload, so the chat does not care which carrier you used.

On **Insert**, the host captures one viewport screenshot and re-applies every pick's pin (by selector for a native page, from the live page for CDP) and returns a single PNG. Local pages are loaded through the same proxy path the iframe shows — one canonical redirect first, so a dev server that moves the page to another path or port is captured exactly as it renders — using a short-lived cookie the proxy route accepts for that render only. If the proxy capture fails, the service falls back to a direct render, so the message still has its image and all the text.

- **Host half** (`lib/index.js`, `lib/service.js`, `lib/cdp.js`, `lib/launcher.js`): routes, Chromium lifecycle, CDP, screenshots, crops, composite render.
- **Proxy** (`lib/proxy.js`): fetches local/dev pages, rewrites URLs, injects the shim and overlay, keeps the host cookie jar (`lib/cookies.js`, RFC 6265).
- **Page/overlay** (`lib/page.js`): rendered-page carrier and the annotation overlay.
- **URL rules** (`lib/url.js`): scheme detection shared with the client (mirrored inside `lib/client.js` and enforced by `test/url-smoke.mjs`).
- **Client half** (`lib/client.js`): the sidebar tab, address bar, native/remote carriers, annotation note card, composer insertion, EN/ES dictionaries.

A deeper write-up of the DSH Web integration (slots, tab registry, carriers, browser discovery) is in [`docs/browser-integration.md`](https://github.com/AleixRocal/dsh-sidepanel-web/blob/main/docs/browser-integration.md) (Catalan).

## Sessions and human mode

**Native carrier cookies.** The proxy is same-origin with DSH, so the browser's own cookie store is useless for a proxied site: the host has to replay it. `lib/cookies.js` implements what a real login needs —domain, path, expiry, `Max-Age`/`Expires`, `Secure`, `HttpOnly`, `SameSite` and the `__Host-`/`__Secure-` prefix rules— with a jar keyed by (domain, path, name). A domain cookie set on `example.test` reaches `app.example.test` and `auth.example.test` (SSO across subdomains), while a host-only cookie never leaves its host; path matching respects the segment boundary (`/app` never matches `/application`). Session cookies are stored too, because a login usually is one.

By default the jar lives at `~/.local/state/dsh-sidepanel-web/cookies.json`, written `0600` inside a `0700` directory, atomically (a temp file plus `rename`) and in batches (one write per 50 ms, plus a synchronous `flush()` on shutdown). With `persistentCookies: false` everything stays in memory —nothing touches the disk and a previous file is deleted—, so the login lasts as long as the process. `cookieStore` changes the path and purges the previous jar. `GET /api/sidepanel-web/cookies` returns metadata only (name, domain, path, expiry and flags; never values or the file path) and `POST {"action":"clear"}` empties the jar.

**Human mode.** The CDP carrier starts a Chromium that has to pass a real login. With `humanMode: true` (the default) the browser presents itself as a human Chrome: no `--enable-automation`, `--disable-blink-features=AutomationControlled`, a UA derived from the real Chrome version (or your `ua`, when it is a Chrome UA), `Accept-Language` and client hints coherent with the same platform, `navigator.webdriver === false`, and a pinned locale and time zone (`locale`, `timezone`; the host's by default). A UA that is not a Chrome UA is ignored and reported as `uaRejected` in `/status`.

A captcha or a 2FA prompt needs a real window: **Open a visible window** restarts the browser with `headless: false` and keeps the `profileDir`, and the panel only reports success when the browser is really visible. When you point the plugin at an external browser (`cdpUrl`/`wsUrl`), human mode keeps that browser's own platform and UA instead of forcing the host's.

**Webview cookies (the `app` carrier).** The webview does not use the `lib/cookies.js` jar: its session is the partition the bridge returns. Electron treats any partition that does not start with `persist:` as **in-memory**, so a login in the webview survives a restart only when the host hands over a persistent partition; the plugin never adds that prefix on its own (it uses exactly what it is given). If the site has a login and the partition is not `persist:`, use the CDP carrier: its `profileDir` is persistent.

## FAQ

<details>
<summary><strong>I typed <code>example.com</code> and it opened <code>https://example.com/</code>. Can I force <code>http://</code>?</strong></summary>

Yes — type the scheme explicitly (`http://example.com`). Local/dev hosts (`localhost`, `*.local`, private, loopback and link-local addresses) already default to `http://` because dev servers rarely have TLS. Non-web schemes are rejected.
</details>

<details>
<summary><strong>The public page shows a connection error or refuses to load.</strong></summary>

Public pages use the CDP carrier, not an iframe, so `X-Frame-Options` is not the cause. Check that the host Chromium is running and reachable (`cdpUrl`/`wsUrl` or the auto-launch), and that the host has network access to the site. The panel's status line names the CDP error.
</details>

<details>
<summary><strong>Can I force the native view for a public site?</strong></summary>

Yes, explicitly: open the site, click the **⋯** menu and choose **Force native view (unsafe)**. The choice is remembered per origin, so every later tab to that origin opens in the native carrier, and the page becomes proxied and annotatable like a local one. Only do it for sites you trust: the proxied page shares DSH's origin and can read the panel DOM and call the DSH API with your session. The default policy is unchanged — local/dev goes native, public goes to CDP.
</details>

<details>
<summary><strong>Why does the chat show one image instead of a crop per annotation?</strong></summary>

Because DSH sizes images by how many arrive together: a lone image is shown at 240px on its long edge and is never upscaled past its natural size, while several images in one message become 64px squares. A crop of a small button would look tiny either way. Insert therefore sends one viewport screenshot with every pick pinned, and leaves the crop and the HTML excerpt in the annotation JSON instead of the text.
</details>

<details>
<summary><strong>The local page is blank in the native view.</strong></summary>

The rewriting proxy drives most apps, but WebSockets/HMR are not proxied and some heavy JavaScript apps need a real browser. Use **Remote view (CDP)** for that site; the choice is remembered per origin.
</details>

<details>
<summary><strong>Chrome 136+ refuses to expose <code>/json/version</code>.</strong></summary>

Start it with a separate profile: `--user-data-dir="$HOME/.config/chrome-dsh"`. The default profile is protected from CDP since Chrome 136.
</details>

<details>
<summary><strong>Where are cookies and logins stored?</strong></summary>

The native carrier keeps its own jar at `~/.local/state/dsh-sidepanel-web/cookies.json` (`0600` file, `0700` directory), with domain, path and expiry, and it survives a restart while `persistentCookies` stays `true` (the default). With `persistentCookies: false` the jar lives in memory only: the login lasts as long as the process and nothing is left on disk; `cookieStore` changes the path. The CDP carrier's Chromium uses the persistent `profileDir` (`~/.local/share/dsh-sidepanel-web/profile` by default). When you point the plugin at your own browser via `cdpUrl`/`wsUrl`, that browser keeps its own profile and cookies.
</details>

<details>
<summary><strong>Does it work in DSH Desktop?</strong></summary>

Partly. It is a Web-profile plugin, but in a DSH Desktop window that exposes the `dshDesktop.browser` bridge the panel attaches the app `<webview>` for public pages (the `app` carrier); without the bridge it stays on the CDP carrier. The webview's profile and partition are whatever the host gives, and its cookies only persist when the partition starts with `persist:`.
</details>

<details>
<summary><strong>Can I annotate cross-origin iframes or closed shadow DOM?</strong></summary>

Only their container. The overlay cannot pierce a cross-origin frame or a closed shadow root.
</details>

<details>
<summary><strong>How are the screenshots generated, and is any real data used?</strong></summary>

With `npm run mockups`, from the real client and a mock backend. Every image uses invented content (fictional storefront, reserved `example.com`, invented conversation); no real DSH window, account, customer, file path or token is captured. See [Screenshots and privacy](#screenshots-and-privacy).
</details>

## Screenshots

| | |
| --- | --- |
| ![Annotating the place-order button](https://raw.githubusercontent.com/AleixRocal/dsh-sidepanel-web/main/assets/screenshots/02-annotate.png) | ![Phone emulation preset](https://raw.githubusercontent.com/AleixRocal/dsh-sidepanel-web/main/assets/screenshots/03-devices.png) |
| **Pick, note, send.** The pin lands on the element and the note card prepares the composer payload. | **Device emulation.** Desktop, laptop, tablet, iPhone and Android with touch and DPR. |

![How the two carriers and the annotation path work](https://raw.githubusercontent.com/AleixRocal/dsh-sidepanel-web/main/assets/screenshots/04-how-it-works.png)

<p align="center"><em>The diagram: a local/dev page through the same-origin proxy, a public page through CDP, and both feeding the same annotation payload.</em></p>

All screenshots are mockups generated from [`test/preview/shell.html`](https://github.com/AleixRocal/dsh-sidepanel-web/blob/main/test/preview/shell.html) and [`test/preview/diagram.html`](https://github.com/AleixRocal/dsh-sidepanel-web/blob/main/test/preview/diagram.html): the panel is the real client, the storefront is the fictional **Northwind Supply** on the reserved `example.com` domain, and no real account, page or customer data is used. See [Screenshots and privacy](#screenshots-and-privacy).

## Screenshots and privacy

Screenshots are part of the deliverable, so they follow a hard rule: **no real user data**.

- The panel is the real `lib/client.js`; the shell around it (conversation, workspace, session) is static HTML in [`test/preview/shell.html`](https://github.com/AleixRocal/dsh-sidepanel-web/blob/main/test/preview/shell.html).
- The storefront is **Northwind Supply**, a fictional shop on the reserved `example.com` domain.
- No real DSH window, account, page, customer, file path or token appears in any image.
- [`screenshots.json`](https://github.com/AleixRocal/dsh-sidepanel-web/blob/main/screenshots.json) declares the four storefront images for plugin marketplaces.
- Regenerate with `npm run mockups`; the banner is rendered from [`test/preview/banner.html`](https://github.com/AleixRocal/dsh-sidepanel-web/blob/main/test/preview/banner.html).

## Security

- **Route admission follows the host's rules.** Under DSH 0.3.0-rc.4 and 0.4.0-rc.1 every named host route registers `auth: "required"`, so the host admits it only with a live DSH session, before the handler runs. The proxy prefix `/api/sidepanel-web/p/` uses an `auth` selector (`proxyAuth`) that returns `anonymous` only when the request carries the current per-process render cookie, compared in constant time, and `required` otherwise. Older hosts that still expose `connection.requestRejection(req)` keep being enforced by the handler's legacy `denied()` check; rc.4 removed that method. The web server is loopback-bound.
- The rewriting proxy only accepts **local/dev hosts** (localhost, `*.local`, private, loopback and link-local ranges). Public URLs are refused and handled by the CDP carrier, unless the origin was explicitly forced into the native view.
- The native iframe runs sandboxed (`allow-scripts allow-forms allow-same-origin allow-popups` for local proxy pages). `allow-same-origin` is required for the proxy document to keep its cookies and APIs; it also means a proxied page shares the DSH origin. Only proxy pages you trust.
- **Force native view is an explicit override.** It lets a public origin through the same-origin proxy; that page then shares the DSH origin (DOM, cookies, API calls). The default policy still refuses public hosts. Only force sites you trust.
- **Screenshot renderer credential.** The plugin's Chromium has no DSH browser session, so the host sets a `sidepanel_render` cookie for the DSH origin, scoped to `/api/sidepanel-web/p/`, HttpOnly, random per process (24 bytes, hex) and deleted after the capture. It unlocks that proxy prefix only — never a named route — page JS cannot read it and it is never sent to a non-DSH origin.
- The host browser uses a dedicated profile and ignores certificate errors for local self-signed dev servers. The CDP carrier has the capabilities of the browser you point it at.
- Annotation text and page content are treated as untrusted data by the agent.
- Report vulnerabilities privately through [SECURITY.md](https://github.com/AleixRocal/dsh-sidepanel-web/blob/main/SECURITY.md); do not open a public issue.

## Known limitations

- **It is a Web-profile plugin.** In a DSH Desktop window with the `dshDesktop.browser` bridge the panel uses the app `<webview>` (the `app` carrier), but the partition is the host's: when it does not start with `persist:`, a webview login does not survive a restart — for sites with a login, the CDP carrier (with `profileDir`) is the persistent option.
- **The proxy is local/dev only by default.** Public sites are not proxied; they run in the CDP browser. **Force native view** is the deliberate per-origin override, with the same-origin warning above.
- **WebSocket/HMR is not proxied** in the native carrier. Dev servers still serve the page, but hot reload may not work; switch to the CDP view for HMR.
- **Cookies** in the native carrier live in the host jar (`lib/cookies.js`), with domain, path and expiry, so SSO across subdomains and a process restart keep the login. The CDP carrier uses the browser's own profile.
- **The public-suffix list is a subset.** It covers the multilabel entries real logins meet (`co.uk`, `com.br`, `com.au`, `co.jp`, `github.io`…), not the full PSL, because the module has no dependencies: an unknown suffix is accepted.
- **The visible window keeps the `profileDir`.** Restarting to solve a captcha keeps the cookies, and any other state the profile already had.
- **A same-origin proxied site can call `POST /api/sidepanel-web/cookies`**, because DSH's real guard adds no fence of its own. The route only accepts `clear`: at worst it logs you out of the native carrier, it never reads a value (`GET` returns neither values nor the file path).
- **Cross-origin iframes and closed shadow DOM** cannot be annotated; only their container.
- **The annotated image is a fresh capture** (a 1200px-wide viewport that grows to fit the picks, or the live CDP page). Local pages are captured through the proxy with the same cookies the iframe uses, but state that lived only in the iframe — an open modal, a half-filled form — may not appear. Every pick's HTML excerpt, styles and crop path stay in the annotation JSON.
- **CDP latency** depends on the host and the page; the screencast caps at 15 fps by default.
- **Alpha:** APIs and behaviour may change.

## Development

```text
lib/
  index.js        host plugin: routes, settings, proxy registration
  service.js      CDP service: status, navigation, screenshots, crop, composite
  cdp.js          zero-dependency CDP client
  launcher.js     Chromium discovery/launch (container-safe, cert errors ignored)
  page.js         rendered-page carrier + annotation overlay
  proxy.js        local/dev rewriting reverse proxy
  url.js          address-bar normalisation (mirrored in client.js)
  client.js       sidebar tab, carriers, overlay bridge, composer
assets/           icon.svg, icon.png, icon-180.png, banner.png, screenshots/
test/             smoke tests and the preview/mockup harness
docs/             architecture/operations, verification, maintenance and plugin-development guides; historical DSH integration research and the collaboration model (Catalan)
scripts/          offline docs, compatibility and doctor checks (zero dependencies)
skills/           contributor skill that routes into the guides
```

```bash
npm run check          # node --check on every source file
npm test               # 13 offline smokes, incl. host admission (no Chromium needed)
npm run test:rc4-host  # only the rc.4-shaped host-admission contract (also used by 0.4)
npm run verify:docs    # links, anchors, cited npm scripts, test matrix, versions and packaging
npm run compat         # compatibility.json agrees with package.json
npm run doctor         # checkout health (DSH host version not evaluated)
node scripts/compatibility.mjs --host 0.4.0-rc.1     # declared window + verified-host record
node scripts/doctor.mjs --host-version 0.4.0-rc.1    # adds the host evaluation
npm run test:ui        # real client in the preview harness (needs Chromium + preview vendor files)
npm run test:composite # real Chromium composite render with pins (needs Chromium)
npm run smoke          # host CDP smoke test against Chromium (needs Chromium)
npm run mockups        # re-render assets/banner.png and assets/screenshots (needs Chromium)
dsh plugin --profile web add link:"$PWD"
```

Release notes live in [`CHANGELOG.md`](https://github.com/AleixRocal/dsh-sidepanel-web/blob/main/CHANGELOG.md).

## Documentation & development

| Guide | What it covers |
| --- | --- |
| [Verification guide](https://github.com/AleixRocal/dsh-sidepanel-web/blob/main/docs/verification-guide.md) | What each check proves, the full test matrix (offline, composition, Chromium), the real 0.4.0-rc.1 and recorded rc.4 runtime evidence on temporary profiles, the manual Desktop/real-profile checklist and cleanup |
| [Maintenance workflow](https://github.com/AleixRocal/dsh-sidepanel-web/blob/main/docs/maintenance-workflow.md) | `compatibility.json` versus the declared window, recording a verified host, release and rollback checklist, pinned-install, stale-package and pnpm 11 traps |
| [Developing DSH plugins](https://github.com/AleixRocal/dsh-sidepanel-web/blob/main/docs/developing-dsh-plugins.md) | Zero-build bundle shape, rc.4 host admission and client tab/composer contracts, reading the installed `app.asar` read-only, pitfalls |
| [Architecture and operations](https://github.com/AleixRocal/dsh-sidepanel-web/blob/main/docs/usage.md) | Host/client structure, routes, runtime state locations and overrides, troubleshooting table |
| [Compatibility record](https://github.com/AleixRocal/dsh-sidepanel-web/blob/main/compatibility.json) | Machine-readable verified hosts (`0.3.0-rc.4` baseline; `0.4.0-rc.1`: offline checks + real CLI/server/web-shell runtime in headless Chrome on a temporary profile; Desktop GUI/webview not exercised) and the declared window, checked by `scripts/compatibility.mjs` and `scripts/doctor.mjs` |
| [Plugin-development skill](https://github.com/AleixRocal/dsh-sidepanel-web/blob/main/skills/dsh-sidepanel-web/SKILL.md) | Short contributor/agent route map: read-first table, invariants, pre-finish commands |
| [Contributing](https://github.com/AleixRocal/dsh-sidepanel-web/blob/main/CONTRIBUTING.md) · [Security policy](https://github.com/AleixRocal/dsh-sidepanel-web/blob/main/SECURITY.md) · [Changelog](https://github.com/AleixRocal/dsh-sidepanel-web/blob/main/CHANGELOG.md) | PR rules and required checks, threat model and private reporting, release notes |
| [Preview harness](https://github.com/AleixRocal/dsh-sidepanel-web/blob/main/test/preview/README.md) | Panel states, mock backend, behaviour test and mockup pipeline |
| [DSH Web integration research](https://github.com/AleixRocal/dsh-sidepanel-web/blob/main/docs/browser-integration.md) | Historical research from DSH 0.2.1-rc.2 (Catalan); current contracts live in the guides above |

The preview harness renders the real `lib/client.js` with a mock backend:

```bash
node test/preview/server.mjs
# http://127.0.0.1:7788/harness.html?state=ready&w=360&h=780
```

See [`test/preview/README.md`](https://github.com/AleixRocal/dsh-sidepanel-web/blob/main/test/preview/README.md) for every state, the full-window shell, the behaviour test and the mockup pipeline.

## Market

Listed in [awesome-dsh-plugin](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin) (PR [#12641](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin/pull/12641), merged 2026-11-08):

- [x] Repository is public and the `dsh-plugin` topic is set.
- [x] `package.json` declares `dsh.bundle` and ships [`cordis.patch.yml`](https://github.com/AleixRocal/dsh-sidepanel-web/blob/main/cordis.patch.yml).
- [x] Raster icon at `assets/icon-180.png` and storefront screenshots in [`screenshots.json`](https://github.com/AleixRocal/dsh-sidepanel-web/blob/main/screenshots.json).
- [x] Marketplace entry `market/entry.yml`.
- [x] Package published as [`dsh-sidepanel-web`](https://www.npmjs.com/package/dsh-sidepanel-web) on npm.

## Contributing

Contributions are welcome: bug reports, carrier fixes, documentation and mockup improvements. Start with [CONTRIBUTING.md](https://github.com/AleixRocal/dsh-sidepanel-web/blob/main/CONTRIBUTING.md), run `npm run check` and `npm test`, and read the screenshot privacy rule before adding images. `main` is protected: changes land through a pull request with one review and green CI. Why the rules look like that, which other projects they borrow from and how conflicts are settled is in [docs/collaboracio.md](https://github.com/AleixRocal/dsh-sidepanel-web/blob/main/docs/collaboracio.md) (Catalan). This project follows the [Code of Conduct](https://github.com/AleixRocal/dsh-sidepanel-web/blob/main/CODE_OF_CONDUCT.md). Security reports go through [SECURITY.md](https://github.com/AleixRocal/dsh-sidepanel-web/blob/main/SECURITY.md), not public issues.

## Credits

Forked from [`zengxiaolou/dsh-annotate-browser`](https://github.com/zengxiaolou/dsh-annotate-browser) (MIT): the CDP client, launcher, element picker and crop flow started there. This fork adds the official right-sidebar integration, the local/dev rewriting proxy, the two-carrier switch, the annotation overlay, device emulation, EN/ES copy, the composite annotated image and the composer hand-off.

## License

MIT. See [LICENSE](https://github.com/AleixRocal/dsh-sidepanel-web/blob/main/LICENSE); the original copyright notice is preserved.

---

<p align="center">English · <a href="https://github.com/AleixRocal/dsh-sidepanel-web/blob/main/README.ca.md">Català</a> · <a href="https://github.com/AleixRocal/dsh-sidepanel-web/blob/main/README.zh.md">中文</a> · <a href="#table-of-contents">Back to top ↑</a></p>
