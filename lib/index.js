/**
 * dsh-sidepanel-web 的宿主半。
 * - 提供本地路由给客户端面板（状态/截图/取元素/导航/停止）
 * - 没有任何现成浏览器时，自己拉起一台 Chrome（lib/launcher.js）
 * - 配置项走 DSH 的设置分区（Schemastery），也可直接用 cordis.patch.yml 的 config 段
 */
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { chmodSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { AnnotateBrowserService, DEVICE_PRESETS, sessionKey } from "./service.js";
import { injectOverlay, overlayScript } from "./page.js";
import { handleProxy, PROXY_PREFIX, decodeOrigin, getCookieStore, setCookieStore } from "./proxy.js";
import { createCookieStore, removeCookieStoreFile } from "./cookies.js";
import { normalizeUrl } from "./url.js";
import { chromeCandidates } from "./launcher.js";
import { listDirectory, startDirectory } from "./browse.js";
import { OVERRIDE_KEYS, SETTINGS_FILE, clearOverrides, readOverrides, writeOverrides } from "./settings.js";
import { diff, trackBaseline } from "./build.js";

export const inject = ["webServer"];
export const SETTINGS_NS = "dsh-sidepanel-web";

/** Cookie the proxy renderer carries while it captures a proxied page. */
const RENDER_COOKIE = "sidepanel_render";
const RENDER_COOKIE_PATH = `${PROXY_PREFIX}/`;

/** Default jar of the native carrier, next to the settings overrides. */
const COOKIE_STORE_FILE = join(homedir(), ".local/state/dsh-sidepanel-web", "cookies.json");

/** Constant-time cookie check so the render bypass cannot be guessed by timing. */
function hasRenderCookie(req, expected) {
  const raw = String(req.headers.cookie || "");
  for (const part of raw.split(";")) {
    const eq = part.indexOf("=");
    if (eq === -1) continue;
    if (part.slice(0, eq).trim() !== RENDER_COOKIE) continue;
    const got = Buffer.from(part.slice(eq + 1).trim());
    const want = Buffer.from(expected || "");
    return got.length === want.length && got.length > 0 && timingSafeEqual(got, want);
  }
  return false;
}

/**
 * Loopback origin of this DSH listener, for the renderer. `getOrigin()` is
 * authoritative; the fallback covers servers that do not expose it yet.
 */
function internalOrigin(ctx) {
  try {
    if (typeof ctx.webServer?.getOrigin === "function") return ctx.webServer.getOrigin();
  } catch {}
  try {
    const ws = ctx.webServer;
    let host = String(ws?.host || "127.0.0.1");
    if (host === "0.0.0.0" || host === "::" || host === "[::]") host = "127.0.0.1";
    if (host.includes(":") && !host.startsWith("[")) host = `[${host}]`;
    return `${ws?.protocol || "http:"}//${host}:${ws?.port}`;
  } catch {
    return "";
  }
}

/**
 * 请求准入：官方 web-server 契约里 carrier 不做鉴权与 Origin 策略，每个路由要在 handler
 * 开头自己调 connection.requestRejection(req)。宿主没有 connection 服务时放行，保持旧版本兼容。
 * @returns {boolean} true 表示已经拒绝并写完响应，调用方必须立即返回
 */
function denied(ctx, req, res) {
  let rejection;
  let checker = null;
  try {
    const connection = typeof ctx?.get === "function" ? ctx.get("connection") : ctx?.connection;
    checker = connection && typeof connection.requestRejection === "function" ? connection : null;
  } catch {
    checker = null;
  }
  if (checker) {
    try {
      rejection = checker.requestRejection(req);
    } catch {
      rejection = 403;
    }
  }
  if (!rejection) return false;
  res.statusCode = rejection;
  res.setHeader("content-type", "application/json");
  res.end(JSON.stringify({ ok: false, error: rejection === 401 ? "unauthorized" : "forbidden" }));
  return true;
}

/** Conversation key from the x-sidepanel-session header or ?s= (EventSource cannot set headers). */
export function sessionOf(req) {
  try {
    const q = new URL(req.url || "/", "http://x").searchParams.get("s") || "";
    return sessionKey(req.headers?.["x-sidepanel-session"] || q);
  } catch {
    return "default";
  }
}

export const ROUTES = {
  status: "/api/sidepanel-web/status",
  page: "/api/sidepanel-web/page",
  shot: "/api/sidepanel-web/shot",
  fullshot: "/api/sidepanel-web/fullshot",
  composite: "/api/sidepanel-web/composite",
  element: "/api/sidepanel-web/element",
  navigate: "/api/sidepanel-web/navigate",
  stop: "/api/sidepanel-web/stop",
  start: "/api/sidepanel-web/start",
  nav: "/api/sidepanel-web/nav",
  viewport: "/api/sidepanel-web/viewport",
  hover: "/api/sidepanel-web/hover",
  stream: "/api/sidepanel-web/stream",
  mark: "/api/sidepanel-web/mark",
  marksClear: "/api/sidepanel-web/marks/clear",
  annotations: "/api/sidepanel-web/annotations",
  annotationsCount: "/api/sidepanel-web/annotations/count",
  input: "/api/sidepanel-web/input",
  selection: "/api/sidepanel-web/selection",
  tabs: "/api/sidepanel-web/tabs",
  mobile: "/api/sidepanel-web/mobile",
  device: "/api/sidepanel-web/device",
  freeze: "/api/sidepanel-web/freeze",
  crop: "/api/sidepanel-web/crop",
  marksRemove: "/api/sidepanel-web/marks/remove",
  settings: "/api/sidepanel-web/settings",
  browse: "/api/sidepanel-web/browse",
  cookies: "/api/sidepanel-web/cookies"
};

export const DEFAULTS = {
  wsUrl: "",
  cdpUrl: "",
  chromePath: "",
  headless: true,
  autoLaunch: true,
  humanMode: true,
  locale: "",
  ua: "",
  timezone: "",
  profileDir: "",
  pollMs: 1200,
  quality: 82,
  homeUrl: "https://www.deepseek.com",
  streamMode: "screencast",
  streamFps: 15,
  device: "responsive",
  cookieStore: "",
  persistentCookies: true
};

const require = createRequire(import.meta.url);

/** Folder this build was loaded from. */
const PLUGIN_DIR = dirname(dirname(fileURLToPath(import.meta.url)));

/**
 * Fingerprint taken at import, not on the first /status: a file replaced before
 * the panel opens must still read as a change. The promise keeps boot unblocked.
 * Exported so the smoke test can wait for it without going through the route.
 */
const LOADED_AT = new Date().toISOString();
export const loadedBuild = trackBaseline(PLUGIN_DIR);

/** One line per outage: a retrying poll must not repeat itself every few seconds. */
let buildFailureLogged = false;

function reportBuildFailure(logger, message) {
  if (buildFailureLogged) return;
  buildFailureLogged = true;
  const write = logger && (logger.warn || logger.info);
  try {
    if (typeof write === "function") write.call(logger, `[sidepanel-web] ${message}`);
  } catch {}
}

/** Cheap per poll: stats the shipped files, hashes only the ones whose metadata moved. */
async function buildState(logger) {
  const frozen = await loadedBuild();
  if (!frozen) {
    // trackBaseline dropped the failed result, so the next poll takes it again.
    reportBuildFailure(logger, "the plugin folder could not be read; the build check retries on the next poll");
    return { stale: false, version: "", diskVersion: "", loadedAt: "", changes: [] };
  }
  buildFailureLogged = false;
  try {
    return await diff({ ...frozen, loadedAt: LOADED_AT }, PLUGIN_DIR);
  } catch (error) {
    reportBuildFailure(logger, `the build check failed: ${String((error && error.code) || error)}`);
    return { stale: false, version: frozen.version || "", diskVersion: frozen.version || "", loadedAt: LOADED_AT, changes: [] };
  }
}

function loadSchema() {
  try {
    const mod = require("@deepseek-ai/schemastery");
    const Schema = mod?.default ?? mod;
    if (typeof Schema?.object !== "function") return null;
    return Schema.object({
      wsUrl: Schema.string().description("Explicit CDP endpoint (ws://127.0.0.1:port/devtools/browser/…). Empty = discover an existing browser, otherwise launch a Chrome"),
      cdpUrl: Schema.string().description("HTTP debugging endpoint of an existing browser, e.g. http://127.0.0.1:9222 (turned into a ws URL via /json/version)"),
      chromePath: Schema.string().description("Path to the Chrome executable. Empty = auto-detect common locations"),
      headless: Schema.boolean().default(true).description("Run the browser launched by the plugin without a UI (off = visible window)"),
      autoLaunch: Schema.boolean().default(true).description("Launch a Chrome automatically when no endpoint is available"),
      humanMode: Schema.boolean().default(true).description("Present the launched browser as a human Chrome: coherent UA and client hints, pinned locale and time zone, navigator.webdriver false"),
      locale: Schema.string().description("Locale pinned on every page and sent as Accept-Language (e.g. ca-ES). Empty = the host language"),
      ua: Schema.string().description("Custom user agent. Empty = derived from the real Chrome version; a UA that is not a Chrome UA is ignored"),
      timezone: Schema.string().description("Time zone pinned on every page (e.g. Europe/Madrid). Empty = the host time zone"),
      profileDir: Schema.string().description("Browser profile directory. Empty = ~/.local/share/dsh-sidepanel-web/profile (persistent: logins survive restarts)"),
      pollMs: Schema.number().min(300).max(5000).step(100).default(1200).description("Panel refresh interval in milliseconds"),
      quality: Schema.number().min(40).max(100).step(1).default(82).description("JPEG image quality"),
      homeUrl: Schema.string().description("Page opened when the browser launches (DeepSeek website by default)"),
      streamMode: Schema.string().description("Image transport: screencast (streaming, recommended) or poll (periodic screenshots)"),
      streamFps: Schema.number().min(5).max(30).step(1).default(15).description("Streaming frame rate cap"),
      device: Schema.string().description("Device emulation preset: responsive, desktop, laptop, tablet, mobile or android"),
      cookieStore: Schema.string().description("Cookie jar file of the native view. Empty = ~/.local/state/dsh-sidepanel-web/cookies.json"),
      persistentCookies: Schema.boolean().default(true).description("Keep the native view's cookies on disk so logins survive a restart (off = memory only, nothing is written)")
    });
  } catch {
    return null;
  }
}

export function resolveConfig(source) {
  const raw = typeof source === "function" ? source() : source || {};
  const cfg = { ...DEFAULTS };
  for (const key of Object.keys(DEFAULTS)) {
    if (raw[key] !== undefined && raw[key] !== null) cfg[key] = raw[key];
  }
  if (typeof cfg.quality === "number") cfg.quality = Math.max(40, Math.min(100, Math.round(cfg.quality)));
  if (typeof cfg.pollMs === "number") cfg.pollMs = Math.max(300, Math.min(5000, Math.round(cfg.pollMs)));
  return cfg;
}

function sendJson(res, status, body) {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  res.end(JSON.stringify(body));
}

async function readJsonBody(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const text = Buffer.concat(chunks).toString("utf8").trim();
  return text ? JSON.parse(text) : {};
}

export function apply(ctx, config = {}) {
  // cordis 把插件 config 作为 apply 的第二个参数传入；ctx.config 需要额外 inject，别用
  let currentConfig = resolveConfig(config || {});
  const Config = loadSchema();

  // 面板写入的覆盖（~/.local/state/dsh-sidepanel-web/settings.json）叠在声明的
  // 插件 config 上。桌面版 DSH 里没有别的入口改 chromePath，所以这条通路是主路径。
  let declaredConfig = currentConfig;
  const syncConfig = () => {
    currentConfig = { ...declaredConfig, ...readOverrides() };
  };
  syncConfig();

  // 原生载体（proxy）的 Cookie 罐：RFC 6265 语义，默认落到状态目录，登录才能跨
  // 重启留住；persistentCookies=false 退回纯内存（临时会话，绝不碰磁盘）。
  // 路径或开关一变就重建，设置页改完立即生效。
  let cookieKey = "";
  function applyCookieStore() {
    const filePath = String(currentConfig.cookieStore || "").trim() || COOKIE_STORE_FILE;
    const persistent = currentConfig.persistentCookies !== false;
    const key = `${persistent ? "disk" : "memory"}:${filePath}`;
    if (key === cookieKey) return;
    const previous = getCookieStore();
    const previousFile = previous && previous.persistent === true ? String(previous.filePath || "") : "";
    try { previous.flush(); } catch {}
    // 默认状态目录（settings.json 也在这里）属于本插件，统一收到 0700；自定义路径不动。
    if (persistent && dirname(filePath) === dirname(COOKIE_STORE_FILE)) {
      try {
        mkdirSync(dirname(filePath), { recursive: true, mode: 0o700 });
        chmodSync(dirname(filePath), 0o700);
      } catch {}
    }
    // 罐搬家或关掉持久化：旧文件删掉，别把会话留在磁盘上没人读也没有人轮换。
    if (previousFile && previousFile !== filePath) removeCookieStoreFile(previousFile);
    if (!persistent) removeCookieStoreFile(filePath);
    setCookieStore(createCookieStore({ filePath, persistent }));
    cookieKey = key;
  }
  applyCookieStore();
  ctx.effect(() => () => {
    try { getCookieStore().flush(); } catch {}
  });

  // 设置分区：装了 @deepseek-ai/dsh-settings 就能在设置页里改；没有也能用 cordis.patch.yml
  if (Config) {
    try {
      const settings = require("@deepseek-ai/dsh-settings");
      if (typeof settings.installSettingsSection === "function" && typeof settings.settingsNamespace === "function") {
        settings.installSettingsSection(ctx, settings.settingsNamespace(SETTINGS_NS), Config, currentConfig, {
          setSource: (source) => {
            declaredConfig = resolveConfig(typeof source === "function" ? source() : source);
            syncConfig();
          },
          onChange: () => {
            syncConfig();
            // `applyConfiguredDevice` is declared below; onChange only fires
            // after apply() finished, so it is safe to call here.
            try { applyCookieStore(); } catch {}
            try { applyConfiguredDevice(); } catch {}
          }
        });
      }
    } catch {}
  }

  const svc = new AnnotateBrowserService({ getConfig: () => currentConfig, log: ctx.logger });
  ctx.effect(() => () => svc.close());

  // Per-process credential for the proxy renderer only. The plugin's Chromium
  // has no DSH browser session, so the screenshot of a proxied page would 401;
  // the composite renderer receives this cookie, scoped to the proxy path, and
  // it is removed right after the capture. It is never exposed to page JS
  // (HttpOnly) and never reaches a non-DSH origin.
  const renderSecret = randomBytes(24).toString("hex");

  // A preset chosen in the settings applies to the next page we attach.
  // Emulation is session-scoped, so it cannot be installed before a browser exists.
  const applyConfiguredDevice = () => {
    const key = String(currentConfig.device || "responsive");
    if (!DEVICE_PRESETS[key]) return;
    if (svc.deviceState().preset === key) return;
    svc.setDevice(key).catch(() => {});
  };
  applyConfiguredDevice();

  const route = (path, handler) =>
    ctx.effect(() => ctx.webServer.register({
      kind: "exact",
      path,
      handler: (req, res) => (denied(ctx, req, res) ? undefined : svc.run(sessionOf(req), () => handler(req, res))),
    }));

  // Rewriting reverse proxy for local/dev pages: the iframe loads the whole
  // app through DSH so it stays same-origin, interactive and annotatable.
  ctx.effect(() => ctx.webServer.register({
    kind: "prefix",
    path: PROXY_PREFIX,
    handler: (req, res) => {
      // The composite renderer is a trusted in-process Chromium without a DSH
      // session; its cookie unlocks exactly this route, nothing else.
      if (!hasRenderCookie(req, renderSecret) && denied(ctx, req, res)) return;
      try {
        const url = new URL(req.url || "/", "http://x");
        const rest = url.pathname.slice(`${PROXY_PREFIX}/`.length);
        const token = rest.split("/")[0];
        const origin = decodeOrigin(token);
        const nonce = url.searchParams.get("nonce") || "";
        handleProxy(req, res, overlayScript(nonce, origin), { selfOrigin: internalOrigin(ctx) }).catch((error) => {
          if (!res.headersSent) sendJson(res, 502, { ok: false, error: String(error?.message || error) });
          else res.end();
        });
      } catch (error) {
        sendJson(res, 400, { ok: false, error: String(error?.message || error) });
      }
    },
  }));

  route(ROUTES.status, async (req, res) => {
    const status = await svc.status();
    sendJson(res, 200, { ...status, info: svc.info(), config: currentConfig, build: await buildState(ctx.logger) });
  });

  // Same-origin iframe carrier: the executed DOM plus the annotation overlay.
  route(ROUTES.page, async (req, res) => {
    try {
      const url = new URL(req.url || "/", "http://x");
      const target = url.searchParams.get("url") || "";
      const nonce = url.searchParams.get("nonce") || "";
      if (!/^https?:\/\//i.test(target)) {
        sendJson(res, 400, { ok: false, error: "url must be an http(s) address." });
        return;
      }
      const rendered = await svc.renderPage(target);
      const html = injectOverlay(rendered.html, rendered.finalUrl, nonce);
      res.writeHead(200, {
        "content-type": "text/html; charset=utf-8",
        "cache-control": "no-store",
      });
      res.end(html);
    } catch (error) {
      sendJson(res, 502, { ok: false, error: String(error?.message || error) });
    }
  });

  route(ROUTES.fullshot, async (req, res) => {
    try {
      const body = await readJsonBody(req);
      sendJson(res, 200, await svc.fullShot(typeof body.url === "string" ? body.url : ""));
    } catch (error) {
      sendJson(res, 503, { ok: false, error: String(error?.message || error) });
    }
  });

  // One annotated image for a whole Insert: the page with every pick pinned.
  // A non-empty `url` is a fresh render (native carrier); an empty one is the
  // live CDP page, whose pins are already in its DOM.
  route(ROUTES.composite, async (req, res) => {
    try {
      const body = await readJsonBody(req);
      const marks = Array.isArray(body.marks)
        ? body.marks.filter((m) => m && typeof m.selector === "string" && m.selector)
        : [];
      const url = typeof body.url === "string" ? body.url : "";
      const proxyPath = typeof body.proxyPath === "string" ? body.proxyPath : "";
      if (!marks.length && !url && !proxyPath) {
        sendJson(res, 200, { ok: false, error: "Nothing to capture" });
        return;
      }
      sendJson(res, 200, await svc.compositeShot({
        url,
        marks,
        proxyPath,
        proxyBase: internalOrigin(ctx),
        renderCookie: { name: RENDER_COOKIE, value: renderSecret, path: RENDER_COOKIE_PATH },
      }));
    } catch (error) {
      sendJson(res, 503, { ok: false, error: String(error?.message || error) });
    }
  });

  route(ROUTES.shot, async (req, res) => {
    try {
      const { page, data } = await svc.shot({ format: "jpeg", quality: currentConfig.quality });
      res.writeHead(200, {
        "content-type": "image/jpeg",
        "cache-control": "no-store",
        "x-annotate-page": encodeURIComponent(`${page.title} ${page.url}`)
      });
      res.end(Buffer.from(data, "base64"));
    } catch (error) {
      sendJson(res, 503, { ok: false, error: String(error?.message || error) });
    }
  });

  route(ROUTES.element, async (req, res) => {
    try {
      const body = await readJsonBody(req);
      const element = await svc.elementAt(Number(body.x), Number(body.y));
      sendJson(res, 200, { ok: true, element });
    } catch (error) {
      sendJson(res, 503, { ok: false, error: String(error?.message || error) });
    }
  });

  route(ROUTES.navigate, async (req, res) => {
    try {
      const body = await readJsonBody(req);
      // Same rule as the address bar: "example.com" is a valid http(s) page,
      // https:// is implied. Kept here too so direct API calls cannot bypass it.
      const target = normalizeUrl(body.url);
      if (!target) {
        sendJson(res, 400, { ok: false, error: "url must be an http(s) address." });
        return;
      }
      const page = await svc.goto(target);
      sendJson(res, 200, { ok: true, page: { url: page.url, title: page.title } });
    } catch (error) {
      sendJson(res, 503, { ok: false, error: String(error?.message || error) });
    }
  });

  // SSE 推流：Chrome 有变化才推帧，比 450ms 轮询整帧截图顺得多
  route(ROUTES.selection, async (req, res) => {
    try {
      sendJson(res, 200, await svc.readSelection());
    } catch (error) {
      sendJson(res, 503, { ok: false, error: String(error?.message || error) });
    }
  });

  route(ROUTES.crop, async (req, res) => {
    try {
      const body = await readJsonBody(req);
      sendJson(res, 200, await svc.crop(body));
    } catch (error) {
      sendJson(res, 503, { ok: false, error: String(error?.message || error) });
    }
  });

  route(ROUTES.freeze, async (req, res) => {
    try {
      const body = await readJsonBody(req);
      sendJson(res, 200, await svc.freeze(!!body.on));
    } catch (error) {
      sendJson(res, 503, { ok: false, error: String(error?.message || error) });
    }
  });

  route(ROUTES.mobile, async (req, res) => {
    try {
      const body = await readJsonBody(req);
      sendJson(res, 200, await svc.setMobile(!!body.on));
    } catch (error) {
      sendJson(res, 503, { ok: false, error: String(error?.message || error) });
    }
  });

  // Device emulation presets: responsive (fit panel) / desktop / laptop /
  // tablet / mobile / android. `preset` is the key of DEVICE_PRESETS.
  route(ROUTES.device, async (req, res) => {
    try {
      const body = await readJsonBody(req).catch(() => ({}));
      const preset = typeof body.preset === "string" && body.preset
        ? body.preset
        : (body.mobile === true ? "mobile" : "responsive");
      const out = await svc.setDevice(preset);
      sendJson(res, out.ok ? 200 : 400, out);
    } catch (error) {
      sendJson(res, 503, { ok: false, error: String(error?.message || error) });
    }
  });

  route(ROUTES.tabs, async (req, res) => {
    try {
      const body = await readJsonBody(req).catch(() => ({}));
      sendJson(res, 200, await svc.tabs(body.action || "list", body.targetId || ""));
    } catch (error) {
      sendJson(res, 503, { ok: false, error: String(error?.message || error) });
    }
  });

  route(ROUTES.input, async (req, res) => {
    try {
      const body = await readJsonBody(req);
      sendJson(res, 200, await svc.input(body));
    } catch (error) {
      sendJson(res, 503, { ok: false, error: String(error?.message || error) });
    }
  });

  route(ROUTES.annotationsCount, async (req, res) => {
    try {
      sendJson(res, 200, { ok: true, count: svc.annotationCount(), watchers: svc.watchers });
    } catch (error) {
      sendJson(res, 503, { ok: false, error: String(error?.message || error) });
    }
  });

  route(ROUTES.annotations, async (req, res) => {
    try {
      const body = await readJsonBody(req);
      sendJson(res, 200, await svc.appendAnnotation(body));
    } catch (error) {
      sendJson(res, 503, { ok: false, error: String(error?.message || error) });
    }
  });

  route(ROUTES.mark, async (req, res) => {
    try {
      const body = await readJsonBody(req);
      sendJson(res, 200, await svc.addMark(body));
    } catch (error) {
      sendJson(res, 503, { ok: false, error: String(error?.message || error) });
    }
  });

  route(ROUTES.marksRemove, async (req, res) => {
    try {
      const body = await readJsonBody(req).catch(() => ({}));
      sendJson(res, 200, await svc.removeMark(body.n));
    } catch (error) {
      sendJson(res, 503, { ok: false, error: String(error?.message || error) });
    }
  });

  route(ROUTES.marksClear, async (req, res) => {
    try {
      sendJson(res, 200, await svc.clearMarks());
    } catch (error) {
      sendJson(res, 503, { ok: false, error: String(error?.message || error) });
    }
  });

  route(ROUTES.stream, async (req, res) => {
    if (currentConfig.streamMode === "poll") {
      sendJson(res, 409, { ok: false, error: "streamMode=poll: use /shot." });
      return;
    }
    res.writeHead(200, {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-store",
      connection: "keep-alive",
      "x-accel-buffering": "no"
    });
    let closed = false;
    const cleanup = () => {
      if (closed) return;
      closed = true;
      try { off(); } catch {}
      try { res.end(); } catch {}
      // 最后一个 watcher 断开 → 真正停掉 screencast（否则 Chrome 会一直编码帧）
      svc.releaseStream().catch(() => {});
    };
    req.on("close", cleanup);
    let off = () => {};
    try {
      await svc.acquireStream({ fps: currentConfig.streamFps });
      const push = (data) => {
        if (closed) return;
        res.write(`data: ${data}\n\n`);
      };
      if (svc.frame) push(svc.frame);
      off = svc.onFrame(push);
      const keepAlive = setInterval(() => { if (!closed) res.write(": ping\n\n"); }, 15000);
      req.on("close", () => clearInterval(keepAlive));
    } catch (error) {
      if (!closed) res.write(`event: error\ndata: ${JSON.stringify({ error: String(error?.message || error) })}\n\n`);
      cleanup();
    }
  });

  route(ROUTES.hover, async (req, res) => {
    try {
      const body = await readJsonBody(req);
      if (body && body.hide === true) return sendJson(res, 200, await svc.hideHover());
      sendJson(res, 200, await svc.hover(body.x, body.y));
    } catch (error) {
      sendJson(res, 503, { ok: false, error: String(error?.message || error) });
    }
  });

  route(ROUTES.viewport, async (req, res) => {
    try {
      const body = await readJsonBody(req);
      const out = await svc.setViewport(body.width, body.height, body.dpr);
      sendJson(res, out.ok ? 200 : 400, out);
    } catch (error) {
      sendJson(res, 503, { ok: false, error: String(error?.message || error) });
    }
  });

  route(ROUTES.nav, async (req, res) => {
    try {
      const body = await readJsonBody(req);
      const action = String(body.action || "");
      if (!["back", "forward", "reload"].includes(action)) {
        sendJson(res, 400, { ok: false, error: "action must be back/forward/reload." });
        return;
      }
      sendJson(res, 200, { ok: true, ...(await svc.nav(action)) });
    } catch (error) {
      sendJson(res, 503, { ok: false, error: String(error?.message || error) });
    }
  });

  route(ROUTES.start, async (req, res) => {
    try {
      const status = await svc.status();
      sendJson(res, 200, { ...status, info: svc.info() });
    } catch (error) {
      sendJson(res, 503, { ok: false, error: String(error?.message || error) });
    }
  });

  route(ROUTES.stop, async (req, res) => {
    try {
      await svc.shutdown();
      sendJson(res, 200, { ok: true });
    } catch (error) {
      sendJson(res, 500, { ok: false, error: String(error?.message || error) });
    }
  });

  // 面板里的「浏览器设置」：GET 回当前配置 + 本机能找到的浏览器，POST 写覆盖文件。
  // 这是桌面版 DSH 里唯一能改 chromePath 的地方，所以候选列表要一起返回。
  route(ROUTES.settings, async (req, res) => {
    const method = String(req.method || "GET").toUpperCase();
    if (method === "GET") {
      sendJson(res, 200, {
        ok: true,
        config: currentConfig,
        overrides: readOverrides(),
        overridable: OVERRIDE_KEYS,
        candidates: chromeCandidates(),
        settingsFile: SETTINGS_FILE,
        // The config page shows the same rejected-UA notice the panel does.
        human: svc.humanState()
      });
      return;
    }
    if (method !== "POST") {
      sendJson(res, 405, { ok: false, error: "GET or POST." });
      return;
    }
    try {
      const body = await readJsonBody(req);
      const overrides = body && body.reset === true
        ? clearOverrides()
        : writeOverrides(body && body.patch ? body.patch : body);
      syncConfig();
      applyCookieStore();
      // 已经连着的浏览器是用旧设置连的（旧的可执行文件或旧的端点）。断开它，
      // 下一次 status/start 就会用新设置重新来一遍，用户按「保存并重连」即见效。
      await svc.shutdown().catch(() => {});
      sendJson(res, 200, { ok: true, config: currentConfig, overrides });
    } catch (error) {
      sendJson(res, 400, { ok: false, error: String(error?.message || error) });
    }
  });

  // 设置页的文件夹浏览器。DSH 自带的目录选择器只服务 workspace 流程（只能选目录），
  // 而这里要挑的是可执行文件，所以给一条只读的列目录路由：只回名字/路径/类型/是否
  // 可执行，不读文件内容，和别的路由走同一套 session 准入。
  route(ROUTES.browse, async (req, res) => {
    if (String(req.method || "GET").toUpperCase() !== "GET") {
      sendJson(res, 405, { ok: false, error: "GET only." });
      return;
    }
    try {
      const url = new URL(req.url || "/", "http://x");
      const target = url.searchParams.get("path") || startDirectory();
      const listing = listDirectory(target, { executablesOnly: url.searchParams.get("executables") === "1" });
      sendJson(res, 200, { ok: true, ...listing });
    } catch (error) {
      sendJson(res, 400, { ok: false, error: String(error?.message || error) });
    }
  });

  // 原生载体的 Cookie 罐：GET 只回元数据（名字/域/路径/过期/标志），绝不回值 ——
  // 面板 iframe 与 DSH 同源，同源页面能调这条路由，回值就是把目标站的会话令牌交出去。
  // POST { action: "clear" } 是用户清空罐子的入口（客户端还没放按钮），清空后立即落盘。
  route(ROUTES.cookies, async (req, res) => {
    const method = String(req.method || "GET").toUpperCase();
    const store = getCookieStore();
    if (method === "GET") {
      const rows = store.list();
      // 只回元数据：名/域/cookie path/过期/标志。文件路径和值是用户机器上的隐私 ——
      // 这条路由与面板 iframe 同源，回 filePath 等于把主目录结构告诉页面。
      sendJson(res, 200, {
        ok: true,
        persistent: store.persistent === true,
        count: rows.length,
        cookies: rows.map(({ name, domain, path: cookiePath, secure, httpOnly, sameSite, expires, session }) => ({ name, domain, cookiePath, secure, httpOnly, sameSite, expires, session }))
      });
      return;
    }
    if (method !== "POST") {
      sendJson(res, 405, { ok: false, error: "GET or POST." });
      return;
    }
    try {
      const body = await readJsonBody(req);
      if (String(body.action || "") !== "clear") {
        sendJson(res, 400, { ok: false, error: "action must be clear." });
        return;
      }
      const removed = store.clear();
      store.flush();
      sendJson(res, 200, { ok: true, removed, persistent: store.persistent === true });
    } catch (error) {
      sendJson(res, 400, { ok: false, error: String(error?.message || error) });
    }
  });
}
