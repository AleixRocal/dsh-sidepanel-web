/**
 * 标注浏览器的服务层：只管「连哪台 Chrome、怎么截图、坐标落到哪个元素」。
 * 不依赖任何第三方浏览器插件；默认从 ego 的 browser.json 里取 wsUrl，
 * 也可以显式给一个 CDP 端点（比如自己启动的 Chrome --remote-debugging-port）。
 */
import { readFileSync, existsSync, mkdirSync, writeFileSync, readdirSync, statSync, unlinkSync } from "node:fs";
import { homedir } from "node:os";
import { AsyncLocalStorage } from "node:async_hooks";
import { join } from "node:path";
import { fetchTarget } from "./proxy.js";
import { CdpClient } from "./cdp.js";
import { launchChrome, stopChrome, defaultProfileDir } from "./launcher.js";
import { applyHumanProfile, humanProfileFor, removeHumanScripts, userAgentMetadata } from "./human.js";

export const DEFAULT_HOME = "https://www.deepseek.com";

/**
 * Where to look for a browser somebody else already started, in order:
 * our own attach file first, then the ego bridge's file (same shape, kept for
 * compatibility with dsh-annotate-browser), then a short localhost port scan.
 * All of them are optional: without any hit we launch a Chrome ourselves.
 */
const ATTACH_STATE = join(homedir(), ".local/state/dsh-sidepanel-web/browser.json");
const LEGACY_BROWSER_STATE = join(homedir(), ".local/state/ego-lite-linux/browser.json");
const PROBE_PORTS = [9222, 9223, 9224, 9225, 9333];
const PROBE_TTL_MS = 20000;

function readEndpointFile(file) {
  if (!existsSync(file)) return "";
  try {
    const raw = JSON.parse(readFileSync(file, "utf8"));
    const ws = typeof raw.wsUrl === "string" ? raw.wsUrl.trim() : "";
    if (ws) return ws;
    const http = typeof raw.httpUrl === "string" ? raw.httpUrl.trim() : "";
    if (http) return http;
    return "";
  } catch {
    return "";
  }
}

export function readDefaultEndpoint() {
  return readEndpointFile(ATTACH_STATE) || readEndpointFile(LEGACY_BROWSER_STATE);
}

/** Turn an http debug endpoint (http://127.0.0.1:9222) into its ws URL via /json/version. */
export async function resolveHttpEndpoint(httpUrl) {
  const base = String(httpUrl || "").trim().replace(/\/+$/, "");
  if (!base) return "";
  try {
    const res = await fetch(`${base}/json/version`, { signal: AbortSignal.timeout(1500) });
    if (!res.ok) return "";
    const data = await res.json();
    return typeof data.webSocketDebuggerUrl === "string" ? data.webSocketDebuggerUrl : "";
  } catch {
    return "";
  }
}

/** True while a debug endpoint still answers /json/version. */
async function debugPortAlive(httpUrl) {
  const base = String(httpUrl || "").trim().replace(/\/+$/, "");
  if (!base) return false;
  try {
    const res = await fetch(`${base}/json/version`, { signal: AbortSignal.timeout(400) });
    return res.ok;
  } catch {
    return false;
  }
}

/** First Chrome on this machine that exposes remote debugging, if any. */
async function probeLocalPorts() {
  for (const port of PROBE_PORTS) {
    const ws = await resolveHttpEndpoint(`http://127.0.0.1:${port}`);
    if (ws) return ws;
  }
  return "";
}

/**
 * Device emulation presets. `responsive` is the default and means "the remote
 * viewport follows the panel": no emulation override is installed at all.
 * Every other preset pins a CSS viewport plus the matching touch/UA surface, so
 * `window.innerWidth`, `navigator.userAgent`, `devicePixelRatio` and touch all
 * agree with a real device.
 */
export const DEVICE_PRESETS = {
  responsive: { label: "Adaptive (fits the panel)", fit: true },
  desktop: {
    label: "Desktop 1280×800", width: 1280, height: 800, dpr: 1,
    mobile: false, touch: false
  },
  laptop: {
    label: "Laptop 1440×900", width: 1440, height: 900, dpr: 1,
    mobile: false, touch: false
  },
  tablet: {
    label: "Tablet 768×1024 (iPad)", width: 768, height: 1024, dpr: 2,
    mobile: true, touch: true, platform: "iPad",
    ua: "Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1"
  },
  mobile: {
    label: "Phone 390×844 (iPhone)", width: 390, height: 844, dpr: 3,
    mobile: true, touch: true, platform: "iPhone",
    ua: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1"
  },
  android: {
    label: "Phone 412×915 (Android)", width: 412, height: 915, dpr: 2.625,
    mobile: true, touch: true, platform: "Linux armv8l",
    ua: "Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36"
  }
};

// Agent-bound captures render at `scale`x, but the long edge stays <= 2400px to keep the image reasonable.
function fitScale(scale, w, h) {
  return Math.max(1, Math.min(Number(scale) || 1, 2400 / Math.max(1, w, h)));
}

/** DSH conversation key -> one browser tab. Anything else collapses to "default". */
export function sessionKey(raw) {
  const s = String(raw ?? "").trim();
  return /^[A-Za-z0-9_-]{1,64}$/.test(s) ? s : "default";
}

// shortcut: tabs are evicted LRU past this cap and never closed when a conversation is deleted; add a session-deleted hook if that matters.
const MAX_TABS = 12;
const TAB_FIELDS = ["page", "_streaming", "_streamOpts", "_streamPageId", "_offFrame", "_latestFrame", "_frameSeq", "_frameWaiters", "_watchers"];

export class AnnotateBrowserService {
  constructor({ getConfig = () => ({}), log = null } = {}) {
    this.getConfig = getConfig;
    this.log = log;
    this.cdp = null;
    this._tabs = new Map(); // sessionKey -> per-conversation tab state (see TAB_FIELDS)
    this._als = new AsyncLocalStorage();
    this.launched = null; // 我们自己拉起的 Chrome（wsUrl / pid / profileDir）
    this.lastError = "";
    this.wsUrl = ""; // 实际连上的端点（status 用，避免每次重新探测）
    this.device = { ...DEVICE_PRESETS.responsive, preset: "responsive" };
    this._probe = null; // { at, wsUrl } 端口探测结果缓存
    this._sessions = new Map(); // sessionId -> { humanKey, deviceKey, scriptIds } (see _sessionState)
    this._browserVersion = ""; // Browser.getVersion product, feeds the UA and the client hints
    this._browserUserAgent = ""; // Browser.getVersion userAgent: the browser's own UA, and its OS
    this._versionProbed = false; // one Browser.getVersion per connection is enough
  }

  /** Run fn with every page-specific field of `this` bound to that conversation's tab. */
  run(sid, fn) {
    return this._als.run(sessionKey(sid), fn);
  }

  /** Current conversation's tab state (callbacks outside run() must capture it up front). */
  _t() {
    const sid = this._als.getStore() || "default";
    let t = this._tabs.get(sid);
    if (!t) this._tabs.set(sid, (t = { sid, _watchers: 0, _frameWaiters: [] }));
    t.at = Date.now();
    return t;
  }

  /** New target in its own window (each window paints its own foreground tab; screencast of a background tab stalls), owned by the current session. */
  async _newPage(url) {
    // 人类模式必须在第一次导航之前装好：否则站点看到的第一份请求就已经是无头 UA。
    // createPage 的 prepare 钩子在 target 附着之后、Page.navigate 之前执行；
    // applyProfiles 先装人类档案、再装设备预置，顺序只有这一处。
    const page = await this.cdp.createPage(url, {
      newWindow: true,
      prepare: (sessionId) => this.applyProfiles(sessionId)
    });
    (this._t()._owned ||= new Set()).add(page.targetId);
    return page;
  }

  homeUrl() {
    const cfg = this.getConfig() || {};
    const home = typeof cfg.homeUrl === "string" ? cfg.homeUrl.trim() : "";
    return /^https?:\/\//i.test(home) ? home : DEFAULT_HOME;
  }

