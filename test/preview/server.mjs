/**
 * 面板预览台：mock 后端 + 静态服务。
 *
 * 目的：不启动 DSH、不驱动真实浏览器，也能看到 lib/client.js 的完整界面
 * （五种状态 / 两种宽度 / 浮卡 / 插入后反馈），用于改样式前后对比。
 *
 *   node test/preview/server.mjs          # http://127.0.0.1:7788/harness.html
 *   node test/preview/shoot.mjs           # 用 CDP 批量截图到 test/preview/shots/
 *
 * vendor/ 里需要 React 18 的 UMD（未入库，见 README）。
 */
import http from "node:http";
import { readFileSync, createReadStream, statSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { overlayScript } from "../../lib/page.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, "../..");
const VENDOR = join(HERE, "vendor");
const PORT = Number(process.env.PORT || 7788);

const CLIENT = join(REPO, "lib/client.js");
const SHOT = join(HERE, "fixture-page.svg");
const MOBILE = join(HERE, "fixture-page-mobile.svg");
const TALL = join(HERE, "fixture-page-tall.svg");

let state = "ready";
let shotCount = 0;
let statusCount = 0;
let statusSessions = [];
let navigateHistory = [];
let statusPages = [];
let currentPageUrl = "";
let devicePreset = "responsive";
let lastNavigate = "";
let lastViewport = null;
let lastComposite = null;
let lastSettings = {};

// 面板的「浏览器设置」在本机上不可能真的探测出一台 Chrome，所以这里给固定候选。
const SETTINGS_CANDIDATES = [
  { path: "/usr/bin/google-chrome", source: "known-path", exists: true },
  { path: "/usr/bin/chromium", source: "known-path", exists: true },
  { path: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", source: "known-path", exists: false }
];

const DEVICE = {
  responsive: { preset: "responsive", label: "Adaptive (fits the panel)", width: 0, height: 0, dpr: 1, mobile: false, touch: false },
  desktop: { preset: "desktop", label: "Desktop 1280×800", width: 1280, height: 800, dpr: 1, mobile: false, touch: false },
  laptop: { preset: "laptop", label: "Laptop 1440×900", width: 1440, height: 900, dpr: 1, mobile: false, touch: false },
  tablet: { preset: "tablet", label: "Tablet 768×1024 (iPad)", width: 768, height: 1024, dpr: 2, mobile: true, touch: true },
  mobile: { preset: "mobile", label: "Phone 390×844 (iPhone)", width: 390, height: 844, dpr: 3, mobile: true, touch: true },
  android: { preset: "android", label: "Phone 412×915 (Android)", width: 412, height: 915, dpr: 2.625, mobile: true, touch: true }
};

function deviceState() {
  return DEVICE[devicePreset] || DEVICE.responsive;
}

// Fictional page and element. `example.com` is reserved by the IETF for
// documentation, so nothing here can point at a real account or customer.
const PAGE = {
  url: "https://shop.example.com/checkout",
  title: "Checkout · Northwind Supply"
};
currentPageUrl = PAGE.url;

const ELEMENT = {
  tag: "BUTTON",
  id: "place-order",
  cls: "btn btn-primary btn-block",
  text: "Place order · €152.00",
  rect: { x: 152, y: 536, w: 576, h: 44 },
  pageUrl: PAGE.url,
  pageTitle: PAGE.title,
  backendNodeId: 42
};

function json(res, code, body) {
  const buf = Buffer.from(JSON.stringify(body));
  res.writeHead(code, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "content-length": buf.length
  });
  res.end(buf);
}

function sendImage(res, file) {
  const src = file || SHOT;
  const stat = statSync(src);
  res.writeHead(200, {
    "content-type": "image/svg+xml",
    "cache-control": "no-store",
    "content-length": stat.size
  });
  createReadStream(src).pipe(res);
}

function sendFile(res, path, type) {
  if (!existsSync(path)) {
    res.writeHead(500, { "content-type": "text/plain; charset=utf-8" });
    res.end(`missing ${path}\nsee test/preview/README.md for the vendor setup\n`);
    return;
  }
  const body = readFileSync(path);
  res.writeHead(200, { "content-type": type, "cache-control": "no-store", "content-length": body.length });
  res.end(body);
}

const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, "http://127.0.0.1");
  const p = u.pathname;

  if (p === "/__state") {
    state = u.searchParams.get("value") || "ready";
    shotCount = 0;
    statusCount = 0;
    statusSessions = [];
    navigateHistory = [];
    statusPages = [];
    currentPageUrl = PAGE.url;
    lastNavigate = "";
    // Each harness load starts from a clean session: device emulation is
    // session-scoped in the real host, and a leftover preset would leak from
    // one screenshot into the next.
    devicePreset = "responsive";
    lastViewport = null;
    return json(res, 200, { ok: true, state });
  }

  if (p === "/api/sidepanel-web/status") {
    statusCount += 1;
    statusSessions.push(String(req.headers["x-sidepanel-session"] || ""));
    statusPages.push(currentPageUrl);
    const config = { pollMs: 1200, quality: 82, headless: true, ...lastSettings };
    const base = {
      wsUrl: "ws://127.0.0.1:9222/devtools/browser/preview",
      info: { endpoint: "ws://127.0.0.1:9222/devtools/browser/preview", launched: null, lastError: "" },
      device: deviceState(),
      viewport: lastViewport || { w: 360, h: 700, dpr: 1 },
      config
    };
    if (state === "loading") return; // 永不返回：模拟首次拉起 Chrome
    if (state === "error") {
      return json(res, 200, {
        ...base,
        ok: false,
        page: null,
        lastError: "CDP connect failed: ws://127.0.0.1:9222/devtools/browser/preview (ECONNREFUSED)"
      });
    }
    if (state === "blank") {
      return json(res, 200, { ...base, ok: true, page: { url: "about:blank", title: "" }, lastError: "" });
    }
    return json(res, 200, { ...base, ok: true, page: { ...PAGE, url: currentPageUrl }, lastError: "" });
  }

  if (p === "/api/sidepanel-web/shot") {
    shotCount += 1;
    if (state === "shoterr" && shotCount > 1) {
      return json(res, 503, { ok: false, error: "CDP timeout: Page.captureScreenshot" });
    }
    if (state === "loading" || state === "error") {
      return json(res, 503, { ok: false, error: "No page available" });
    }
    if (state === "tall" || state === "tallpicked") return sendImage(res, TALL);
    // Device emulation changes the viewport; serve the matching page size so
    // the preview shows what the preset actually renders.
    if (devicePreset === "mobile" || devicePreset === "android" || devicePreset === "tablet") {
      return sendImage(res, MOBILE);
    }
    return sendImage(res);
  }

  // Same-origin proxy fixture for the native carrier: a tiny page plus the
  // real annotation overlay, so Esc-inside-the-iframe can be exercised.
  if (p.startsWith("/api/sidepanel-web/p/")) {
    const nonce = u.searchParams.get("nonce") || "";
    const html = `<!doctype html><html><head><meta charset="utf-8"><title>Local fixture</title>
<style>body{margin:0;font:14px system-ui;background:#f6f4ef;color:#14110e;padding:24px}button{padding:10px 16px;border-radius:8px;border:0;background:#1f3d33;color:#fff}</style></head>
<body><h1>Local fixture app</h1><p>This page is served by the preview proxy mock.</p><button id="cta">Place order</button>
${overlayScript(nonce, "http://shop.local")}</body></html>`;
    res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
    res.end(html);
    return;
  }

  if (p === "/api/sidepanel-web/element" && req.method === "POST") {
    return json(res, 200, { ok: true, element: ELEMENT });
  }
  // A real 1×1 PNG: enough for the client to build a File and for the fake
  // conversation service to record an image attachment.
  if (p === "/api/sidepanel-web/crop" && req.method === "POST") {
    return json(res, 200, {
      ok: true,
      file: join(tmpdir(), "annotation-crop.png"),
      data: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl2nH0AAAAASUVORK5CYII=",
      size: { w: 1, h: 1 },
      tag: "button"
    });
  }
  if (p === "/api/sidepanel-web/composite" && req.method === "POST") {
    let body = "";
    for await (const chunk of req) body += chunk;
    try { lastComposite = JSON.parse(body || "{}"); } catch {}
    return json(res, 200, {
      ok: true,
      file: join(tmpdir(), "annotations.png"),
      data: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl2nH0AAAAASUVORK5CYII=",
      size: { w: 1, h: 1 }
    });
  }
  if (p === "/api/sidepanel-web/annotations" && req.method === "POST") {
    return json(res, 200, { ok: true, file: join(tmpdir(), "annotation.json") });
  }
  if (p === "/api/sidepanel-web/mark" && req.method === "POST") {
    return json(res, 200, { ok: true, n: 1 });
  }
  if (p === "/api/sidepanel-web/navigate" && req.method === "POST") {
    let body = "";
    for await (const chunk of req) body += chunk;
    try {
      lastNavigate = JSON.parse(body || "{}").url || "";
      if (lastNavigate) {
        currentPageUrl = lastNavigate;
        navigateHistory.push(lastNavigate);
      }
    } catch {}
    return json(res, 200, { ok: true, page: { ...PAGE, url: currentPageUrl } });
  }
  if (p === "/__last") {
    return json(res, 200, {
      navigate: lastNavigate,
      navigates: navigateHistory.slice(),
      statusCount,
      statusSessions: statusSessions.slice(),
      statusPages: statusPages.slice(),
      pageUrl: currentPageUrl,
      shots: shotCount,
      device: deviceState(),
      composite: lastComposite
    });
  }
  if (p === "/api/sidepanel-web/device" && req.method === "POST") {
    let body = "";
    for await (const chunk of req) body += chunk;
    const next = JSON.parse(body || "{}").preset || "responsive";
    if (!DEVICE[next]) return json(res, 400, { ok: false, error: "unknown preset: " + next });
    devicePreset = next;
    return json(res, 200, { ok: true, device: deviceState() });
  }
  if (p === "/api/sidepanel-web/viewport" && req.method === "POST") {
    let body = "";
    for await (const chunk of req) body += chunk;
    const parsed = JSON.parse(body || "{}");
    // Mirror the emulated viewport into the status reply, otherwise the panel
    // keeps reporting the old size and the stage aspect drifts.
    const w = Number(parsed.width || parsed.w || 0);
    const h = Number(parsed.height || parsed.h || 0);
    if (w > 0 && h > 0) {
      lastViewport = { w, h, dpr: Number(parsed.deviceScaleFactor || parsed.dpr || 1) };
    }
    return json(res, 200, { ok: true, ...parsed });
  }
  if (p === "/api/sidepanel-web/nav" && req.method === "POST") {
    return json(res, 200, { ok: true, moved: true, url: currentPageUrl });
  }
  if (p === "/api/sidepanel-web/start" && req.method === "POST") {
    return json(res, 200, { ok: true, ...PAGE, url: currentPageUrl, lastError: "" });
  }

  // 面板里的「浏览器设置」：GET 回候选，POST 记住 patch，面板重连后 status 会带上它。
  if (p === "/api/sidepanel-web/settings") {
    if (req.method === "POST") {
      let body = "";
      for await (const chunk of req) body += chunk;
      let patch = null;
      try { patch = JSON.parse(body || "{}"); } catch { patch = null; }
      if (patch && patch.reset === true) lastSettings = {};
      else if (patch && patch.patch) lastSettings = { ...lastSettings, ...patch.patch };
      return json(res, 200, { ok: true, config: { pollMs: 1200, quality: 82, ...lastSettings }, overrides: lastSettings });
    }
    return json(res, 200, {
      ok: true,
      config: { pollMs: 1200, quality: 82, headless: true, ...lastSettings },
      overrides: lastSettings,
      candidates: SETTINGS_CANDIDATES,
      settingsFile: "/home/preview/.local/state/dsh-sidepanel-web/settings.json"
    });
  }

  // 设置页的文件夹浏览器：假目录树，够跑通「上翻 / 选可执行文件」两条路径。
  if (p === "/api/sidepanel-web/browse") {
    const url = new URL(req.url, "http://x");
    const path = url.searchParams.get("path") || "/usr/bin";
    const onlyExe = url.searchParams.get("executables") === "1";
    const tree = {
      "/usr/bin": [
        { name: "google-chrome", type: "file", executable: true },
        { name: "chromium", type: "file", executable: true },
        { name: "ls", type: "file", executable: true },
        { name: "README", type: "file", executable: false }
      ],
      "/opt": [{ name: "google", type: "dir", executable: false }],
      "/opt/google": [{ name: "chrome", type: "dir", executable: false }],
      "/opt/google/chrome": [{ name: "chrome", type: "file", executable: true }]
    };
    const entries = (tree[path] || [])
      .filter((e) => e.type === "dir" || !onlyExe || e.executable)
      .map((e) => ({ ...e, path: path.replace(/\/$/, "") + "/" + e.name }));
    const parent = path === "/" ? null : path.replace(/\/[^/]+$/, "") || "/";
    return json(res, 200, { ok: true, path, parent, entries, truncated: false });
  }

  if (p === "/__settings") return json(res, 200, lastSettings);

  if (p === "/harness.html") return sendFile(res, join(HERE, "harness.html"), "text/html; charset=utf-8");
  if (p === "/shell.html") return sendFile(res, join(HERE, "shell.html"), "text/html; charset=utf-8");
  if (p === "/banner.html") return sendFile(res, join(HERE, "banner.html"), "text/html; charset=utf-8");
  if (p === "/diagram.html") return sendFile(res, join(HERE, "diagram.html"), "text/html; charset=utf-8");
  if (p === "/fixture-page.svg") return sendFile(res, SHOT, "image/svg+xml");
  if (p === "/fixture-page-mobile.svg") return sendFile(res, MOBILE, "image/svg+xml");
  if (p === "/client.js") return sendFile(res, CLIENT, "application/javascript; charset=utf-8");
  if (p === "/vendor/react.js") {
    return sendFile(res, join(VENDOR, "react.development.js"), "application/javascript; charset=utf-8");
  }
  if (p === "/vendor/react-dom.js") {
    return sendFile(res, join(VENDOR, "react-dom.development.js"), "application/javascript; charset=utf-8");
  }

  res.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
  res.end("not found: " + p);
});

server.listen(PORT, "127.0.0.1", () => {
  console.log(`[preview] http://127.0.0.1:${PORT}/harness.html`);
  console.log(`[preview] client = ${CLIENT}`);
});