  /** 记住当前页 targetId（重载后能接着用同一页，而不是随便认领一个）。 */
  savePageState() {
    try {
      const dir = join(homedir(), ".local/state/dsh-sidepanel-web");
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, "last-target.json"), JSON.stringify({
        wsUrl: this.cdp ? this.cdp.wsUrl : "",
        targetId: this._tabs.get("default")?.page?.targetId || ""
      }), "utf8");
    } catch {}
  }

  readPageState() {
    try {
      const f = join(homedir(), ".local/state/dsh-sidepanel-web/last-target.json");
      if (!existsSync(f)) return null;
      return JSON.parse(readFileSync(f, "utf8"));
    } catch {
      return null;
    }
  }

  endpoint() {
    const cfg = this.getConfig() || {};
    const configured = typeof cfg.wsUrl === "string" ? cfg.wsUrl.trim() : "";
    if (configured) return configured;
    return readDefaultEndpoint() || (this.cdp ? this.cdp.wsUrl : "");
  }

  /**
   * Resolve the CDP endpoint, in order:
   *   1. settings `wsUrl` (a full ws:// URL);
   *   2. `DSH_SIDEPANEL_WS_URL`;
   *   3. settings `cdpUrl` (http://127.0.0.1:9222 → /json/version);
   *   4. `~/.local/state/dsh-sidepanel-web/browser.json` ({"wsUrl"|"httpUrl"});
   *   5. `~/.local/state/ego-lite-linux/browser.json` (ego bridge, same shape);
   *   6. a quick scan of the usual localhost debugging ports;
   *   7. launch a Chrome ourselves (unless autoLaunch=false).
   * Steps 1–3 and 6 are exactly how you keep using a browser you already have:
   * point the settings at it and the panel drives that same browser.
   */
  async resolveEndpoint() {
    const cfg = this.getConfig() || {};
    const configured = typeof cfg.wsUrl === "string" ? cfg.wsUrl.trim() : "";
    if (configured) return configured;
    const fromEnv = typeof process.env.DSH_SIDEPANEL_WS_URL === "string" ? process.env.DSH_SIDEPANEL_WS_URL.trim() : "";
    if (fromEnv) return fromEnv;
    const cdpUrl = typeof cfg.cdpUrl === "string" ? cfg.cdpUrl.trim() : "";
    if (cdpUrl) {
      const ws = /^wss?:\/\//i.test(cdpUrl) ? cdpUrl : await resolveHttpEndpoint(cdpUrl);
      if (ws) return ws;
    }
    const fromFile = readDefaultEndpoint();
    if (fromFile) {
      if (/^wss?:\/\//i.test(fromFile)) return fromFile;
      const resolved = await resolveHttpEndpoint(fromFile);
      if (resolved) return resolved;
    }
    const now = Date.now();
    if (this._probe && now - this._probe.at < PROBE_TTL_MS) {
      if (this._probe.wsUrl) return this._probe.wsUrl;
    } else {
      const probed = await probeLocalPorts();
      this._probe = { at: now, wsUrl: probed };
      if (probed) {
        if (this.log && typeof this.log.info === "function") this.log.info(`[sidepanel-web] attached to ${probed}`);
        return probed;
      }
    }
    if (cfg.autoLaunch === false) throw new Error("No CDP endpoint available and autoLaunch is disabled (autoLaunch=false).");
    if (this.launched) return this.launched.wsUrl;
    // One launch at a time: concurrent callers must not start Chromes on the same profile.
    const human = this.humanProfile();
    this._launching ||= launchChrome({
      chromePath: typeof cfg.chromePath === "string" ? cfg.chromePath : "",
      // The same profileDir for headless and visible: cookies and logins survive
      // the «open a visible window» restart, so a captcha can be solved by hand
      // without starting the login over.
      profileDir: typeof cfg.profileDir === "string" && cfg.profileDir.trim() ? cfg.profileDir.trim() : defaultProfileDir(),
      headless: cfg.headless !== false,
      locale: human.locale
    }).finally(() => { this._launching = null; });
    const launched = await this._launching;
    this.launched = launched;
    if (this.log && typeof this.log.info === "function") this.log.info(`[sidepanel-web] launched chrome ${launched.wsUrl}`);
    return launched.wsUrl;
  }

  /** Backwards-compatible name; always async now that discovery can probe ports. */
  async ensureEndpoint() {
    return this.resolveEndpoint();
  }

  ensure() {
    const t = this._t();
    // One _ensure at a time: tabs share the CDP connection and the launched browser.
    return (t._ensuring ||= (this._ensureLock = (this._ensureLock || Promise.resolve()).catch(() => {}).then(() => this._ensure().catch((e) => {
        if (!/^CDP /.test(e?.message)) throw e;
        this._reset(); // dead browser: drop cached endpoints/tabs and retry once (relaunches)
        return this._ensure();
      })))
      .finally(() => { t._ensuring = null; }));
  }

  async _ensure() {
    if (this.cdp && this.cdp.ws?.readyState !== 1) this._reset(); // socket closed (browser crashed)
    const wsUrl = await this.resolveEndpoint();
    this.wsUrl = wsUrl;
    // 同一个端点：优先复用「我们自己那一页」——绝不去抢别人的标签页
    if (this.cdp && this.cdp.wsUrl === wsUrl && this.page) {
      try {
        // One round trip per poll: the page itself reports URL, title and viewport.
        // Target.getTargets stays as the fallback for a page that cannot answer.
        const r = await this.cdp.send("Runtime.evaluate", {
          expression: "JSON.stringify({u:location.href,t:document.title,w:innerWidth,h:innerHeight,dpr:devicePixelRatio||1})",
          returnByValue: true
        }, this.page.sessionId);
        const info = JSON.parse((r && r.result && r.result.value) || "{}");
        const url = info.u || this.page.url || "";
        const title = info.t || this.page.title || "";
        if (info.w > 0 && info.h > 0) { this._viewport = { w: info.w, h: info.h, dpr: info.dpr || 1 }; this._viewportAt = Date.now(); }
        this.page = { ...this.page, url, title };
        await this.applyProfiles(this.page.sessionId).catch(() => {});
        if (!url || url === "about:blank") await this.openHome();
        return this.page;
      } catch {}
    }
    if (!this.cdp || this.cdp.wsUrl !== wsUrl) {
      this.close();
      const cdp = new CdpClient(wsUrl, { timeoutMs: 8000 });
      await cdp.connect();
      this.cdp = cdp;
    }
    // 页面没了（重载/被关）：只恢复「上次那一页」。绝不去认领别人的标签页：
    // 连的是用户自己的 Chrome 时，随便 adopt 一个 homeHost 匹配页会把他正在
    // 用的 tab 抢过来，症状是「我点了一下侧栏，我的标签页跳走了」。
    const isDefault = this._t().sid === "default";
    try {
      const pages = await this.cdp.listPages();
      const saved = isDefault ? this.readPageState() : null;
      const adopt = saved && saved.targetId && (!saved.wsUrl || saved.wsUrl === wsUrl)
        ? pages.find((p) => p.targetId === saved.targetId)
        : null;
      if (adopt) {
        const attached = await this.cdp.attachTarget(adopt.targetId);
        this.page = { ...attached, url: adopt.url, title: adopt.title };
        (this._t()._owned ||= new Set()).add(adopt.targetId);
        // A reattached page is a new CDP session: the overrides did not follow it.
        await this.applyProfiles(this.page.sessionId).catch(() => {});
        if (!adopt.url || adopt.url === "about:blank") await this.openHome();
        await this.applySameTab(this.page).catch(() => {});
        this.savePageState();
        return this.page;
      }
    } catch {}
    await this.evictTabs();
    this.page = await this._newPage("about:blank");
    await this.applyProfiles().catch(() => {});
    await this.openHome();
    await this.applySameTab(this.page).catch(() => {});
    if (isDefault) this.savePageState();
    return this.page;
  }

  /** Keep under MAX_TABS by closing the least recently used tab that nobody is watching. */
  async evictTabs() {
    const live = [...this._tabs.values()].filter((t) => t.page);
    if (live.length < MAX_TABS) return;
    const cur = this._t();
    const victim = live.filter((t) => t !== cur && !t._watchers).sort((a, b) => a.at - b.at)[0];
    if (!victim) return;
    try { victim._offFrame && victim._offFrame(); } catch {}
    await this.cdp.send("Target.closeTarget", { targetId: victim.page.targetId }).catch(() => {});
    this.forgetSession(victim.page.sessionId);
    this._tabs.delete(victim.sid);
  }

  /** 把当前页导航到配置的首页（默认 DeepSeek 官网）。 */
  async openHome() {
    const page = this.page;
    if (!page) return;
    try {
      await this.cdp.send("Page.enable", {}, page.sessionId);
      await this.cdp.send("Page.navigate", { url: this.homeUrl() }, page.sessionId);
      await new Promise((r) => setTimeout(r, 1500));
      const info = await this.cdp.send("Runtime.evaluate", {
        expression: "JSON.stringify({u:location.href,t:document.title})",
        returnByValue: true
      }, page.sessionId);
      const parsed = JSON.parse(info.result.value || "{}");
      this.page = { ...page, url: parsed.u || this.homeUrl(), title: parsed.t || "" };
    } catch {}
  }

  async status() {
    try {
      const page = await this.ensure();
      // ensure() just evaluated this page, so reuse its viewport instead of paying
      // a second CDP round trip on every status poll.
      const fresh = this._viewport && Date.now() - (this._viewportAt || 0) < 1500;
      let viewport = fresh ? this._viewport : null;
      if (!viewport) {
        try {
          const r = await this.cdp.send("Runtime.evaluate", {
            expression: "JSON.stringify({w:innerWidth,h:innerHeight,dpr:devicePixelRatio||1})",
            returnByValue: true
          }, page.sessionId);
          viewport = JSON.parse((r && r.result && r.result.value) || "null");
          if (viewport) { this._viewport = viewport; this._viewportAt = Date.now(); }
        } catch {}
      }
      return {
        ok: true,
        wsUrl: this.wsUrl || this.endpoint(),
        attached: !this.launched,
        page: { url: page.url, title: page.title, targetId: page.targetId || "" },
        viewport,
        device: this.deviceState(),
        devices: DEVICE_PRESETS,
        human: this.humanState(),
        streamTarget: this._streamPageId || "",
        streamWatching: (this._watchers || 0) > 0,
        lastError: ""
      };
    } catch (error) {
      this.lastError = String(error?.message || error);
      return {
        ok: false,
        wsUrl: this.wsUrl || this.endpoint(),
        attached: !this.launched,
        page: null,
        viewport: null,
        device: this.deviceState(),
        devices: DEVICE_PRESETS,
        human: this.humanState(),
        lastError: this.lastError
      };
    }
  }

  async shot({ format = "jpeg", quality = 80 } = {}) {
    const page = await this.ensure();
    return { page, data: await this.cdp.screenshot(page.sessionId, { format, quality }) };
  }

  /**
   * Capture the whole page as PNG and keep it on disk. The annotation message
   * cites the path so the agent can inspect the same page with read_image.
   */
  async fullShot(url = "") {
    if (url) {
      try { await this.renderPage(url); } catch {}
    }
    const page = await this.ensure();
    let width = 1280;
    let height = 900;
    try {
      const metrics = await this.cdp.send("Page.getLayoutMetrics", {}, page.sessionId);
      const size = metrics?.cssContentSize || metrics?.contentSize || {};
      width = Math.max(320, Math.min(4000, Math.ceil(Number(size.width) || 1280)));
      height = Math.max(240, Math.min(12000, Math.ceil(Number(size.height) || 900)));
    } catch {}
    const { data } = await this.cdp.send("Page.captureScreenshot", {
      format: "png",
      captureBeyondViewport: true,
      clip: { x: 0, y: 0, width, height, scale: 1 },
      optimizeForSpeed: true,
    }, page.sessionId);
    const dir = join(homedir(), ".dsh/data/dsh-sidepanel-web/shots");
    mkdirSync(dir, { recursive: true });
    const file = join(dir, `${Date.now()}-page.png`);
    writeFileSync(file, Buffer.from(data, "base64"));
    return { ok: true, file, size: { w: width, h: height } };
  }

  /** Page-coordinate boxes of the selectors that still resolve. */
  async markRects(sessionId, marks) {
    const selectors = (Array.isArray(marks) ? marks : []).map((m) => String((m && m.selector) || "")).filter(Boolean);
    if (!selectors.length) return [];
    const res = await this.cdp.send("Runtime.evaluate", {
      expression: `(() => {
        var out = [];
        var sels = ${JSON.stringify(selectors)};
        for (var i = 0; i < sels.length; i++) {
          var el = null;
          try { el = document.querySelector(sels[i]); } catch (e) {}
          if (!el) continue;
          var r = el.getBoundingClientRect();
          out.push({ x: r.x + scrollX, y: r.y + scrollY, w: r.width, h: r.height });
        }
        return JSON.stringify(out);
      })()`,
      returnByValue: true
    }, sessionId);
    try {
      return JSON.parse(res?.result?.value || "[]");
    } catch {
      return [];
    }
  }

  /**
   * One annotated image for a whole Insert: a viewport screenshot with a pin on
   * every pick. `url` empty means "the page is already the live CDP page, its
   * pins are there" (the CDP carrier); a URL means a fresh render in the
   * plugin's Chromium, with the pins re-applied by selector.
   *
   * `proxyPath` renders the *proxied* page instead of the target URL. That is
   * what the native iframe is showing, so redirects (including a dev server
   * hopping to another port) and the proxy cookie jar are reflected in the
   * image. `renderCookie` is the short-lived credential the proxy route accepts
   * for this render; it is scoped to the proxy path and removed afterwards.
   */
  async compositeShot({ url = "", proxyPath = "", proxyBase = "", renderCookie = null,
                        marks = [], width = 1200, height = 800, scale = 2 } = {}) {
    const list = (Array.isArray(marks) ? marks : []).filter((m) => m && typeof m.selector === "string" && m.selector);
    const page = await this.ensure();
    const sid = page.sessionId;
    let target = "";
    let proxyOrigin = "";
    let throughProxy = false;
    if (proxyPath && proxyBase && String(proxyPath).startsWith("/")) {
      const proxied = String(proxyBase).replace(/\/+$/, "") + proxyPath;
      try {
        proxyOrigin = new URL(proxied).origin;
        if (renderCookie) await this.setRenderCookie(sid, proxied, renderCookie);
        target = await this.probeRenderable(proxied, renderCookie);
        throughProxy = target !== "";
      } catch {}
    }
    if (!target) target = typeof url === "string" ? url : "";
    const fresh = target !== "";
    // The shared page also backs the remote tab: remember where it was to put it back.
    const prevUrl = fresh ? (await this.cdp.send("Runtime.evaluate", { expression: "location.href", returnByValue: true }, sid).catch(() => null))?.result?.value : "";
    try {
      if (fresh) {
        try {
          await this.openForShot(target);
        } catch (error) {
          // The probe passed but the navigation did not: fall back to the
          // direct target instead of losing the Insert image entirely.
          if (!throughProxy || !url) throw error;
          throughProxy = false;
          target = url;
          await this.openForShot(target);
        }
        await this.cdp.send("Emulation.setDeviceMetricsOverride", {
          width, height, deviceScaleFactor: fitScale(scale, width, height), mobile: false
        }, sid).catch(() => {});
        await new Promise((r) => setTimeout(r, 300));
        await this.cdp.clearMarks(sid).catch(() => {});
        // The picks may span more than the default height: grow the viewport so
        // one screenshot can show all the pins, then scroll to the first one.
        let rects = await this.markRects(sid, list).catch(() => []);
        if (rects.length) {
          const top = Math.min(...rects.map((r) => r.y));
          const bottom = Math.max(...rects.map((r) => r.y + r.h));
          const span = Math.max(1, bottom - top);
          if (span + 120 > height) {
            const taller = Math.min(1200, Math.ceil(span + 120));
            await this.cdp.send("Emulation.setDeviceMetricsOverride", {
              width, height: taller, deviceScaleFactor: fitScale(scale, width, taller), mobile: false
            }, sid).catch(() => {});
            await new Promise((r) => setTimeout(r, 350));
            rects = await this.markRects(sid, list).catch(() => []);
          }
          const top2 = rects.length ? Math.min(...rects.map((r) => r.y)) : top;
          await this.cdp.send("Runtime.evaluate", {
            expression: `window.scrollTo(0, ${Math.max(0, Math.round(top2 - 60))})`,
            returnByValue: true
          }, sid).catch(() => {});
          await new Promise((r) => setTimeout(r, 300));
        }
        for (const mark of list) {
          await this.cdp.addMarkBySelector(sid, { selector: mark.selector, n: mark.n, note: mark.note || "" }).catch(() => {});
        }
      }
      await this.cdp.send("Runtime.evaluate", {
        expression: "window.__abMarks && window.__abMarks.redraw ? (window.__abMarks.redraw(), true) : false",
        returnByValue: true
      }, sid).catch(() => {});
      await new Promise((r) => setTimeout(r, 120));
      const { data } = await this.cdp.send("Page.captureScreenshot", {
        format: "png",
        captureBeyondViewport: false,
        optimizeForSpeed: true,
      }, sid);
      const metrics = await this.cdp.send("Page.getLayoutMetrics", {}, sid).catch(() => null);
      const viewport = metrics?.cssLayoutViewport || {};
      const w = Math.round(Number(viewport.clientWidth) || width);
      const h = Math.round(Number(viewport.clientHeight) || height);
      const dir = join(homedir(), ".dsh/data/dsh-sidepanel-web/shots");
      mkdirSync(dir, { recursive: true });
      const file = join(dir, `${Date.now()}-annotated.png`);
      writeFileSync(file, Buffer.from(data, "base64"));
      return { ok: true, file, data, size: { w, h } };
    } finally {
      if (fresh) {
        await this.cdp.send("Emulation.clearDeviceMetricsOverride", {}, sid).catch(() => {});
        // reapplyDevice() trusts the per-session record; the composite just
        // overwrote the metrics, so invalidate it or a non-responsive preset is
        // silently lost.
        this._sessionState(sid).deviceKey = "";
        await this.reapplyDevice().catch(() => {});
        if (prevUrl) await this.cdp.send("Page.navigate", { url: prevUrl }, sid).catch(() => {});
      }
      if (renderCookie) await this.clearRenderCookie(sid, proxyOrigin || target, renderCookie);
    }
  }

  /** Navigate and wait for load; shared by the proxy render and renderPage. */
  async openForShot(url) {
    const page = await this.ensure();
    const sid = page.sessionId;
    try { await this.cdp.send("Page.enable", {}, sid); } catch {}
    // Local dev servers commonly use self-signed certificates. Without this,
    // Chromium returns its privacy interstitial instead of the page.
    try {
      await this.cdp.send("Security.enable", {}, sid);
      await this.cdp.send("Security.setIgnoreCertificateErrors", { ignore: true }, sid);
    } catch {}
    const nav = await this.cdp.send("Page.navigate", { url }, sid).catch((error) => ({
      errorText: String(error && error.message || error)
    }));
    if (nav && nav.errorText) throw new Error(nav.errorText);
    const deadline = Date.now() + 15000;
    while (Date.now() < deadline) {
      try {
        const r = await this.cdp.send("Runtime.evaluate", {
          expression: "document.readyState", returnByValue: true
        }, sid);
        if (r?.result?.value === "complete") break;
      } catch {}
      await new Promise((r) => setTimeout(r, 200));
    }
    await new Promise((r) => setTimeout(r, 500));
    return page;
  }

  /**
   * Check that the proxy route answers this renderer. Following the redirect
   * here gives the final URL, so the browser records the same document the
   * iframe shows. A failure falls back to the direct URL in compositeShot.
   */
  async probeRenderable(proxied, renderCookie) {
    try {
      const upstream = await fetchTarget(proxied, {
        method: "GET",
        cookie: renderCookie ? `${renderCookie.name}=${renderCookie.value}` : "",
      });
      try { upstream.stream.resume(); } catch {}
      return upstream.status >= 200 && upstream.status < 400 ? upstream.finalUrl : "";
    } catch {
      return "";
    }
  }

  async setRenderCookie(sessionId, proxied, cookie) {
    if (!cookie || !cookie.name || !cookie.value) return;
    const origin = new URL(proxied).origin;
    try { await this.cdp.send("Network.enable", {}, sessionId); } catch {}
    await this.cdp.send("Network.setCookie", {
      name: cookie.name,
      value: cookie.value,
      url: origin + "/",
      path: cookie.path || "/api/sidepanel-web/p/",
      httpOnly: true,
      secure: /^https:/i.test(origin),
      sameSite: "Lax",
    }, sessionId).catch(() => {});
  }

  async clearRenderCookie(sessionId, target, cookie) {
    try {
      const origin = new URL(target).origin;
      await this.cdp.send("Network.deleteCookies", {
        name: cookie.name,
        url: origin + "/",
        domain: new URL(target).hostname,
        path: cookie.path || "/api/sidepanel-web/p/",
      }, sessionId).catch(() => {});
    } catch {}
  }

  async goto(url) {
    const page = await this.ensure();
    try { await this.cdp.send("Page.enable", {}, page.sessionId); } catch {}
    await this.cdp.clearMarks(page.sessionId);
    await this.cdp.send("Page.navigate", { url }, page.sessionId);
    await new Promise((r) => setTimeout(r, 1200));
    let url2 = url;
    let title = "";
    try {
      const info = await this.cdp.send("Runtime.evaluate", { expression: "JSON.stringify({u:location.href,t:document.title})", returnByValue: true }, page.sessionId);
      const parsed = JSON.parse(info.result.value || "{}");
      url2 = parsed.u || url;
      title = parsed.t || "";
    } catch {}
    this.page = { ...page, url: url2, title };
    return this.page;
  }

  /**
   * Render a URL with the CDP browser and return the executed DOM plus the
   * final URL. Used by the same-origin iframe carrier: the HTML is served by
   * DSH with a <base> and an annotation overlay injected, so the page renders
   * natively in the sidebar while remaining scriptable.
   */
  async renderPage(url) {
    const page = await this.ensure();
    try { await this.cdp.send("Page.enable", {}, page.sessionId); } catch {}
    // Local dev servers commonly use self-signed certificates. Without this,
    // Chromium returns its privacy interstitial instead of the page, and the
    // "proceed" link is a browser UI action that cannot work in the iframe.
    try {
      await this.cdp.send("Security.enable", {}, page.sessionId);
      await this.cdp.send("Security.setIgnoreCertificateErrors", { ignore: true }, page.sessionId);
    } catch {}
    await this.cdp.send("Page.navigate", { url }, page.sessionId);
    const deadline = Date.now() + 15000;
    while (Date.now() < deadline) {
      try {
        const r = await this.cdp.send("Runtime.evaluate", { expression: "document.readyState", returnByValue: true }, page.sessionId);
        if (r?.result?.value === "complete") break;
      } catch {}
      await new Promise((r) => setTimeout(r, 200));
    }
    await new Promise((r) => setTimeout(r, 500));
    let html = "";
    let finalUrl = url;
    try {
      const h = await this.cdp.send("Runtime.evaluate", { expression: "document.documentElement.outerHTML", returnByValue: true }, page.sessionId);
      html = h?.result?.value || "";
      const l = await this.cdp.send("Runtime.evaluate", { expression: "location.href", returnByValue: true }, page.sessionId);
      finalUrl = l?.result?.value || url;
    } catch {}
    this.page = { ...page, url: finalUrl };
    return { html, finalUrl };
  }

  /**
   * 开启 screencast：Chrome 只在画面变化时推帧，省掉每帧 53ms 的整帧截图。
   * 注意必须 Page.bringToFront —— 后台标签不合成，推 0 帧（实测）。
   */
  /** 多 watcher 引用计数：最后一个断开才真正停推流。 */
  async acquireStream(opts) {
    this._watchers = (this._watchers || 0) + 1;
    if (this._watchers === 1) await this.startStream(opts);
    return this._watchers;
  }

  async releaseStream() {
    this._watchers = Math.max(0, (this._watchers || 0) - 1);
    if (this._watchers === 0) await this.stopStream();
    return this._watchers;
  }

  get watchers() { return this._watchers || 0; }

  async startStream(opts = {}) {
    const { fps = 30, quality = 80, maxWidth = 1920 } = opts || {};
    const page = await this.ensure();
    if (this._streaming && this._streamPageId === page.targetId && this._streamSessionId === page.sessionId) return { ok: true, already: true };
    await this.stopStream();
    // stopStream() bumped the generation; a release or a tab switch that lands
    // while Chrome is arming the cast bumps it again and cancels this start.
    const generation = this._streamGen;
    if (!this._watchers) return { ok: false, cancelled: true };
    try {
      await this.cdp.send("Page.enable", {}, page.sessionId);
      await this.cdp.send("Page.bringToFront", {}, page.sessionId).catch(() => {});
    } catch {}
    const minGap = Math.max(16, Math.round(1000 / Math.max(1, fps)));
    let lastAt = 0;
    const t = this._t(); // the screencast callback runs outside run(): bind it to this tab
    t._latestFrame = null;
    t._frameSeq = 0;
    t._offFrame = this.cdp.on("Page.screencastFrame", (params, sessionId) => {
      if (sessionId !== page.sessionId) return;
      // 背压：立刻 ack 让 Chrome 继续画，但我们只在间隔够时替换“最新帧”（旧帧直接丢）
      this.cdp.send("Page.screencastFrameAck", { sessionId: params.sessionId }, page.sessionId).catch(() => {});
      const now = Date.now();
      if (now - lastAt < minGap) return;
      lastAt = now;
      t._latestFrame = params.data;
      t._frameSeq += 1;
      for (const fn of t._frameWaiters || []) { try { fn(params.data); } catch {} }
    });
    await this.cdp.send("Page.startScreencast", {
      format: "jpeg",
      quality,
      maxWidth,
      maxHeight: 4000,
      everyNthFrame: 1
    }, page.sessionId);
    if (this._streamGen !== generation || !this._watchers) {
      // Released or switched while Chrome was arming the cast: undo it, or the
      // browser keeps encoding frames nobody reads.
      try { t._offFrame && t._offFrame(); } catch {}
      t._offFrame = null;
      await this.cdp.send("Page.stopScreencast", {}, page.sessionId).catch(() => {});
      return { ok: false, cancelled: true };
    }
    this._streaming = true;
    this._streamOpts = { fps, quality, maxWidth };
    this._streamPageId = page.targetId;
    this._streamSessionId = page.sessionId;
    this._streamTab = t;
    return { ok: true };
  }

  async stopStream() {
    // Invalidate an in-flight startStream, then stop the session that is really
    // casting. this.page may already point at a tab that was never streamed
    // (tab switch), which used to leave the old target encoding frames.
    this._streamGen = (this._streamGen || 0) + 1;
    const sid = this._streamSessionId;
    const t = this._streamTab;
    try { this._offFrame && this._offFrame(); } catch {}
    this._offFrame = null;
    this._streaming = false;
    this._latestFrame = null;
    this._streamOpts = null;
    this._streamPageId = "";
    this._streamSessionId = "";
    this._streamTab = null;
    if (t) t._latestFrame = null;
    if (sid && this.cdp) { try { await this.cdp.send("Page.stopScreencast", {}, sid); } catch {} }
  }

  /** SSE 订阅：新帧到了就回调。 */
  onFrame(fn) {
    const t = this._t(); // unsubscribe runs outside run(): bind to this tab
    t._frameWaiters.push(fn);
    return () => { t._frameWaiters = t._frameWaiters.filter((f) => f !== fn); };
  }

  get frame() { return this._latestFrame; }

  /** 当前页面 host 当天已有多少条标注（用来续编号，避免刷新后从 1 重新开始）。 */
  annotationCount() {
    try {
      const page = this.page;
      let host = "page";
      try { host = new URL(page?.url || "").host || "page"; } catch {}
      const day = new Date().toISOString().slice(0, 10);
      const file = join(homedir(), ".dsh/data/dsh-sidepanel-web/annotations", `${day}-${host.replace(/[^a-z0-9.-]/gi, "_")}.json`);
      if (!existsSync(file)) return 0;
      const doc = JSON.parse(readFileSync(file, "utf8"));
      return Array.isArray(doc.annotations) ? doc.annotations.length : 0;
    } catch {
      return 0;
    }
  }

  /**
   * 把一条标注落成 JSON 文件（输入框里只放一行摘要 + 文件路径，模型读结构化文件更准）。
   * 目录：~/.dsh/data/dsh-sidepanel-web/annotations/，按 日期-host 分文件，追加写。
   */
  async appendAnnotation({ element, note = "", n = 1 }) {
    const dir = join(homedir(), ".dsh/data/dsh-sidepanel-web/annotations");
    mkdirSync(dir, { recursive: true });
    let host = "page";
    try { host = new URL(element?.page?.url || "").host || "page"; } catch {}
    const day = new Date().toISOString().slice(0, 10);
    const file = join(dir, `${day}-${host.replace(/[^a-z0-9.-]/gi, "_")}.json`);
    let doc = { file, host, page: element?.page || null, annotations: [] };
    if (existsSync(file)) {
      try { doc = { ...doc, ...JSON.parse(readFileSync(file, "utf8")) }; } catch {}
    }
    doc.annotations = Array.isArray(doc.annotations) ? doc.annotations : [];
    // Number across sessions: the panel restarts its pick counter at 1 on
    // reload, so a fresh Insert must not reuse an n that today's file already
    // holds (the detail pointer is `file#n`).
    const used = new Set(doc.annotations.map((item) => Number(item && item.n)).filter((v) => v > 0));
    let useN = Number(n) || 1;
    while (used.has(useN)) useN += 1;
    doc.annotations.push({
      n: useN,
      note,
      at: new Date().toISOString(),
      element: {
        tag: element?.tag,
        id: element?.id,
        testId: element?.testId || "",
        abId: element?.abId || "",
        selector: element?.selector,
        classes: element?.classes,
        role: element?.role,
        ariaLabel: element?.ariaLabel,
        attrs: element?.attrs,
        text: element?.text,
        context: element?.context,
        parents: element?.parents,
        html: element?.html,
        rect: element?.rect,
        viewport: element?.viewport,
        styles: element?.styles,
        framework: element?.framework,
        page: element?.page
      }
    });
    writeFileSync(file, JSON.stringify(doc, null, 2), "utf8");
    // 保留 7 天，避免目录无限长
    try {
      const keep = Date.now() - 7 * 24 * 3600 * 1000;
      for (const name of readdirSync(dir)) {
        if (!name.endsWith(".json")) continue;
        const p2 = join(dir, name);
        try { if (statSync(p2).mtimeMs < keep) unlinkSync(p2); } catch {}
      }
    } catch {}
    return { ok: true, file, count: doc.annotations.length, n: useN };
  }

  /** 取消一条页面标注（按编号）；不传编号则撤销最后一条。 */
  async removeMark(n) {
    try {
      const page = await this.ensure();
      const expr = n == null || n === ""
        ? "(window.__abMarks ? window.__abMarks.removeLast() : 0)"
        : `(window.__abMarks ? window.__abMarks.remove(${Number(n)}) : 0)`;
      const res = await this.cdp.send("Runtime.evaluate", { expression: expr, returnByValue: true }, page.sessionId);
      return { ok: true, remaining: (res && res.result && res.result.value) || 0 };
    } catch (error) {
      return { ok: false, error: String(error?.message || error) };
    }
  }

  /** 在坐标处留一条持久标注（页面内绘制，滚动/重排后仍贴住元素）。 */
  async addMark({ x, y, n, note }) {
    const page = await this.ensure();
    // 编号避撞：页面已有钉子时，取 max(n)+1，避免出现两个「1」
    let useN = Number(n) || 0;
    try {
      const cur = await this.cdp.send("Runtime.evaluate", {
        expression: "(window.__abMarks && window.__abMarks.maxN) ? window.__abMarks.maxN() : 0",
        returnByValue: true
      }, page.sessionId);
      const maxN = Number((cur && cur.result && cur.result.value) || 0);
      if (!useN || useN <= maxN) useN = maxN + 1;
    } catch {}
    const out = await this.cdp.addMark(page.sessionId, { x: Number(x), y: Number(y), n: useN, note: note || "" });
    return { ok: !!out.ok, ...out, n: useN };
  }

  async clearMarks() {
    try {
      const page = await this.ensure();
      await this.cdp.clearMarks(page.sessionId);
    } catch {}
    return { ok: true };
  }

  /**
   * 直接操作页面：点击 / 双击 / 右键 / 拖拽 / 滚轮 / 按键 / 文本，全部转发成 CDP Input。
   * 关键点：按键必须带 windowsVirtualKeyCode，否则 Chrome 会忽略（Backspace/Delete 删不掉就是这个原因）。
   */
  async input({ kind, x = 0, y = 0, toX = 0, toY = 0, deltaX = 0, deltaY = 0,
                key = "", code = "", text = "", button = "left", buttons = 0, modifiers = 0, clickCount = 1 } = {}) {
    const page = await this.ensure();
    const sid = page.sessionId;
    const px = Math.round(Number(x) || 0);
    const py = Math.round(Number(y) || 0);
    const VK = {
      Backspace: 8, Tab: 9, Enter: 13, Escape: 27, Delete: 46,
      ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40,
      Home: 36, End: 35, PageUp: 33, PageDown: 34, " ": 32
    };
    const mouse = (type, mx, my, extra = {}) =>
      this.cdp.send("Input.dispatchMouseEvent", { type, x: mx, y: my, modifiers, ...extra }, sid);
    try {
      if (kind === "move") {
        const held = Number(buttons) || 0; // 按住时的移动才是真拖拽
        await mouse("mouseMoved", px, py, held ? { button, buttons: held } : {});
      } else if (kind === "down" || kind === "up") {
        // 真实按下/松开：按住验证、滑块拼图需要
        const down = kind === "down";
        const mask = { left: 1, right: 2, middle: 4 }[button] || 1;
        await mouse(down ? "mousePressed" : "mouseReleased", px, py,
          { button, buttons: down ? (Number(buttons) || mask) : 0, clickCount: Math.max(1, Number(clickCount) || 1) });
        if (!down && button === "left") {
          this.absorbNewTabs(page.targetId, 1100).then((r) => {
            if (r && r.absorbed) this.page = { ...this.page, url: r.navigatedTo || this.page.url };
          }).catch(() => {});
        }
      } else if (kind === "click" || kind === "dblclick" || kind === "rightclick") {
        const btn = kind === "rightclick" ? "right" : button;
        const count = kind === "dblclick" ? 2 : Math.max(1, Number(clickCount) || 1);
        await mouse("mouseMoved", px, py);
        await mouse("mousePressed", px, py, { button: btn, buttons: btn === "right" ? 2 : 1, clickCount: count });
        await mouse("mouseReleased", px, py, { button: btn, buttons: 0, clickCount: count });
        // 页面若绕过垫片开了新标签，并回当前页并关掉（不等到前端发现）
        if (kind === "click") {
          this.absorbNewTabs(page.targetId, 1100).then((r) => {
            if (r && r.absorbed) this.page = { ...this.page, url: r.navigatedTo || this.page.url };
          }).catch(() => {});
        }
      } else if (kind === "drag") {
        const sx = px, sy = py, ex = Math.round(Number(toX) || 0), ey = Math.round(Number(toY) || 0);
        await mouse("mouseMoved", sx, sy);
        await mouse("mousePressed", sx, sy, { button: "left", buttons: 1, clickCount: 1 });
        const steps = 8;
        for (let i = 1; i <= steps; i++) {
          await mouse("mouseMoved", Math.round(sx + ((ex - sx) * i) / steps), Math.round(sy + ((ey - sy) * i) / steps), { button: "left", buttons: 1 });
        }
        await mouse("mouseReleased", ex, ey, { button: "left", buttons: 0, clickCount: 1 });
      } else if (kind === "wheel") {
        await mouse("mouseWheel", px, py, { deltaX: Number(deltaX) || 0, deltaY: Number(deltaY) || 0 });
      } else if (kind === "text" && text) {
        await this.cdp.send("Input.insertText", { text: String(text).slice(0, 500) }, sid);
      } else if (kind === "key" && key) {
        const vk = VK[key] || 0;
        const base = { key, code: code || key, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, modifiers };
        const isEnter = key === "Enter";
        await this.cdp.send("Input.dispatchKeyEvent", {
          type: vk ? "rawKeyDown" : "keyDown",
          ...base,
          ...(isEnter ? { text: "\r", unmodifiedText: "\r" } : {})
        }, sid);
        await this.cdp.send("Input.dispatchKeyEvent", { type: "keyUp", ...base }, sid);
      } else {
        return { ok: false, error: "Unknown input kind: " + kind };
      }
      return { ok: true };
    } catch (error) {
      return { ok: false, error: String(error?.message || error) };
    }
  }

  /**
   * 冻结/解冻页面动效（借鉴 stagewise / react-grab 的 page freeze）：
   * 标注时元素在跑动画会导致高亮与点击错位，先暂停动画、禁用过渡。
   */
  async freeze(on) {
    const page = await this.ensure();
    const sid = page.sessionId;
    const css = '*{animation-play-state:paused !important;transition:none !important;caret-color:transparent !important}';
    const expr = on
      ? `(() => { if (!document.getElementById('__ab-freeze')) { const st=document.createElement('style'); st.id='__ab-freeze'; st.textContent=${JSON.stringify(css)}; document.documentElement.appendChild(st);} return 'frozen'; })()`
      : `(() => { const el=document.getElementById('__ab-freeze'); if (el) el.remove(); return 'thawed'; })()`;
    const res = await this.cdp.send("Runtime.evaluate", { expression: expr, returnByValue: true }, sid);
    return { ok: true, state: (res && res.result && res.result.value) || "" };
  }

  /**
   * 元素裁图：按元素 bounding box 用 captureScreenshot 的 clip 截一张 PNG 落盘。
   * 视觉类改动时，模型能直接“看到”要改的东西长什么样。
   */
  async crop({ x, y, n = 0, selector = "", scale = 2 }) {
    const page = await this.ensure();
    let el;
    if (selector) {
      const expr = `(() => {
        var node = document.querySelector(${JSON.stringify(selector)});
        if (!node) return "";
        var r = node.getBoundingClientRect();
        return JSON.stringify({ tag: node.tagName.toLowerCase(), rect: { x: r.x, y: r.y, w: r.width, h: r.height }, viewport: { w: innerWidth, h: innerHeight } });
      })()`;
      const res = await this.cdp.send("Runtime.evaluate", { expression: expr, returnByValue: true }, page.sessionId);
      el = JSON.parse(res.result.value || "null");
      if (!el) throw new Error("Element not found: " + selector);
    } else {
      el = await this.cdp.elementAt(page.sessionId, Number(x), Number(y));
    }
    const r = el.rect || {};
    const vw = el.viewport?.w || 1280;
    const vh = el.viewport?.h || 800;
    const left = Math.max(0, Math.min(r.x, vw - 1));
    const top = Math.max(0, Math.min(r.y, vh - 1));
    const width = Math.max(8, Math.min(r.w || 8, vw - left));
    const height = Math.max(8, Math.min(r.h || 8, vh - top));
    const { data } = await this.cdp.send("Page.captureScreenshot", {
      format: "png",
      clip: { x: left, y: top, width, height, scale: fitScale(scale, width, height) },
      captureBeyondViewport: false,
      optimizeForSpeed: true
    }, page.sessionId);
    const dir = join(homedir(), ".dsh/data/dsh-sidepanel-web/crops");
    mkdirSync(dir, { recursive: true });
    const file = join(dir, `${Date.now()}-${Math.max(1, parseInt(n, 10) || 1)}-${String(el.tag || "el").toLowerCase().replace(/[^a-z0-9-]/g, "") || "el"}.png`);
    writeFileSync(file, Buffer.from(data, "base64"));
    return { ok: true, file, data, size: { w: Math.round(width), h: Math.round(height) }, tag: el.tag };
  }

  /** 读当前页面里被选中的文字（拖拽选中后调用）。 */
  async readSelection() {
    const page = await this.ensure();
    const expr = `(() => {
      var sel = window.getSelection();
      if (!sel || sel.isCollapsed) return JSON.stringify({ ok: false, text: "" });
      var text = String(sel.toString() || "").trim();
      if (!text) return JSON.stringify({ ok: false, text: "" });
      var node = sel.anchorNode;
      var el = node && node.nodeType === 3 ? node.parentElement : node;
      while (el && el.nodeType !== 1) el = el.parentElement;
      if (!el) return JSON.stringify({ ok: true, text: text });
      var r = el.getBoundingClientRect();
      var pick = function (a, n) { return a ? String(a).trim().slice(0, n) : ""; };
      var testId = el.getAttribute("data-testid") || "";
      if (!el.getAttribute("data-ab-id")) el.setAttribute("data-ab-id", "ab-" + Math.random().toString(36).slice(2, 9));
      var cls = typeof el.className === "string" ? el.className : "";
      return JSON.stringify({
        ok: true,
        text: text.slice(0, 500),
        element: {
          tag: el.tagName.toLowerCase(), id: el.id || "", classes: pick(cls, 120),
          testId: testId, abId: el.getAttribute("data-ab-id"),
          selector: '[data-ab-id="' + el.getAttribute("data-ab-id") + '"]',
          text: pick(el.innerText, 120),
          rect: { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) },
          page: { url: location.href, title: document.title, route: location.pathname + location.search }
        }
      });
    })()`;
    const res = await this.cdp.send("Runtime.evaluate", { expression: expr, returnByValue: true }, page.sessionId);
    const value = res && res.result && res.result.value;
    return value ? JSON.parse(value) : { ok: false, text: "" };
  }

  /** 标签页：列表 / 新建 / 切换 / 关闭。 */
  async tabs(action = "list", targetId = "") {
    if (action === "new") {
      const page = await this._newPage(this.homeUrl());
      this.page = page;
      await new Promise((r) => setTimeout(r, 900));
      await this.reapplyDevice({ reload: true }).catch(() => {});
      await this.restartStreamIfActive();
      this.savePageState();
      return { ok: true, tabs: await this.tabList(), active: page.targetId };
    }
    const own = this._t()._owned ||= new Set();
    if ((action === "activate" || action === "close") && targetId && !own.has(targetId)) return { ok: false, error: "Not one of this conversation's tabs.", tabs: await this.tabList(), active: this.page?.targetId || "" };
    if (action === "activate" && targetId) {
      await this.cdp.send("Target.activateTarget", { targetId }).catch(() => {});
      const attached = await this.cdp.attachTarget(targetId);
      const cur = (await this.cdp.listPages()).find((p) => p.targetId === targetId);
      this.page = { ...attached, url: cur?.url || "", title: cur?.title || "" };
      await this.reapplyDevice().catch(() => {});
      await this.restartStreamIfActive();
      this.savePageState();
      return { ok: true, tabs: await this.tabList(), active: targetId };
    }
    if (action === "close" && targetId) {
      await this.cdp.send("Target.closeTarget", { targetId }).catch(() => {});
      await new Promise((r) => setTimeout(r, 500));
      own.delete(targetId);
      const pages = (await this.cdp.listPages()).filter((p) => own.has(p.targetId));
      const next = pages[0] || null;
      if (next && this.page?.targetId === targetId) {
        const attached = await this.cdp.attachTarget(next.targetId);
        this.page = { ...attached, url: next.url, title: next.title };
      } else if (!next) {
        this.page = await this._newPage(this.homeUrl());
      }
      await this.restartStreamIfActive();
      return { ok: true, tabs: await this.tabList(), active: this.page?.targetId || "" };
    }
    return { ok: true, tabs: await this.tabList(), active: this.page?.targetId || "" };
  }

  /** 页面换了就重启推流，保证画面跟当前页一致（不能只靠前端重连）。 */
  async restartStreamIfActive() {
    if (!this._streaming) return;
    const opts = this._streamOpts || {};
    await this.stopStream();
    await this.startStream(opts);
  }

  async tabList() {
    try {
      const own = this._t()._owned || new Set();
      const pages = (await this.cdp.listPages()).filter((p) => own.has(p.targetId));
      return pages.map((p) => ({
        targetId: p.targetId,
        url: p.url,
        title: p.title || p.url,
        active: this.page ? p.targetId === this.page.targetId : false
      }));
    } catch {
      return [];
    }
  }

  /** DevTools 式高亮：白框 + 元素浮层，和点选共用穿透规则（跳过全屏遮罩）。 */
  async hover(x, y) {
    const page = await this.ensure();
    const out = await this.cdp.highlightAt(page.sessionId, Number(x), Number(y));
    return { ok: true, ...out };
  }

  async hideHover() {
    try {
      const page = await this.ensure();
      await this.cdp.hideHighlight(page.sessionId);
    } catch {}
    return { ok: true };
  }

  /**
   * Resolved human-mode profile for the current config. `humanMode` defaults to
   * true; `locale`, `timezone` and `ua` are panel overrides (see
   * lib/settings.js), and the Chrome version comes from the browser itself, so
   * the UA and the client hints always describe the build that is running.
   */
  humanProfile() {
    const cfg = this.getConfig() || {};
    const keepPlatform = !this.launched;
    const profile = humanProfileFor({
      version: this._browserVersion,
      platform: process.platform,
      locale: typeof cfg.locale === "string" && cfg.locale.trim() ? cfg.locale : "",
      timezone: typeof cfg.timezone === "string" ? cfg.timezone : "",
      userAgent: typeof cfg.ua === "string" ? cfg.ua : "",
      headless: cfg.headless !== false,
      // A browser the plugin did not launch already reports its real platform
      // and its real client hints; overwriting them with the host's would be the
      // mismatch we are trying to avoid.
      keepPlatform,
      // ...and its real UA is the only honest source for the UA: inventing one
      // from process.platform would contradict navigator.platform on a remote OS.
      realUserAgent: keepPlatform ? this._browserUserAgent : ""
    });
    return { ...profile, enabled: cfg.humanMode !== false };
  }

  /** Compact summary the panel reads from status/info. */
  humanState() {
    const profile = this.humanProfile();
    return {
      enabled: profile.enabled,
      locale: profile.locale,
      timezone: profile.timezone,
      userAgent: profile.userAgent,
      acceptLanguage: profile.acceptLanguage,
      version: profile.version,
      platform: profile.platform,
      keepPlatform: profile.keepPlatform,
      overridesUserAgent: !!profile.enabled && !!profile.userAgentOverride,
      uaRejected: profile.uaRejected
    };
  }

  /**
   * Chrome's own version and UA, read once per connection (Browser.getVersion).
   * The UA matters when the endpoint is a browser we did not launch: it is the
   * only honest statement about the machine it runs on (it may be another OS).
   */
  async browserInfo() {
    if (this._versionProbed || !this.cdp) return { version: this._browserVersion, userAgent: this._browserUserAgent };
    this._versionProbed = true;
    try {
      const info = await this.cdp.send("Browser.getVersion");
      const match = String((info && info.product) || "").match(/(\d+\.\d+\.\d+\.\d+)/);
      if (match) this._browserVersion = match[1];
      if (info && typeof info.userAgent === "string") this._browserUserAgent = info.userAgent;
    } catch {}
    return { version: this._browserVersion, userAgent: this._browserUserAgent };
  }

  /**
   * Per-CDP-session override bookkeeping. The overrides live on the CDP session,
   * not on the browser, so two pages can carry different profiles, and we have
   * to remember what was installed to reinstall (or undo) it later.
   */
  _sessionState(sid) {
    let state = this._sessions.get(sid);
    if (!state) this._sessions.set(sid, (state = { humanKey: "", deviceKey: "", deviceUa: false, scriptIds: [] }));
    return state;
  }

  /** Forget one session (its target was closed or replaced). */
  forgetSession(sid) {
    if (sid) this._sessions.delete(sid);
    return true;
  }

  /** The device preset active on the current page, if it is not "responsive". */
  _deviceSpec() {
    const d = this.device || {};
    if (!d.preset || d.preset === "responsive" || d.fit) return null;
    return d;
  }

  /** A device preset with its own UA owns the profile of its session. */
  _deviceUaFor(sid) {
    const d = this._deviceSpec();
    if (!d || !d.ua) return null;
    return this._sessionState(sid).deviceUa ? d : null;
  }

  /**
   * Human profile first, device preset last, on one session. That is the whole
   * order: the device preset wins when it carries a UA (it is the explicit
   * choice of whoever picked it), human mode steps aside meanwhile, and going
   * back to "responsive" reinstalls the human profile on the same session.
   */
  async applyProfiles(sessionId, { reload = false } = {}) {
    const sid = sessionId || (this.page && this.page.sessionId) || "";
    if (!sid || !this.cdp) return { ok: false, error: "no page" };
    const human = await this.ensureHuman(sid);
    const device = await this._installDevice(sid, { reload });
    return { ok: !!(human.ok && device.ok), human, device };
  }

  /**
   * Install (or refresh) the human profile on one CDP session: UA + client
   * hints, Accept-Language, locale, time zone and navigator.webdriver === false.
   * Idempotent per session — the key covers every value that would change the
   * payload — and it stores the webdriver scriptId so a reinstall removes the
   * previous script instead of stacking a second one.
   */
  async ensureHuman(sessionId) {
    const sid = sessionId || (this.page && this.page.sessionId) || "";
    if (!sid) return { ok: false, error: "no page" };
    if (!this.cdp) return { ok: false, error: "no cdp" };
    const state = this._sessionState(sid);
    const profile = this.humanProfile();
    if (!profile.enabled) {
      // Undo once. This runs on every status poll, so once nothing is installed a
      // second pass must cost zero CDP round trips.
      if (!state.humanKey && !state.scriptIds.length) return { ok: true, enabled: false, removed: 0 };
      // 关掉人类模式时把覆盖和脚本一起撤掉，不留假 UA、也不留残留补丁。
      const removed = await removeHumanScripts(this.cdp, sid, state.scriptIds);
      await this.cdp.send("Emulation.setUserAgentOverride", { userAgent: "" }, sid).catch(() => {});
      await this.cdp.send("Network.setUserAgentOverride", { userAgent: "" }, sid).catch(() => {});
      state.humanKey = "";
      state.scriptIds = [];
      return { ok: true, enabled: false, removed: removed.length };
    }
    const device = this._deviceUaFor(sid);
    if (device) {
      // A device preset with its own UA is installed: nothing to redo here. The
      // record still holds the scriptIds, so turning human mode off can remove them.
      return { ok: true, enabled: true, skipped: true, reason: "device-ua", preset: device.preset };
    }
    await this.browserInfo();
    const resolved = this.humanProfile(); // the version and the real UA may have just arrived
    const key = [
      resolved.locale,
      resolved.timezone,
      resolved.userAgentOverride || "no-ua-override",
      resolved.platform,
      resolved.keepPlatform ? "keep" : "own"
    ].join("|");
    if (state.humanKey === key) return { ok: true, enabled: true, skipped: true, profile: resolved };
    const applied = await applyHumanProfile(this.cdp, sid, { ...resolved, removeScriptIds: state.scriptIds });
    if (applied.ok) {
      state.humanKey = key;
      state.scriptIds = applied.scriptIds;
    }
    return {
      ok: applied.ok,
      enabled: true,
      profile: resolved,
      applied: applied.applied,
      failed: applied.failed,
      removed: applied.removed,
      scriptIds: applied.scriptIds
    };
  }

  /**
   * Device emulation. `preset` is one of DEVICE_PRESETS; "responsive" removes
   * every override so the viewport follows the panel again (`setViewport`).
   * The override lives on the CDP session, so it is reapplied whenever we attach
   * a new page (see applyProfiles()).
   */
  async setDevice(preset, { reload = true } = {}) {
    const key = String(preset || "").trim() || "responsive";
    const spec = DEVICE_PRESETS[key];
    if (!spec) return { ok: false, error: `Unknown device preset: ${key}` };
    const previous = this.deviceState().preset;
    this.device = { ...spec, preset: key };
    // Back to "the viewport follows the panel": the device installer clears
    // metrics/touch, drops a device UA and reinstalls the human profile.
    if (spec.fit) {
      try {
        const page = await this.ensure();
        const out = await this._installDevice(page.sessionId, { reload: previous !== "responsive" });
        return { ok: out.ok, device: this.deviceState(), error: out.error };
      } catch (error) {
        return { ok: false, error: String(error?.message || error), device: this.deviceState() };
      }
    }
    return this.reapplyDevice({ reload });
  }

  deviceState() {
    const d = this.device || {};
    return {
      preset: d.preset || "responsive",
      label: d.label || "",
      width: d.width || 0,
      height: d.height || 0,
      dpr: d.dpr || 1,
      mobile: !!d.mobile,
      touch: !!d.touch
    };
  }

  /**
   * Device preset on one session. It runs after the human profile so its UA can
   * win, and while it carries a UA the client hints are derived from that same
   * UA (Android) or cleared (iPhone/iPad Safari) — desktop hints behind a phone
   * UA are exactly the mismatch anti-bot checks look for.
   */
  async _installDevice(sid, { reload = false } = {}) {
    const state = this._sessionState(sid);
    const d = this.device || {};
    if (d.preset === "responsive" || d.fit) {
      // Only touch the session if a preset was actually installed on it: this
      // runs on every ensure()/status poll and must stay a no-op otherwise.
      const hadDevice = !!state.deviceKey;
      const hadDeviceUa = !!state.deviceUa;
      if (hadDevice) {
        await this.cdp.send("Emulation.clearDeviceMetricsOverride", {}, sid).catch(() => {});
        await this.cdp.send("Emulation.setTouchEmulationEnabled", { enabled: false }, sid).catch(() => {});
      }
      state.deviceKey = "";
      state.deviceUa = false;
      if (hadDeviceUa) {
        // Drop the device UA from the page layer, then let the human profile own
        // the session again (its key is reset so it really reinstalls).
        await this.cdp.send("Emulation.setUserAgentOverride", { userAgent: "" }, sid).catch(() => {});
        state.humanKey = "";
        await this.ensureHuman(sid);
      }
      if (reload && (hadDevice || hadDeviceUa)) {
        // The page was laid out for a phone/tablet: give it one reload so the
        // cleared metrics and the human UA actually take effect.
        await this.cdp.send("Page.enable", {}, sid).catch(() => {});
        await this.cdp.send("Page.reload", {}, sid).catch(() => {});
        await new Promise((r) => setTimeout(r, 700));
      }
      return { ok: true, device: this.deviceState() };
    }
    if (!reload && state.deviceKey === d.preset) return { ok: true, skipped: true, device: this.deviceState() };
    try {
      await this.cdp.send("Emulation.setDeviceMetricsOverride", {
        width: d.width,
        height: d.height,
        deviceScaleFactor: d.dpr || 1,
        mobile: !!d.mobile,
        screenOrientation: { type: d.width > d.height ? "landscapePrimary" : "portraitPrimary", angle: 0 }
      }, sid);
      await this.cdp.send("Emulation.setTouchEmulationEnabled", { enabled: !!d.touch, maxTouchPoints: 5 }, sid);
      if (d.ua) {
        await this.cdp.send("Emulation.setUserAgentOverride", {
          userAgent: d.ua,
          platform: d.platform || ""
        }, sid);
        await this.cdp.send("Network.setUserAgentOverride", {
          userAgent: d.ua,
          acceptLanguage: this.humanProfile().acceptLanguage,
          platform: d.platform || "",
          userAgentMetadata: userAgentMetadata(d.ua)
        }, sid);
        state.deviceUa = true;
        state.humanKey = "";
      } else {
        state.deviceUa = false;
        await this.ensureHuman(sid);
      }
      state.deviceKey = d.preset;
      // Touch capability is only visible to the page after a reload (measured),
      // and mobile sites pick their layout from the UA on the first request.
      if (reload) {
        await this.cdp.send("Page.enable", {}, sid).catch(() => {});
        await this.cdp.send("Page.reload", {}, sid).catch(() => {});
        await new Promise((r) => setTimeout(r, 900));
      }
      return { ok: true, device: this.deviceState() };
    } catch (error) {
      return { ok: false, error: String(error?.message || error) };
    }
  }

  /**
   * Reinstall both layers on the current page. Public entry point for /status,
   * tab switches and the composite renderer (both keep calling this name).
   */
  async reapplyDevice({ reload = false } = {}) {
    if (!this.cdp || !this.page) return { ok: false, error: "no page" };
    const out = await this.applyProfiles(this.page.sessionId, { reload });
    return { ok: out.ok, device: this.deviceState(), human: out.human, error: out.device && out.device.error };
  }

  /** Backwards-compatible boolean switch: on → iPhone preset, off → responsive. */
  async setMobile(on) {
    const out = await this.setDevice(on ? "mobile" : "responsive");
    return { ...out, mobile: !!on };
  }

  /**
   * 同标签导航垫片：把 target=_blank / window.open 改成当前页跳转。
   * 用 Page.addScriptToEvaluateOnNewDocument 保证每次新文档都先装上，不等页面脚本。
   */
  async applySameTab(page) {
    const p = page || await this.ensure();
    const sid = p.sessionId;
    const shim = `(() => {
      if (window.__abSameTab) return 'ready';
      window.__abSameTab = true;
      document.addEventListener('click', function (e) {
        var a = e.target && e.target.closest ? e.target.closest('a[target="_blank"], a[target=_blank]') : null;
        if (!a || !a.href) return;
        e.preventDefault();
        e.stopPropagation();
        location.assign(a.href);
      }, true);
      document.addEventListener('submit', function (e) {
        var f = e.target;
        if (f && (f.target === '_blank' || f.target === '_new')) { f.target = '_self'; }
      }, true);
      try {
        window.open = function (url) { if (url) location.assign(String(url)); return null; };
      } catch (err) {}
      return 'installed';
    })()`;
    try {
      if (this._sameTabFor !== sid) {
        await this.cdp.send("Page.enable", {}, sid).catch(() => {});
        await this.cdp.send("Page.addScriptToEvaluateOnNewDocument", { source: shim }, sid).catch(() => {});
        this._sameTabFor = sid;
      }
      await this.cdp.send("Runtime.evaluate", { expression: shim, returnByValue: true }, sid).catch(() => {});
      return true;
    } catch {
      return false;
    }
  }

  /**
   * 兜底：点击/跳转后若冒出新的 target（页面绕过了垫片），把它并回当前页并关掉。
   */
  async absorbNewTabs(knownTargetId, waitMs = 1200) {
    await new Promise((r) => setTimeout(r, waitMs));
    try {
      const pages = await this.cdp.listPages();
      const owned = new Set([...this._tabs.values()].flatMap((t) => [t.page?.targetId, ...(t._owned || [])]));
      const extra = pages.filter((p) => p.targetId !== knownTargetId && !owned.has(p.targetId));
      if (!extra.length) return { absorbed: 0 };
      const mine = pages.find((p) => p.targetId === knownTargetId);
      let url = extra[0].url;
      if (!url || url === "about:blank") url = "";
      for (const p of extra) {
        try { await this.cdp.send("Target.closeTarget", { targetId: p.targetId }); } catch {}
      }
      if (url && mine) {
        await this.cdp.send("Page.navigate", { url }, mine.sessionId).catch(() => {});
        await new Promise((r) => setTimeout(r, 800));
        this.page = { ...this.page, url, title: this.page?.title || "" };
      }
      return { absorbed: extra.length, navigatedTo: url };
    } catch {
      return { absorbed: 0 };
    }
  }

  /** 把远端页面视口设成面板实际尺寸（避免 1280 宽的桌面页在窄侧栏里缩成一条黑边）。 */
  async setViewport(width, height, dpr = 1) {
    // A pinned device preset owns the viewport: the panel resizing must not
    // silently turn "iPhone 390×844" into "whatever the sidebar is now".
    if (this.device && this.device.preset && this.device.preset !== "responsive") {
      return { ok: true, skipped: "device", device: this.deviceState() };
    }
    const page = await this.ensure();
    const w = Math.round(Number(width));
    const h = Math.round(Number(height));
    if (!(w >= 240 && w <= 4000 && h >= 240 && h <= 4000)) return { ok: false, error: "Viewport size out of range (240-4000 px)." };
    await this.cdp.send("Emulation.setDeviceMetricsOverride", {
      width: w,
      height: h,
      // 固定 1x：dpr=2 会让每帧截图像素翻 4 倍，1.2s 一帧直接卡死面板；1x 已经够看清
      deviceScaleFactor: 1,
      mobile: false
    }, page.sessionId);
    return { ok: true, width: w, height: h };
  }

  async clearViewport() {
    try {
      const page = await this.ensure();
      await this.cdp.send("Emulation.clearDeviceMetricsOverride", {}, page.sessionId);
    } catch {}
  }

  /** 历史前进/后退/刷新（走 CDP，不是假按钮）。 */
  /** 历史前进/后退/刷新。双通道：navigateToHistoryEntry，失效再退回页面内 history.back/forward。 */
  async nav(action) {
    const page = await this.ensure();
    const sid = page.sessionId;
    const readUrl = async () => {
      try {
        const r = await this.cdp.send("Runtime.evaluate", { expression: "location.href", returnByValue: true }, sid);
        return String((r && r.result && r.result.value) || "");
      } catch {
        return "";
      }
    };
    try { await this.cdp.send("Page.enable", {}, sid); } catch {}
    const before = await readUrl();

    if (action === "reload") {
      await this.cdp.send("Page.reload", {}, sid).catch(() => {});
      await new Promise((r) => setTimeout(r, 900));
      const afterReload = await readUrl();
      this.page = { ...page, url: afterReload || before };
      return { moved: true, url: afterReload || before, action };
    }

    const hist = await this.cdp.send("Page.getNavigationHistory", {}, sid);
    const idx = hist.currentIndex;
    const target = action === "back" ? idx - 1 : idx + 1;
    if (target < 0 || target >= (hist.entries || []).length) {
      return { moved: false, url: before, action, reason: target < 0 ? "no-back" : "no-forward" };
    }
    await this.cdp.send("Page.navigateToHistoryEntry", { entryId: hist.entries[target].id }, sid).catch(() => {});
    await new Promise((r) => setTimeout(r, 900));
    let after = await readUrl();
    // 某些 Chrome 会忽略 navigateToHistoryEntry：URL 没变就用页面内 history 兜底
    if (after === before) {
      await this.cdp.send("Runtime.evaluate", {
        expression: action === "back" ? "history.back()" : "history.forward()",
        returnByValue: true
      }, sid).catch(() => {});
      await new Promise((r) => setTimeout(r, 900));
      after = await readUrl();
    }
    this.page = { ...page, url: after || before };
    return { moved: !!(after && after !== before), url: after || before, action };
  }

  async elementAt(x, y) {
    const page = await this.ensure();
    return this.cdp.elementAt(page.sessionId, x, y);
  }

  close() {
    try { this.cdp?.close(); } catch {}
    this.cdp = null;
    this._tabs.clear();
    // 新连接是新浏览器：缓存的版本号与每个会话装过的覆盖都不再成立。
    this._sessions.clear();
    this._browserVersion = "";
    this._browserUserAgent = "";
    this._versionProbed = false;
  }

  _reset() {
    this.close();
    this.launched = null;
    this._probe = null;
  }

  /** 停掉我们自己拉起的那台 Chrome（外部端点不动）。 */
  async shutdown() {
    const launched = this.launched;
    this.launched = null;
    this.close();
    if (!launched || !(launched.pid > 0)) return;
    await stopChrome(launched.wsUrl, launched.pid).catch(() => {});
    // 面板的「打开可见窗口」会在 shutdown 之后立刻重连：必须等旧进程的调试端口
    // 真的停止响应，否则重连会读到还没死透的实例（以为可见窗口已经开了）。
    const deadline = Date.now() + 3000;
    while (Date.now() < deadline && (await debugPortAlive(launched.httpUrl))) {
      await new Promise((r) => setTimeout(r, 120));
    }
  }

  /** 供设置页/状态接口展示。 */
  info() {
    return {
      endpoint: this.wsUrl || this.endpoint(),
      attached: !this.launched,
      launched: this.launched ? { wsUrl: this.launched.wsUrl, pid: this.launched.pid, profileDir: this.launched.profileDir } : null,
      device: this.deviceState(),
      human: this.humanState(),
      lastError: this.lastError
    };
  }
}

for (const f of TAB_FIELDS) {
  Object.defineProperty(AnnotateBrowserService.prototype, f, {
    get() { return this._t()[f]; },
    set(v) { this._t()[f] = v; }
  });
}
