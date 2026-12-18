/**
 * dsh-sidepanel-web —— 客户端：右侧栏「标注浏览器」面板
 * ============================================================================
 * 一次「看画面 → 点元素 → 写一句 → 进对话」的闭环。本文件只负责看与选；
 * 浏览器由 lib/service.js 拉起，草稿由 conversation.input.dock 槽位写入。
 *
 * 设计系统（全部是本文件的私有令牌，前缀 .ab- / --ab-，不泄漏到宿主）
 * ---------------------------------------------------------------------------
 * 深色优先：面板是「工具窗」，长期与截图并置。参照 GitHub Primer 深色，
 *   画布 #0d1117 / letterbox #010409 / 面板 #161b22 / 控件 #21262d
 *   描边 #30363d（弱 #21262d）/ 文字 #e6edf3 · #8b949e · #6e7781
 *   主色 #58a6ff / 主按钮 #238636 / 警告 #d29922 / 失败 #f85149
 *   color-scheme:dark 让原生控件（光标、滚动条、选择色）也跟着走
 *
 * 字号：CJK 在 11px 以下会糊，所以 12px 是正文下限，10–11px 只给「非实质」
 *   信息（计数、尺寸、快捷键、次要元数据）。
 *   10 微标签 < 11 元信息 < 12 正文/输入 < 13 标题
 *
 * 间距：4px 刻度，实际只用 4 / 6 / 8 / 10 / 14 —— 6 是控件内距，
 *   8 是控件之间，10 是面板左右内距（360 宽时两侧各 10，画面还有 340），
 *   14 是 ≥520 宽时的从容内距（宽栏不放宽内距会显得内容被挤在中间）。
 *
 * 高度：44 导航行（28 控件 + 上下 8）/ 34 模式行 / 28 普通控件 / 24 紧凑控件。
 *   28 是「密集面板里仍好点」的下限；24 只给胶囊开关这种二次操作。
 *
 * 圆角：4 微标签 / 6 控件 / 8 浮层 / 10 浮卡 / 999 胶囊。层级越高越圆，
 *   但不超过 10 —— 再大就变成「卡片堆」，不像工具窗。
 *
 * 阴影：只有两处。浮卡 0 16 36（离开画面）/ 缩略图 0 10 30（离开 letterbox）。
 *   其余一律用 1px 描边表达层级，避免深色底上一堆灰雾。
 *
 * 状态矩阵（五种，互斥且都有专属版式）
 *   连接中   spinner + 「正在连接浏览器…」（首次会拉起无头 Chrome，可能 2–5s）
 *   未连接   art + 原因（mono 错误框）+ 重试
 *   空页面   art + 「输入网址开始」+ 三步提示
 *   已连接   画面 + 状态点 + 页地址；错误走底部红条，不打断画面
 *   已选中   画面 + 落点圆钉 + 浮动备注卡（自动聚焦、Enter 插入、Esc 取消）
 *
 * 坐标：截图像素 ≠ 显示像素。frame 按 naturalWidth/Height 等比 contain，
 *   点击用 frame 的 getBoundingClientRect() 换算回截图坐标，误差 ≤1px。
 *   （旧实现用 img 元素宽度换算，letterbox 时会整体偏移——这是本次修的 bug。）
 */

window.__ModuleLoader__.load({
  id: "dsh-sidepanel-web",
  factory(require) {
    const React = require("react");
    const h = React.createElement;
    const { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } = React;

    /** UI translator; rebound to ctx.locale in apply(). */
    let t = (s) => s;

    const STYLE_ID = "sidepanel-web-style-v2";
    const LEGACY_STYLE_ID = "sidepanel-web-style";
    const TAB_ID = "dsh-sidepanel-web";

    /**
     * Icon of the Browser tab: the repository artwork (assets/icon.svg) as an
     * inline component, so the right-sidebar guide shows the product mark
     * instead of its generic cube placeholder. The viewBox is the artwork's
     * own, so the same drawing is crisp at the guide's 22–26 px.
     */
    function BrowserGlyph({ size = 26, className }) {
      return h("svg", {
          width: size,
          height: size,
          viewBox: "0 0 512 512",
          fill: "none",
          "aria-hidden": "true",
          className
        },
        h("rect", { width: 512, height: 512, rx: 112, fill: "#0B1220" }),
        h("rect", {
          x: 72,
          y: 104,
          width: 368,
          height: 272,
          rx: 28,
          fill: "#0B1220",
          stroke: "#E2E8F0",
          strokeWidth: 18
        }),
        h("path", { d: "M72 176H440", stroke: "#E2E8F0", strokeWidth: 18 }),
        h("circle", { cx: 116, cy: 140, r: 8, fill: "#E2E8F0" }),
        h("circle", { cx: 146, cy: 140, r: 8, fill: "#94A3B8" }),
        h("circle", { cx: 176, cy: 140, r: 8, fill: "#475569" }),
        h("rect", { x: 112, y: 214, width: 150, height: 16, rx: 8, fill: "#334155" }),
        h("rect", { x: 112, y: 248, width: 210, height: 12, rx: 6, fill: "#1E293B" }),
        h("rect", { x: 112, y: 276, width: 180, height: 12, rx: 6, fill: "#1E293B" }),
        h("path", {
          d: "M356 236c-45 0-78 32-78 73 0 55 78 123 78 123s78-68 78-123c0-41-33-73-78-73Z",
          fill: "#2563EB",
          stroke: "#0B1220",
          strokeWidth: 12
        }),
        h("circle", { cx: 356, cy: 308, r: 24, fill: "#FFFFFF" })
      );
    }

    /* BEGIN embedded lib/native.js — the client bundle is single-file,
       relative imports do not resolve, so the tested module is inlined
       verbatim. Keep this copy and lib/native.js in sync. */
    const { createNativeCarrier, nativeBridge, workspaceKeyFor } = (() => {
/**
 * Native carrier: DSH Desktop's `<webview>` as the panel's page surface.
 *
 * A Desktop window exposes `globalThis.dshDesktop.browser`. `acquire(key)` lends
 * the panel one `<webview>` per lease together with its session partition,
 * `release(lease)` hands it back, and `onOpenRequested(lease, listener)` reports
 * pages the app asks the panel to open. Attaching that view is what makes a page
 * feel native — same window, real partition, no host Chromium round-trip.
 *
 * The exact handshake the host expects, and nothing more:
 *
 *   const el = document.createElement("webview");
 *   el.setAttribute("name", lease);
 *   el.setAttribute("partition", partition);
 *   el.setAttribute("allowpopups", "");
 *   el.setAttribute("src", "about:blank#" + lease);
 *   container.append(el);
 *
 * `el.loadURL(url)` is only legal after `dom-ready`, hence `ready()`.
 *
 * There are no imports and nothing DOM-shaped is touched at load time: the host
 * half can import this under Node, and test/native-smoke.mjs drives the whole
 * handshake with a fake bridge, a fake container and a fake `document`.
 *
 * Lifecycle: acquire(key) → append the webview → `dom-ready` (15 s budget) →
 * loadURL(url). Teardown is `dispose()`: idempotent, never throwing, waiting for
 * an in-flight acquire, releasing the lease exactly once, then dropping every
 * listener it attached.
 *
 * `onEvent` receives `{ type, url, title, error }`. `type` is always a string:
 * "ready", "navigated", "title", "loading" (plus an extra `loading: boolean`),
 * "failed", "destroyed", "open-requested". Everything but `type` may be
 * undefined, and an exception inside `onEvent` never reaches the host.
 */

const READY_TIMEOUT_MS = 15_000;
const EMPTY = Object.freeze({});

/** Error with the machine-readable `code` the client half branches on. */
function errorWithCode(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function isContainer(node) {
  return Boolean(node)
    && typeof node === "object"
    && typeof node.append === "function"
    && typeof node.appendChild === "function";
}

/**
 * Carrier that answers every call harmlessly: `ready()` rejects with `code`, the
 * getters are null, the actions are no-ops and `dispose()` resolves.
 */
function noopCarrier(code, message) {
  // One rejected promise, pre-handled: a caller that only awaits dispose() must
  // not trip an unhandled rejection out of a window without the bridge.
  const ready = Promise.reject(errorWithCode(code, message));
  ready.catch(() => {});
  return {
    element: null,
    url: () => null,
    title: () => null,
    loadUrl: () => {},
    goBack: () => {},
    goForward: () => {},
    reload: () => {},
    executeJavaScript: () => Promise.resolve(null),
    capturePage: () => Promise.resolve(null),
    dispose: () => Promise.resolve(),
    ready: () => ready,
  };
}

/** The Desktop bridge, or null when this is a plain browser window. */
function nativeBridge() {
  let desktop;
  try {
    desktop = globalThis.dshDesktop;
  } catch {
    return null;
  }
  if (!desktop || typeof desktop !== "object") return null;
  if (desktop.protocolVersion !== undefined && desktop.protocolVersion !== 1) return null;
  const browser = desktop.browser;
  if (!browser || typeof browser !== "object") return null;
  if (typeof browser.acquire !== "function" || typeof browser.release !== "function") return null;
  return desktop;
}

/**
 * Stable lease key for a workspace: the cwd wins (the lease is tied to the files
 * the app is looking at), then the session, then one shared default.
 */
function workspaceKeyFor(input) {
  const source = input && typeof input === "object" ? input : EMPTY;
  const workspacePath = typeof source.workspacePath === "string" ? source.workspacePath.trim() : "";
  if (workspacePath) return "cwd:" + workspacePath;
  const sessionId = typeof source.sessionId === "string" ? source.sessionId.trim() : "";
  if (sessionId) return "session:" + sessionId;
  return "native:default";
}

/**
 * Create the carrier synchronously. The webview appears once `acquire` resolves;
 * callers await `ready()` before trusting `element`, or just use the methods,
 * which are safe at every point of the lifecycle.
 */
function createNativeCarrier(options = {}) {
  const source = options && typeof options === "object" ? options : EMPTY;

  let bridge = null;
  try {
    bridge = nativeBridge();
  } catch {
    bridge = null;
  }
  if (!bridge) return noopCarrier("NATIVE_UNAVAILABLE", "dshDesktop browser bridge is not available");
  // `nativeBridge()` hands back the desktop object itself (identity matters to the
  // host); the three lease calls live one level down, on `desktop.browser`.
  const api = bridge.browser;

  const container = source.container;
  if (!isContainer(container)) return noopCarrier("NATIVE_UNAVAILABLE", "container is not a DOM element");

  const onEvent = typeof source.onEvent === "function" ? source.onEvent : null;
  const requestedKey = typeof source.workspaceKey === "string" ? source.workspaceKey.trim() : "";
  const workspaceKey = requestedKey || workspaceKeyFor(source);

  let element = null;
  let lease = "";
  let partition = "";
  let lastUrl = typeof source.url === "string" ? source.url : "";
  let pendingUrl = lastUrl;
  let domReady = false;
  let readySettled = false;
  let disposed = false;
  let released = false;
  let timer = null;
  let unsubscribe = null;
  let disposePromise = null;
  let setupPromise = null;

  const attached = [];
  let resolveReady = () => {};
  let rejectReady = () => {};
  const readyPromise = new Promise((resolve, reject) => {
    resolveReady = resolve;
    rejectReady = reject;
  });
  readyPromise.catch(() => {});

  const settleReady = (ok, value) => {
    if (readySettled) return;
    readySettled = true;
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
    if (ok) resolveReady(value);
    else rejectReady(value);
  };

  const readString = (thunk) => {
    try {
      const value = thunk();
      return typeof value === "string" ? value : "";
    } catch {
      return "";
    }
  };

  const currentUrl = () => (element ? readString(() => element.getURL()) : "") || lastUrl;
  const currentTitle = () => (element ? readString(() => element.getTitle()) : "");

  const emit = (type, extra = EMPTY) => {
    if (!onEvent || disposed) return;
    const payload = {
      type: String(type),
      url: "url" in extra ? (extra.url === undefined ? undefined : String(extra.url)) : currentUrl(),
      title: "title" in extra ? (extra.title === undefined ? undefined : String(extra.title)) : currentTitle(),
      error: extra.error,
    };
    if (extra.loading !== undefined) payload.loading = Boolean(extra.loading);
    try {
      onEvent(payload);
    } catch {}
  };

  const listen = (target, type, handler) => {
    try {
      target.addEventListener(type, handler);
      attached.push([target, type, handler]);
    } catch {}
  };

  const removeListeners = () => {
    for (const [target, type, handler] of attached.splice(0)) {
      try {
        target.removeEventListener(type, handler);
      } catch {}
    }
  };

  const releaseOnce = () => {
    if (released) return Promise.resolve();
    released = true;
    const held = lease;
    lease = "";
    if (!held) return Promise.resolve();
    try {
      return Promise.resolve(api.release(held)).catch(() => {});
    } catch {
      return Promise.resolve();
    }
  };

  const teardown = () => {
    removeListeners();
    if (unsubscribe) {
      try {
        unsubscribe();
      } catch {}
      unsubscribe = null;
    }
    const webview = element;
    element = null;
    if (!webview) return;
    try {
      if (typeof webview.remove === "function") webview.remove();
    } catch {}
    let stillThere = true;
    try {
      if (typeof container.contains === "function") stillThere = Boolean(container.contains(webview));
    } catch {}
    if (!stillThere) return;
    try {
      container.removeChild(webview);
    } catch {}
  };

  const loadNow = (url) => {
    if (!element) return;
    try {
      element.loadURL(url);
    } catch (error) {
      emit("failed", { error });
    }
  };

  const onDomReady = () => {
    if (disposed || domReady) return;
    domReady = true;
    const target = pendingUrl;
    pendingUrl = "";
    if (target) {
      lastUrl = target;
      loadNow(target);
    }
    emit("ready");
    settleReady(true, element);
  };

  const onNavigate = (event) => {
    const detail = event && event.detail ? event.detail : EMPTY;
    const next = (typeof detail.url === "string" && detail.url)
      || (element ? readString(() => element.getURL()) : "");
    if (next) lastUrl = next;
    emit("navigated", { url: lastUrl });
  };

  const onTitle = (event) => {
    const detail = event && event.detail ? event.detail : EMPTY;
    emit("title", { title: typeof detail.title === "string" ? detail.title : "" });
  };

  const onFail = (event) => {
    const detail = event && event.detail ? event.detail : EMPTY;
    const described = (typeof detail.errorDescription === "string" && detail.errorDescription)
      || "the native view failed to load";
    emit("failed", {
      url: (typeof detail.validatedURL === "string" && detail.validatedURL) || currentUrl(),
      error: errorWithCode("NATIVE_LOAD_FAILED", described),
    });
  };

  const onDestroyed = () => {
    if (disposed) return;
    removeListeners();
    const gone = element;
    element = null;
    emit("destroyed", { url: lastUrl, title: gone ? readString(() => gone.getTitle()) : "" });
    settleReady(false, errorWithCode("NATIVE_DESTROYED", "the native view was destroyed"));
  };

  const attachElement = () => {
    const doc = globalThis.document;
    if (!doc || typeof doc.createElement !== "function") {
      settleReady(false, errorWithCode("NATIVE_UNAVAILABLE", "document.createElement is not available"));
      return;
    }
    let webview;
    try {
      webview = doc.createElement("webview");
      webview.setAttribute("name", lease);
      if (partition) webview.setAttribute("partition", partition);
      webview.setAttribute("allowpopups", "");
      webview.setAttribute("src", "about:blank#" + lease);
    } catch {
      settleReady(false, errorWithCode("NATIVE_ATTACH_FAILED", "the native view could not be created"));
      return;
    }
    listen(webview, "dom-ready", onDomReady);
    listen(webview, "did-navigate", onNavigate);
    listen(webview, "did-navigate-in-page", onNavigate);
    listen(webview, "did-start-loading", () => emit("loading", { loading: true }));
    listen(webview, "did-stop-loading", () => emit("loading", { loading: false }));
    listen(webview, "page-title-updated", onTitle);
    listen(webview, "did-fail-load", onFail);
    listen(webview, "destroyed", onDestroyed);
    element = webview;
    try {
      container.append(webview);
    } catch {
      element = null;
      removeListeners();
      settleReady(false, errorWithCode("NATIVE_ATTACH_FAILED", "the native view could not be attached"));
      // The host already handed the lease out; do not strand it on a failed attach.
      releaseOnce();
    }
  };

  const callMethod = (name) => {
    if (!element) return;
    try {
      const method = element[name];
      if (typeof method === "function") method.call(element);
    } catch {}
  };

  const executeJavaScript = (code) => {
    if (!element) return Promise.resolve(null);
    try {
      return Promise.resolve(element.executeJavaScript(code)).catch(() => null);
    } catch {
      return Promise.resolve(null);
    }
  };

  const capturePage = (rect) => {
    if (!element) return Promise.resolve(null);
    try {
      const pending = rect === undefined ? element.capturePage() : element.capturePage(rect);
      return Promise.resolve(pending)
        .then((image) => {
          const data = image && typeof image.toDataURL === "function" ? image.toDataURL() : "";
          return typeof data === "string" && data ? data : null;
        })
        .catch(() => null);
    } catch {
      return Promise.resolve(null);
    }
  };

  const setup = async () => {
    let granted;
    try {
      granted = await api.acquire(workspaceKey);
    } catch (error) {
      settleReady(
        false,
        errorWithCode(
          "NATIVE_ACQUIRE_FAILED",
          `acquire failed: ${error && error.message ? error.message : String(error)}`,
        ),
      );
      return;
    }
    const result = granted && typeof granted === "object" ? granted : EMPTY;
    lease = typeof result.lease === "string" ? result.lease : "";
    partition = typeof result.partition === "string" ? result.partition : "";
    if (disposed) {
      await releaseOnce();
      return;
    }
    if (!lease) {
      settleReady(false, errorWithCode("NATIVE_ACQUIRE_FAILED", "acquire returned no lease"));
      return;
    }
    attachElement();
    if (!element) return;
    if (typeof api.onOpenRequested === "function") {
      try {
        const off = api.onOpenRequested(lease, (url) => {
          if (disposed) return;
          emit("open-requested", { url: typeof url === "string" ? url : "" });
        });
        if (typeof off === "function") unsubscribe = off;
      } catch {}
    }
  };

  const dispose = () => {
    if (disposePromise) return disposePromise;
    disposePromise = (async () => {
      disposed = true;
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
      // An acquire still in flight owns a lease we do not know about yet: wait for
      // it so the release below cannot be skipped.
      if (setupPromise) {
        try {
          await setupPromise;
        } catch {}
      }
      settleReady(false, errorWithCode("NATIVE_DISPOSED", "the native carrier was disposed"));
      await releaseOnce();
      teardown();
    })().catch(() => {});
    return disposePromise;
  };

  const carrier = {
    get element() {
      return element;
    },
    url: () => currentUrl(),
    title: () => currentTitle(),
    loadUrl: (url) => {
      const target = typeof url === "string" ? url : "";
      if (!target) return;
      lastUrl = target;
      if (!element || !domReady) {
        pendingUrl = target;
        return;
      }
      loadNow(target);
    },
    goBack: () => callMethod("goBack"),
    goForward: () => callMethod("goForward"),
    reload: () => callMethod("reload"),
    executeJavaScript,
    capturePage,
    dispose,
    ready: () => readyPromise,
  };

  timer = setTimeout(() => {
    timer = null;
    if (disposed || readySettled) return;
    settleReady(
      false,
      errorWithCode("NATIVE_READY_TIMEOUT", `the native view did not become ready within ${READY_TIMEOUT_MS} ms`),
    );
  }, READY_TIMEOUT_MS);
  if (timer && typeof timer.unref === "function") timer.unref();

  setupPromise = setup().catch(() => {});
  return carrier;
}

      return { createNativeCarrier, nativeBridge, workspaceKeyFor };
    })();
    /* END embedded lib/native.js */

    const ROUTES = {
      status: "/api/sidepanel-web/status",
      shot: "/api/sidepanel-web/shot",
      composite: "/api/sidepanel-web/composite",
      stream: "/api/sidepanel-web/stream",
      element: "/api/sidepanel-web/element",
      hover: "/api/sidepanel-web/hover",
      navigate: "/api/sidepanel-web/navigate",
      nav: "/api/sidepanel-web/nav",
      start: "/api/sidepanel-web/start",
      viewport: "/api/sidepanel-web/viewport",
      device: "/api/sidepanel-web/device",
      mark: "/api/sidepanel-web/mark",
      marksClear: "/api/sidepanel-web/marks/clear",
      annotations: "/api/sidepanel-web/annotations",
      annotationsCount: "/api/sidepanel-web/annotations/count",
      input: "/api/sidepanel-web/input",
      selection: "/api/sidepanel-web/selection",
      tabs: "/api/sidepanel-web/tabs",
      mobile: "/api/sidepanel-web/mobile",
      freeze: "/api/sidepanel-web/freeze",
      crop: "/api/sidepanel-web/crop",
      marksRemove: "/api/sidepanel-web/marks/remove",
      settings: "/api/sidepanel-web/settings",
      browse: "/api/sidepanel-web/browse"
    };

    /* ------------------------------------------------------------------ *
     * 注释队列：面板（React 树内）→ 草稿（conversation.input.dock 槽位）
     * ------------------------------------------------------------------ */
    const queue = [];
    let flush = null;
    /** Attach one image (base64 draft) without text, used by Insert composites. */
    let attachExtra = null;

    /**
     * `image` is `{ data, mime, name }` with an annotation image as base64. It
     * travels with the text so the writer can attach it to the composer.
     * Insert composites attach separately, after the text, so the chat gets a
     * readable block and one image instead of a path.
     */
    function enqueue(line, image) {
      if (!line) return;
      queue.push({ text: line, image: image || null });
      if (typeof flush === "function") flush();
    }

    /** The conversation service is optional: without it the text still lands. */
    const conversationBridge = { svc: null };
    /** Sessions gives the properly scoped conversation service, like the queue dock does. */
    const sessionsBridge = { svc: null };

    /** Build a browser File from the crop base64 the host returned. */
    function cropFile(image) {
      if (!image || !image.data) return null;
      try {
        if (typeof File !== "function" || typeof atob !== "function") return null;
        const bin = atob(String(image.data));
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
        return new File([bytes], image.name || "annotation.png", { type: image.mime || "image/png" });
      } catch {
        return null;
      }
    }

    /* ------------------------------------------------------------------ *
     * 纯函数工具
     * ------------------------------------------------------------------ */
    const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

    /**
     * Device emulation presets offered in the panel menu. Keys are the contract
     * with the host (lib/service.js DEVICE_PRESETS); labels are localised below.
     * "responsive" = the remote viewport follows the panel, no override.
     */
    const DEVICE_MENU = [
      { id: "responsive", label: "Adaptive (fits the panel)" },
      { id: "desktop", label: "Desktop 1280×800" },
      { id: "laptop", label: "Laptop 1440×900" },
      { id: "tablet", label: "Tablet 768×1024 (iPad)" },
      { id: "mobile", label: "Phone 390×844 (iPhone)" },
      { id: "android", label: "Phone 412×915 (Android)" }
    ];

    const lower = (s) => String(s == null ? "" : s).toLowerCase();

    /** 「button#submit」这种 CSS 选择器写法，比大写 BUTTON 更像代码。 */
    function elementName(el) {
      if (!el) return "element";
      return lower(el.tag) || "element";
    }

    function elementLabel(el) {
      if (!el) return "";
      return elementName(el) + (el.id ? "#" + el.id : "");
    }

    /** 卡片里那行灰字：元素文字优先，其次 class 线索。 */
    function elementSnippet(el) {
      if (!el) return "";
      return String(el.text || el.cls || "").replace(/\s+/g, " ").trim();
    }

    /**
     * The compact block that reaches the chat. The note is the headline (that is
     * the instruction the agent has to act on), then enough identity to find the
     * element in the code, then the page and the structured detail file.
     *
     * HTML, computed styles, geometry and framework source are deliberately not
     * inlined: the annotated page can be large, the chat only needs the intent,
     * and the agent reads the JSON only when it needs to reason about layout.
     */
    function buildLine(el, note, n, file) {
      if (!el) return "";
      const flat = (v) => String(v == null ? "" : v).replace(/\s+/g, " ").trim();
      const label = elementName(el) + (el.id ? "#" + el.id : "") + (el.testId ? "[testid=" + el.testId + "]" : "");
      const said = flat(note).slice(0, 500);
      const text = flat(el.text).slice(0, 60);
      const page = el.page || {};
      const where = [page.title, shortUrl(page.route || page.url)].filter(Boolean).join(" — ");
      const L = [];

      L.push(t("〔标注 ") + (n || 1) + "] " + (said ? '"' + said + '"' : label));
      L.push(t("· 元素：") + label + (text ? " (" + text + ")" : ""));
      if (el.selector) L.push(t("· 选择器：") + el.selector);
      if (where) L.push(t("· 页面：") + where);
      if (file) L.push(t("· 详情 JSON：") + file + "#" + (n || 1));
      return L.join("\n");
    }

    /** 地址栏与状态条只显示 host+path，完整 URL 留在 title 里。 */
    function shortUrl(u) {
      const s = String(u || "");
      if (!s) return "";
      try {
        const x = new URL(s);
        const path = x.pathname === "/" ? "" : x.pathname;
        return x.host + path;
      } catch {
        return s.length > 42 ? s.slice(0, 41) + "…" : s;
      }
    }

    /* Conversation that owns the Browser panel: the server keeps one tab per id.
     * The tab body slot gets no session prop, so the dock writer (mounted in the
     * active conversation) publishes it, and BrowserTab also reads session props
     * if the host passes them. "default" = the single shared tab (old behaviour). */
    const sessionStore = { id: "", subs: new Set() };
    function publishSession(id) {
      if (!id || id === sessionStore.id) return;
      sessionStore.id = id;
      sessionStore.subs.forEach((fn) => { try { fn(id); } catch (e) {} });
    }
    function useSessionId(props, navInfo, domSid) {
      const own = (props && (props.sessionId || (props.session && (props.session.sessionId || props.session.id))))
        || (navInfo && (navInfo.sessionId || (navInfo.tab && navInfo.tab.sessionId))) || "";
      const [pub, setPub] = useState(sessionStore.id);
      useEffect(() => {
        sessionStore.subs.add(setPub);
        setPub(sessionStore.id);
        return () => { sessionStore.subs.delete(setPub); };
      }, []);
      return String(own || domSid || pub || "default").replace(/[^A-Za-z0-9_-]/g, "").slice(0, 64) || "default";
    }
    /* Set by the visible panel; a hidden keepMounted panel must not send its stale id. */
    let activeSid = "default";
    function pfetch(url, init) {
      const o = Object.assign({}, init || {});
      o.headers = Object.assign({}, o.headers, { "x-sidepanel-session": activeSid });
      return fetch(url, o);
    }

    /** 统一带超时的 fetch：服务端在等 Chrome 时可能长时间不回，不能吊死 UI。 */
    async function request(url, init, timeoutMs) {
      const ctl = typeof AbortController === "function" ? new AbortController() : null;
      const timer = ctl ? setTimeout(() => { try { ctl.abort(); } catch {} }, timeoutMs || 15000) : 0;
      try {
        const opts = Object.assign({ cache: "no-store" }, init || {});
        if (ctl) opts.signal = ctl.signal;
        return await pfetch(url, opts);
      } finally {
        if (timer) clearTimeout(timer);
      }
    }

    async function readJson(res) {
      try {
        return await res.json();
      } catch {
        return null;
      }
    }

    /** 错误一律转成一句人话，不把 AbortError / TypeError 直接甩到界面上。 */
    function humanError(e, fallback) {
      if (!e) return fallback || t("未知错误");
      if (e.name === "AbortError") return t("请求超时：后端没有响应");
      const msg = String(e.message || e);
      if (/Failed to fetch|NetworkError|Load failed/i.test(msg)) return t("连不上 DSH 后端（服务是否在运行？）");
      return msg || fallback || t("未知错误");
    }

    /* ------------------------------------------------------------------ *
     * 图标：24×24 feather 风格描边路径，内联 SVG，不依赖字体
     * ------------------------------------------------------------------ */
    const ICONS = {
      back: ["M15 18l-6-6 6-6"],
      forward: ["M9 18l6-6-6-6"],
      reload: ["M21 12a9 9 0 1 1-2.64-6.36", "M21 3v6h-6"],
      arrowRight: ["M5 12h14", "M13 6l6 6-6 6"],
      pen: ["M12 20h9", "M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4z"],
      close: ["M18 6 6 18", "M6 6l12 12"],
      check: ["M20 6 9 17l-5-5"],
      globe: [
        "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z",
        "M3 12h18",
        "M12 3a14 14 0 0 1 4 9 14 14 0 0 1-4 9 14 14 0 0 1-4-9 14 14 0 0 1 4-9z"
      ],
      cursor: ["M4 3l6.5 17 2.3-6.7 6.7-2.3z"],
      alert: [
        "M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z",
        "M12 9v4",
        "M12 17h.01"
      ],
      plug: ["M9 2v6", "M15 2v6", "M6 8h12v3a6 6 0 0 1-12 0z", "M12 17v5"],
      gear: [
        "M12 15.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7z",
        "M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"
      ]
    };

    function Icon(props) {
      const paths = ICONS[props.name];
      if (!paths) return null;
      const size = props.size || 13;
      return h(
        "svg",
        {
          width: size,
          height: size,
          viewBox: "0 0 24 24",
          fill: "none",
          stroke: "currentColor",
          strokeWidth: props.width || 2,
          strokeLinecap: "round",
          strokeLinejoin: "round",
          "aria-hidden": "true",
          focusable: "false"
        },
        paths.map((d, i) => h("path", { key: i, d }))
      );
    }

    /* ------------------------------------------------------------------ *
     * 样式：单段 <style>，全部挂在 .ab- 下
     * ------------------------------------------------------------------ */
    const CSS = `
.ab-root{
  --ab-canvas:#0d1117; --ab-letterbox:#010409; --ab-panel:#161b22; --ab-ctl:#21262d; --ab-hover:#30363d;
  --ab-line:#30363d; --ab-line-soft:#21262d;
  --ab-text:#e6edf3; --ab-muted:#8b949e; --ab-subtle:#7d8590; --ab-faint:#6e7781;
  --ab-accent:#58a6ff; --ab-accent-soft:rgba(88,166,255,.14); --ab-accent-line:rgba(88,166,255,.45);
  --ab-ok:#3fb950; --ab-warn:#d29922; --ab-danger:#f85149;
  /* Ink and edge for the solid warn fill: fixed dark-palette values, so the ratios do not depend on the host theme. */
  --ab-warn-ink:#1b1204; --ab-warn-line:#543c0b;
  --ab-primary:#238636; --ab-primary-hi:#2ea043;
  --ab-r-tag:4px; --ab-r-ctl:6px; --ab-r-surface:8px; --ab-r-float:10px;
  --ab-mono:ui-monospace,SFMono-Regular,Menlo,Consolas,"Liberation Mono",monospace;
  --ab-sans:-apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Hiragino Sans GB","Microsoft YaHei",system-ui,sans-serif;
  position:relative; display:flex; flex-direction:column; box-sizing:border-box;
  width:100%; height:100%; min-width:0; min-height:280px; overflow:hidden;
  background:var(--ab-panel); color:var(--ab-text);
  font-family:var(--ab-sans); font-size:12px; line-height:1.5;
  color-scheme:dark; -webkit-font-smoothing:antialiased; -webkit-tap-highlight-color:transparent;
  container-type:inline-size;
}
.ab-root *{box-sizing:border-box}
.ab-root button{font-family:inherit}
.ab-root :focus-visible{outline:2px solid var(--ab-accent); outline-offset:1px}
.ab-sr{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap;border:0}

/* ---- 顶部：导航行（44 = 28 控件 + 上下 8） ---- */
.ab-bar{flex:none;display:flex;align-items:center;gap:8px;height:44px;padding:0 10px;
  background:var(--ab-panel);border-bottom:1px solid var(--ab-line-soft)}
.ab-nav{flex:none;display:flex;align-items:center;overflow:hidden;
  background:var(--ab-ctl);border:1px solid var(--ab-line);border-radius:var(--ab-r-ctl)}
.ab-nav button{display:grid;place-items:center;width:26px;height:26px;padding:0;border:0;
  background:transparent;color:var(--ab-muted);cursor:pointer;
  transition:background .12s ease,color .12s ease}
.ab-nav button+button{box-shadow:inset 1px 0 0 var(--ab-line-soft)}
.ab-nav button:hover:not(:disabled){background:var(--ab-hover);color:var(--ab-text)}
.ab-nav button:active:not(:disabled){background:#3d444d}
.ab-nav button:disabled{opacity:.38;cursor:default}
.ab-nav button[data-spin="1"] svg{animation:ab-spin .9s linear infinite}

.ab-url{flex:1;min-width:0;display:flex;align-items:center;gap:6px;height:28px;padding:0 8px;
  background:var(--ab-canvas);border:1px solid var(--ab-line);border-radius:var(--ab-r-ctl);
  transition:border-color .12s ease,box-shadow .12s ease}
.ab-url:hover{border-color:#484f58}
.ab-url:focus-within{border-color:#1f6feb;box-shadow:0 0 0 3px rgba(88,166,255,.18)}
.ab-url>svg{flex:none;color:var(--ab-faint)}
.ab-url input{flex:1;min-width:0;padding:0;border:0;background:transparent;color:var(--ab-text);
  font-family:var(--ab-mono);font-size:11px;line-height:1;outline:none}
.ab-url input::placeholder{color:var(--ab-faint);font-family:var(--ab-sans);font-size:11px}

.ab-btn{display:inline-flex;align-items:center;justify-content:center;gap:5px;height:28px;padding:0 10px;
  border:1px solid transparent;border-radius:var(--ab-r-ctl);cursor:pointer;white-space:nowrap;
  font-size:11.5px;font-weight:600;line-height:1;
  transition:background .12s ease,border-color .12s ease,color .12s ease}
.ab-btn:disabled{opacity:.45;cursor:default}
.ab-btn--primary{background:var(--ab-primary);border-color:rgba(240,246,252,.1);color:#fff}
.ab-btn--primary:hover:not(:disabled){background:var(--ab-primary-hi)}
.ab-btn--ghost{background:var(--ab-ctl);border-color:var(--ab-line);color:var(--ab-text);font-weight:500}
.ab-btn--ghost:hover:not(:disabled){background:var(--ab-hover);border-color:#484f58}
.ab-btn--quiet{background:transparent;border-color:transparent;color:var(--ab-muted);font-weight:500}
.ab-btn--quiet:hover:not(:disabled){background:var(--ab-ctl);color:var(--ab-text)}
.ab-btn--icon{width:28px;padding:0}
.ab-btn--sm{height:24px;padding:0 8px;font-size:11px;border-radius:5px}

/* ---- 模式行（34）：标注开关 + 状态，兼作状态条，省掉一条页脚 ---- */
.ab-modes{flex:none;display:flex;align-items:center;gap:8px;height:34px;padding:0 10px;
  background:var(--ab-panel);border-bottom:1px solid var(--ab-line)}
.ab-toggle{display:inline-flex;align-items:center;gap:6px;height:24px;padding:0 9px 0 7px;
  border:1px solid var(--ab-line);border-radius:999px;background:var(--ab-ctl);color:var(--ab-muted);
  font-size:11.5px;font-weight:600;cursor:pointer;
  transition:background .14s ease,border-color .14s ease,color .14s ease}
.ab-toggle:hover:not(:disabled){color:var(--ab-text);border-color:#484f58}
.ab-toggle:disabled{opacity:.4;cursor:default}
.ab-toggle[aria-pressed="true"]{background:var(--ab-accent-soft);border-color:var(--ab-accent-line);color:var(--ab-accent)}
.ab-toggle[aria-pressed="true"]:hover{background:rgba(88,166,255,.22)}

.ab-status{display:flex;align-items:center;gap:6px;min-width:0;margin-left:auto;color:var(--ab-subtle);font-size:11px}
.ab-dot{flex:none;width:6px;height:6px;border-radius:50%;background:var(--ab-faint)}
.ab-dot[data-tone="ok"]{background:var(--ab-ok);box-shadow:0 0 0 3px rgba(63,185,80,.13)}
.ab-dot[data-tone="warn"]{background:var(--ab-warn)}
.ab-dot[data-tone="bad"]{background:var(--ab-danger)}
.ab-status-url{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;
  font-family:var(--ab-mono);font-size:10px;color:var(--ab-subtle)}
.ab-status-title{display:none;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;
  color:var(--ab-faint);font-size:10.5px}
.ab-status-sep{display:none;flex:none;color:var(--ab-line);font-size:10px}
.ab-count{flex:none;display:inline-flex;align-items:center;height:16px;padding:0 6px;border-radius:999px;
  background:var(--ab-ctl);color:var(--ab-muted);
  font-size:10px;font-variant-numeric:tabular-nums;letter-spacing:.02em}
.ab-toast{display:inline-flex;align-items:center;gap:5px;min-width:0;color:var(--ab-ok);font-size:11px;
  font-weight:600;animation:ab-toast-in .22s ease-out both}
.ab-toast span{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}

/* Stale-build notice: an opaque --ab-warn fill keeps 7.3:1 text and a 4.1:1 edge,
   where a translucent amber over a light surface sat at 1.7:1. The fallbacks are
   for the .ab2 carriers, which do not inherit the --ab-* tokens declared above. */
.ab-build{flex:none;display:flex;align-items:center;gap:6px;flex-wrap:wrap;min-height:34px;padding:6px 10px;
  background:var(--ab-warn,#d29922);color:var(--ab-warn-ink,#1b1204);
  border-bottom:1px solid var(--ab-warn-line,#543c0b);
  font-family:var(--ab-sans);font-size:11px;line-height:1.35;font-weight:600}
.ab-build span{min-width:0;overflow-wrap:anywhere}
.ab-build svg{flex:none}
.ab-build :focus-visible{outline:2px solid var(--ab-warn-ink,#1b1204);outline-offset:1px}
.ab-build-vers{font-weight:500;opacity:.85;white-space:nowrap}
.ab-build-copied{flex:none;font-weight:600}
.ab-build-copy{flex:none;height:26px;min-width:26px;padding:0 8px;border:1px solid var(--ab-warn-line,#543c0b);
  border-radius:var(--ab-r-tag,4px);background:transparent;color:inherit;
  font-family:var(--ab-mono,ui-monospace,monospace);font-size:10.5px;cursor:pointer}
.ab-build-copy:hover{background:color-mix(in srgb,var(--ab-warn-ink,#1b1204) 14%,transparent)}

/* ---- 画面区：letterbox 里放等比缩放后的截图 ---- */
.ab-stage{position:relative;flex:1;min-height:0;display:flex;align-items:center;justify-content:center;
  background:var(--ab-letterbox);
  background-image:radial-gradient(120% 76% at 50% -6%,rgba(88,166,255,.07) 0%,rgba(88,166,255,0) 62%);
  overflow:hidden}
.ab-stage[data-armed="1"]{box-shadow:inset 0 0 0 1px rgba(88,166,255,.34)}
.ab-frame{position:relative;flex:none;overflow:hidden;border-radius:2px;background:var(--ab-canvas);
  box-shadow:0 0 0 1px rgba(240,246,252,.07),0 10px 30px rgba(1,4,9,.5)}
.ab-frame img{display:block;width:100%;height:100%;object-fit:fill;
  -webkit-user-drag:none;user-select:none}
.ab-frame[data-armed="1"]{cursor:crosshair}

/* 落点圆钉：18px 环 + 实心点，点一次就有「咬住」的手感 */
.ab-pin{position:absolute;width:18px;height:18px;margin:-9px 0 0 -9px;border-radius:50%;
  border:2px solid var(--ab-accent);background:rgba(88,166,255,.16);pointer-events:none;
  box-shadow:0 0 0 3px rgba(88,166,255,.14),0 4px 10px rgba(1,4,9,.55)}
.ab-pin::after{content:"";position:absolute;inset:4px;border-radius:50%;background:var(--ab-accent)}
.ab-pin[data-pending="1"]{border-style:dashed;border-color:rgba(88,166,255,.75);background:transparent;
  animation:ab-pin-wait 1s ease-in-out infinite}
.ab-pin[data-pending="1"]::after{display:none}

/* 顶部提示胶囊：只在标注模式出现，明确「现在点画面有用」 */
.ab-hint{position:absolute;left:10px;top:10px;z-index:3;display:flex;align-items:center;gap:6px;
  height:24px;max-width:calc(100% - 20px);padding:0 9px;border-radius:999px;
  background:rgba(1,4,9,.78);border:1px solid var(--ab-accent-line);color:var(--ab-accent);
  font-size:10.5px;font-weight:600;pointer-events:none;
  -webkit-backdrop-filter:blur(8px);backdrop-filter:blur(8px);animation:ab-fade-in .16s ease-out both}
.ab-hint span{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.ab-kbd{flex:none;display:inline-flex;align-items:center;height:15px;padding:0 4px;border-radius:3px;
  border:1px solid rgba(139,148,158,.3);background:rgba(139,148,158,.1);
  font-family:var(--ab-mono);font-size:9.5px;font-weight:500;color:var(--ab-muted)}
.ab-hint .ab-kbd{border-color:rgba(88,166,255,.35);background:rgba(88,166,255,.1);color:#a5d6ff}

/* 导航/加载进度：2px 不确定进度条，压在画面顶部，不遮内容 */
.ab-progress{position:absolute;left:0;right:0;top:0;height:2px;z-index:3;overflow:hidden;
  background:rgba(88,166,255,.1)}
.ab-progress i{position:absolute;top:0;bottom:0;width:38%;border-radius:2px;background:var(--ab-accent);
  animation:ab-indet 1.15s ease-in-out infinite}

/* 居中态：连接中 / 未连接 / 空页面 共用一套骨架，只换 art 与文案 */
.ab-center{position:absolute;inset:0;z-index:2;display:flex;align-items:center;justify-content:center;padding:16px}
.ab-empty{display:flex;flex-direction:column;align-items:center;gap:9px;max-width:292px;text-align:center}
.ab-empty-art{display:grid;place-items:center;width:52px;height:52px;border-radius:12px;
  border:1px dashed var(--ab-line);background:var(--ab-canvas);color:var(--ab-muted)}
.ab-empty-art[data-tone="bad"]{border-color:rgba(248,81,73,.45);background:rgba(248,81,73,.07);color:var(--ab-danger)}
.ab-empty-title{font-size:13px;font-weight:600;letter-spacing:.01em;color:var(--ab-text)}
.ab-empty-body{margin:0;color:var(--ab-muted);font-size:11.5px;line-height:1.65;text-wrap:pretty}
.ab-empty-err{max-width:100%;max-height:76px;overflow:auto;padding:6px 8px;border-radius:6px;
  border:1px solid rgba(248,81,73,.35);background:rgba(248,81,73,.08);color:#ffa198;
  font-family:var(--ab-mono);font-size:10.5px;line-height:1.5;text-align:left;word-break:break-word}
.ab-empty-tip{margin-top:1px;color:var(--ab-faint);font-size:10.5px;line-height:1.65;text-wrap:pretty}
.ab-empty .ab-btn{margin-top:3px}

/* ---- 浏览器设置：Chrome 路径 / CDP 端点。桌面版 DSH 里没有别的入口，
   所以从错误态直接给一个按钮，而不是只写一句「去设置里改」 ---- */
.ab-modal{position:absolute;inset:0;z-index:30;display:flex;align-items:center;justify-content:center;
  padding:14px;background:rgba(1,4,9,.64);-webkit-backdrop-filter:blur(2px);backdrop-filter:blur(2px);
  animation:ab-fade-in .14s ease-out both}
.ab-modal-card{display:flex;flex-direction:column;gap:10px;width:100%;max-width:344px;max-height:100%;
  overflow:auto;padding:12px;border-radius:var(--ab-r-float);border:1px solid var(--ab-line);
  background:var(--ab-panel);box-shadow:0 20px 44px rgba(1,4,9,.72)}
.ab-modal-head{display:flex;align-items:center;gap:8px}
.ab-modal-title{flex:1;min-width:0;font-size:12.5px;font-weight:600;color:var(--ab-text)}
.ab-field{display:flex;flex-direction:column;gap:4px}
.ab-field-label{font-size:10px;font-weight:600;letter-spacing:.04em;text-transform:uppercase;color:var(--ab-muted)}
.ab-input{width:100%;height:28px;padding:0 8px;border:1px solid var(--ab-line);border-radius:var(--ab-r-ctl);
  background:var(--ab-canvas);color:var(--ab-text);font-family:var(--ab-mono);font-size:11px;outline:none;
  transition:border-color .12s ease,box-shadow .12s ease}
.ab-input::placeholder{color:var(--ab-faint);font-family:var(--ab-sans)}
.ab-input:focus{border-color:#1f6feb;box-shadow:0 0 0 3px rgba(88,166,255,.2)}
.ab-field-hint{color:var(--ab-faint);font-size:10.5px;line-height:1.55;text-wrap:pretty}
.ab-chips{display:flex;flex-wrap:wrap;gap:4px}
.ab-chip{max-width:100%;height:22px;padding:0 7px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;
  border:1px solid var(--ab-line);border-radius:999px;background:var(--ab-ctl);color:var(--ab-muted);
  font-family:var(--ab-mono);font-size:10px;cursor:pointer}
.ab-chip:hover{border-color:var(--ab-accent-line);color:var(--ab-accent)}
.ab-check{display:flex;align-items:center;gap:7px;font-size:11.5px;color:var(--ab-text);cursor:pointer}
.ab-check input{width:13px;height:13px;margin:0;accent-color:var(--ab-accent)}
.ab-modal-acts{display:flex;align-items:center;gap:6px;margin-top:2px}
.ab-modal-acts .ab-btn--quiet{margin-right:auto}
.ab-modal-err{padding:6px 8px;border-radius:6px;border:1px solid rgba(248,81,73,.35);
  background:rgba(248,81,73,.08);color:#ffa198;font-family:var(--ab-mono);font-size:10.5px;
  line-height:1.5;word-break:break-word}
/* 设置里的软提示：面板 token 在暗色载体里已经满足对比度（5.5:1） */
.ab-note-warn{display:flex;gap:6px;align-items:flex-start;padding:6px 8px;border-radius:var(--ab-r-ctl);
  background:color-mix(in srgb,var(--ab-warn) 16%,transparent);color:var(--ab-warn);
  font-size:10.5px;line-height:1.5;word-break:break-word}

/* 有画面时的错误：底部红条，不把画面挤走 */
.ab-banner{position:absolute;left:10px;right:10px;bottom:10px;z-index:5;display:flex;align-items:flex-start;gap:7px;
  padding:8px 9px;border-radius:var(--ab-r-surface);border:1px solid rgba(248,81,73,.4);
  background:rgba(45,18,21,.96);color:#ffa198;font-size:11px;line-height:1.5;
  box-shadow:0 10px 24px rgba(1,4,9,.5);animation:ab-toast-in .18s ease-out both}
.ab-banner-text{flex:1;min-width:0;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.ab-banner-acts{flex:none;display:flex;align-items:center;gap:2px}
.ab-banner .ab-btn--sm{color:#ffdcd7}
.ab-banner .ab-btn--sm:hover{background:rgba(255,255,255,.09)}

/* ---- 浮动备注卡：窄/小画面贴底，宽画面贴着落点 ---- */
.ab-card{position:absolute;z-index:4;display:flex;flex-direction:column;gap:8px;padding:10px;
  border-radius:var(--ab-r-float);border:1px solid var(--ab-line);
  background:rgba(22,27,34,.985);box-shadow:0 16px 36px rgba(1,4,9,.66);
  -webkit-backdrop-filter:blur(10px) saturate(1.1);backdrop-filter:blur(10px) saturate(1.1)}
.ab-card--dock{left:10px;right:10px;bottom:10px}
.ab-card--dock-top{left:10px;right:10px;top:10px}
.ab-card--anchor{width:340px;max-width:calc(100% - 20px)}
.ab-card-head{display:flex;align-items:center;gap:6px;min-width:0}
.ab-tag{flex:none;display:inline-flex;align-items:center;max-width:58%;height:18px;padding:0 6px;
  border-radius:var(--ab-r-tag);border:1px solid var(--ab-accent-line);background:var(--ab-accent-soft);
  color:var(--ab-accent);font-family:var(--ab-mono);font-size:10.5px;font-weight:600;
  overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.ab-snippet{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;
  color:var(--ab-muted);font-size:11px}
.ab-dims{display:none;flex:none;color:var(--ab-faint);font-family:var(--ab-mono);font-size:10px;font-variant-numeric:tabular-nums}
.ab-x{flex:none;display:grid;place-items:center;width:20px;height:20px;padding:0;border:0;border-radius:5px;
  background:transparent;color:var(--ab-faint);cursor:pointer}
.ab-x:hover{background:var(--ab-ctl);color:var(--ab-text)}
.ab-note{width:100%;height:30px;padding:0 9px;border:1px solid var(--ab-line);border-radius:var(--ab-r-ctl);
  background:var(--ab-canvas);color:var(--ab-text);font-family:inherit;font-size:12px;outline:none;
  transition:border-color .12s ease,box-shadow .12s ease}
.ab-note::placeholder{color:var(--ab-faint)}
.ab-note:focus{border-color:#1f6feb;box-shadow:0 0 0 3px rgba(88,166,255,.2)}
.ab-will{display:flex;align-items:baseline;gap:5px;min-width:0;line-height:1.3;color:var(--ab-faint);font-size:10px}
.ab-will b{flex:none;font-weight:500;letter-spacing:.02em}
.ab-will span{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;
  font-family:var(--ab-mono);font-size:10px;color:var(--ab-subtle)}
.ab-acts{display:flex;align-items:center;gap:6px}
.ab-acts-hint{margin-right:auto;color:var(--ab-faint);font-size:10px;white-space:nowrap}

@container (min-width:640px){
  .ab-status-title{display:block;max-width:42%}
  .ab-status-sep{display:block}
}

/* ---- 动效 ---- */
@keyframes ab-spin{to{transform:rotate(360deg)}}
@keyframes ab-blink{0%,100%{opacity:1}50%{opacity:.35}}
@keyframes ab-pin-wait{0%,100%{box-shadow:0 0 0 3px rgba(88,166,255,.1)}50%{box-shadow:0 0 0 7px rgba(88,166,255,.05)}}
@keyframes ab-indet{0%{left:-38%}100%{left:100%}}
@keyframes ab-toast-in{from{opacity:0;transform:translateY(2px)}to{opacity:1;transform:none}}
@keyframes ab-fade-in{from{opacity:0}to{opacity:1}}
.ab-spin{flex:none;display:inline-block;width:18px;height:18px;border-radius:50%;
  border:2px solid rgba(88,166,255,.22);border-top-color:var(--ab-accent);animation:ab-spin .8s linear infinite}
.ab-spin--sm{width:11px;height:11px;border-width:1.5px}

/* ---- ≥520px：宽侧栏。内容放宽内距，状态条补页面标题，卡片显示元素尺寸 ---- */
@container (min-width:520px){
  .ab-bar{padding:0 14px}
  .ab-modes{padding:0 14px}
  .ab-dims{display:block}
  .ab-card--anchor{width:368px}
  .ab-empty{max-width:340px}
  .ab-empty-body{font-size:12px}
  .ab-empty-title{font-size:13.5px}
}
@media (prefers-reduced-motion:reduce){
  .ab-root *{animation:none!important;transition:none!important}
}

/* ---- 自适应：面板自身变窄时收紧控件（容器查询，作用于 .ab-root） ---- */
.ab-root{container-type:inline-size}
@container (max-width: 460px){
  .ab-bar{gap:4px}
  .ab-btn{padding:0 7px}
  .ab-nav button{width:24px}
  .ab-addr{padding:0 7px}
}
@container (max-width: 360px){
  .ab-bar{gap:3px}
  .ab-btn{padding:0 5px;font-size:10px}
  /* 极窄时「标注」只留图标，避免文字被挤成竖排 */
  .ab-toggle span{display:none}
  .ab-toggle{padding:0 6px}
}
/* 任何宽度下按钮文字都不换行 */
.ab-btn,.ab-toggle{white-space:nowrap}

/* 待插入队列（多选） */
.ab-held{display:flex;flex-wrap:wrap;gap:4px;padding:2px 2px 0}
.ab-held-chip{display:inline-flex;align-items:center;gap:4px;height:20px;padding:0 4px 0 7px;border-radius:999px;
  background:rgba(88,166,255,.16);border:1px solid rgba(88,166,255,.45);color:#58a6ff;font-size:10px;font-weight:600}
.ab-held-x{cursor:pointer;opacity:.75;padding:0 2px;font-weight:700}
.ab-held-x:hover{opacity:1;color:#f85149}
`;

    /** 从 JPEG 字节里读宽高：只扫 SOF 段，避免为了尺寸去整图 decode。 */
    function jpegSize(bytes) {
      try {
        let i = 2;
        while (i < bytes.length - 9) {
          if (bytes[i] !== 0xFF) { i += 1; continue; }
          const m = bytes[i + 1];
          if (m === 0xC0 || m === 0xC1 || m === 0xC2 || m === 0xC3) {
            const h = (bytes[i + 5] << 8) | bytes[i + 6];
            const w = (bytes[i + 7] << 8) | bytes[i + 8];
            if (w > 0 && h > 0) return { w, h };
            break;
          }
          if (m === 0xD8 || m === 0xD9) { i += 2; continue; }
          const len = (bytes[i + 2] << 8) | bytes[i + 3];
          i += 2 + len;
        }
      } catch {}
      return null;
    }

    function ensureStyle() {
      // 旧版本注入的样式没有 id 版本号，留着会和新规则打架（同名类）
      const legacy = document.getElementById(LEGACY_STYLE_ID);
      if (legacy && legacy.parentNode) legacy.parentNode.removeChild(legacy);
      const style = document.getElementById(STYLE_ID);
      if (style) {
        if (style.textContent !== CSS) style.textContent = CSS;
        return;
      }
      const el = document.createElement("style");
      el.id = STYLE_ID;
      el.textContent = CSS;
      document.head.appendChild(el);
    }

    /* ------------------------------------------------------------------ *
     * 面板
     * ------------------------------------------------------------------ */
    function PanelTab(props) {
      // Navigation the right-sidebar handed us: { params: {url}, revision }.
      // Chat links and "open in sidebar" both land here as params.url.
      const navInfo = typeof (props && props.useTabInfo) === "function" ? props.useTabInfo() : null;
      const tabVisible = !navInfo || !navInfo.tab || navInfo.tab.visible !== false;
      const visible = (!props || props.visible !== false) && tabVisible;
      ensureStyle();

      const tabNav = (navInfo && navInfo.tab && navInfo.tab.navigation) || null;
      const navUrl = typeof (props && props.initialUrl) === "string" && props.initialUrl
        ? props.initialUrl
        : (tabNav && tabNav.params && typeof tabNav.params.url === "string" ? tabNav.params.url : "");
      const navRevision = tabNav ? (tabNav.revision || 0) : 0;

      const [status, setStatus] = useState(null); // 原始 /status 响应
      const [frame, setFrame] = useState(null); // {url,w,h} 截图（blob URL）
      const [stage, setStage] = useState({ w: 0, h: 0 });
      const [url, setUrl] = useState("");
      const [armed, setArmed] = useState(false); // 标注模式
      /* Annotate mode freezes page animations; leaving the panel must unfreeze it. */
      useEffect(() => {
        if (!armed) return undefined;
        return () => {
          request(ROUTES.freeze, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ on: false }) }, 4000).catch(() => {});
        };
      }, [armed]);
      useEffect(() => {
        if (armed && !visible) setArmed(false);
      }, [armed, visible]);
      const [pick, setPick] = useState(null); // 已选元素
      const [pin, setPin] = useState(null); // {fx,fy} 落点（画布比例）
      const [pending, setPending] = useState(null); // 取元素中的落点
      const [note, setNote] = useState("");
      const [err, setErr] = useState(""); // 画面层错误（红条）
      const [bootErr, setBootErr] = useState(""); // 连接层错误（居中态）
      const [shotErr, setShotErr] = useState("");
      const [busy, setBusy] = useState("");
      const [count, setCount] = useState(0);
      const [tabs, setTabs] = useState([]);
      const [, setSelText] = useState("");
      const [streamEpoch, setStreamEpoch] = useState(0);
      const [device, setDevice] = useState("responsive");
      const [wanted, setWanted] = useState(navUrl);
      // Address-bar suggestions: the URLs this tab opened (or was opened at),
      // newest first. The /status poll below feeds it, so redirects and
      // in-page links land here too.
      const [recent, setRecent] = useState([]);
      const [recentId] = useState(() => "sp-recent-" + Math.random().toString(36).slice(2, 10));
      const [menuOpen, setMenuOpen] = useState(false);
      const [cfgOpen, setCfgOpen] = useState(false);
      const [cfgBusy, setCfgBusy] = useState("");
      const [cfgErr, setCfgErr] = useState("");
      const [cfgInfo, setCfgInfo] = useState(null);
      const [cfgDraft, setCfgDraft] = useState({ chromePath: "", wsUrl: "", cdpUrl: "", autoLaunch: true, headless: true, humanMode: true, locale: "", ua: "", timezone: "" });
      const [held, setHeld] = useState([]);
      const lastPtRef = useRef(null);
      const [toast, setToast] = useState(null);
      const [pollMs, setPollMs] = useState(1200);
      const [cardPos, setCardPos] = useState(null);

      const rootRef = useRef(null);
      const stageRef = useRef(null);
      const cardRef = useRef(null);
      const toggleRef = useRef(null);
      const urlTouched = useRef(false);
      const frameRef = useRef(null);
      const frameUrlRef = useRef("");
      const inflight = useRef(false);
      const aliveRef = useRef(true);
      // CSS-pixel viewport of the remote page. Screenshot/screencast pixels are
      // CSS px × DPR (and screencast may downscale), so input coordinates must
      // map against this, not against the image size.
      const vpRef = useRef({ w: 0, h: 0 });

      /**
       * Canvas fraction → remote CSS pixel. Never use the screenshot's own
       * pixel size here: it is DPR-scaled and the screencast may downscale it.
       */
      const remotePoint = useCallback((fx, fy) => {
        const f = frameRef.current;
        const vp = vpRef.current;
        const w = vp && vp.w > 0 ? vp.w : f ? f.w : 0;
        const h = vp && vp.h > 0 ? vp.h : f ? f.h : 0;
        return { x: Math.round(fx * w), y: Math.round(fy * h) };
      }, []);

      const page = (status && status.page) || null;
      // browserUp：浏览器进程连上了（page 可能还是 about:blank）
      const browserUp = !!(status && status.ok === true);
      // connected：真的有页面可看（才允许截图/标注）
      const connected = !!(page && page.url && page.url !== "about:blank");
      const booting = !status && !bootErr;

      /* ---------- 尺寸：宿主容器可能不给高度，逐级向上找一个真有尺寸的祖先 ---------- */
      useEffect(() => {
        const el = rootRef.current;
        if (!el) return;
        let applied = 0;
        let lastW = 0;
        let lastH = 0;
        let raf = 0;
        const targets = [];
        let node = el.parentElement;
        for (let i = 0; node && i < 4; i += 1) {
          targets.push(node);
          node = node.parentElement;
        }
        const sync = () => {
          let w = 0;
          let h = 0;
          for (let i = 0; i < targets.length; i += 1) {
            const r = targets[i].getBoundingClientRect();
            if (r.width > 24 && r.height > 24) {
              w = r.width;
              h = r.height;
              break;
            }
          }
          if (!w || !h) return;
          const W = Math.round(w);
          const H = Math.round(h);
          if (W === lastW && H === lastH) return;
          if (applied > 60) return; // 父级随子级变化的病态布局：别再互相推高
          applied += 1;
          lastW = W;
          lastH = H;
          el.style.width = W + "px";
          el.style.height = H + "px";
        };
        const schedule = () => {
          if (raf) return;
          raf = requestAnimationFrame(() => {
            raf = 0;
            sync();
          });
        };
        sync();
        const ro = typeof ResizeObserver === "function" ? new ResizeObserver(schedule) : null;
        if (ro) targets.forEach((t) => ro.observe(t));
        window.addEventListener("resize", schedule);
        const late = setTimeout(schedule, 140); // 宿主完成挂载后再补一次
        return () => {
          if (ro) ro.disconnect();
          window.removeEventListener("resize", schedule);
          clearTimeout(late);
          if (raf) cancelAnimationFrame(raf);
        };
      }, [visible]);

      /* ---------- 画面区尺寸（决定 frame 的等比缩放） ---------- */
      useEffect(() => {
        const el = stageRef.current;
        if (!el) return;
        const sync = () => {
          const w = el.clientWidth;
          const h = el.clientHeight;
          setStage((s) => (s.w === w && s.h === h ? s : { w, h }));
        };
        sync();
        const ro = typeof ResizeObserver === "function" ? new ResizeObserver(sync) : null;
        if (ro) ro.observe(el);
        window.addEventListener("resize", sync);
        return () => {
          if (ro) ro.disconnect();
          window.removeEventListener("resize", sync);
        };
      }, []);

      /* 面板尺寸 → 远端页面视口；切标签/导航后也要重新下发（否则新页仍是默认视口） */
      const reapplyViewport = useCallback(() => {
        // A pinned device preset owns the viewport; the panel must not fight it.
        if (device !== "responsive") return;
        // 直接量舞台元素的真实内框，避免 state 还没更新时下发旧尺寸
        const el = stageRef.current;
        const w = el ? el.clientWidth : stage.w;
        const h = el ? el.clientHeight : stage.h;
        if (!(w >= 120 && h >= 120)) return;
        vpRef.current = { w: Math.round(w), h: Math.round(h) };
        fetch(ROUTES.viewport, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ width: Math.round(w), height: Math.round(h), dpr: 1 })
        }).catch(() => {});
      }, [stage.w, stage.h, device]);

      /* 面板尺寸变化就重新下发视口（ResizeObserver 比 state 更即时） */
      useEffect(() => {
        if (!connected) return undefined;
        const el = stageRef.current;
        let timer = 0;
        const kick = () => {
          clearTimeout(timer);
          timer = setTimeout(reapplyViewport, 240);
        };
        kick();
        const ro = typeof ResizeObserver === "function" ? new ResizeObserver(kick) : null;
        if (ro && el) ro.observe(el);
        window.addEventListener("resize", kick);
        return () => {
          clearTimeout(timer);
          if (ro) ro.disconnect();
          window.removeEventListener("resize", kick);
        };
      }, [connected, reapplyViewport]);

      useEffect(() => {
        frameRef.current = frame;
      }, [frame]);

      useEffect(() => {
        aliveRef.current = true;
        return () => {
          aliveRef.current = false;
          if (frameUrlRef.current) URL.revokeObjectURL(frameUrlRef.current);
          frameUrlRef.current = "";
        };
      }, []);

      /* ---------- 状态轮询：只在 tab 可见时跑；隐藏 tab 不该继续敲后端 ---------- */
      const sameStatus = (a, b) => {
        if (a === b) return true;
        if (!a || !b) return false;
        try { return JSON.stringify(a) === JSON.stringify(b); } catch { return false; }
      };
      const applyStatus = useCallback((d) => {
        if (!d || typeof d !== "object") return;
        // Keep the previous object when nothing changed: a new one re-renders the
        // whole panel every poll, ~20 times a minute while idle.
        setStatus((prev) => (sameStatus(prev, d) ? prev : d));
        setBootErr(d.ok === false ? String(d.lastError || t("浏览器没有连上")) : "");
        const next = Number(d.config && d.config.pollMs);
        if (Number.isFinite(next)) setPollMs(clamp(Math.round(next), 400, 5000));
        const vp = d.viewport;
        if (vp && Number(vp.w) > 0 && Number(vp.h) > 0) vpRef.current = { w: Number(vp.w), h: Number(vp.h) };
        if (d.device && typeof d.device.preset === "string") setDevice(d.device.preset);
        const p = d.page;
        if (!urlTouched.current && p && p.url && p.url !== "about:blank") setUrl(p.url);
      }, []);

      const refreshStatus = useCallback(async (timeout) => {
        try {
          const res = await request(ROUTES.status, null, timeout || 15000);
          const d = await readJson(res);
          if (aliveRef.current) applyStatus(d);
          return d;
        } catch (e) {
          if (aliveRef.current) setBootErr((prev) => prev || humanError(e, t("状态查询失败")));
          return null;
        }
      }, [applyStatus]);

      useEffect(() => {
        if (!visible) return undefined;
        let alive = true;
        let timer = 0;
        const tick = async () => {
          if (!alive) return;
          if (!document.hidden) await refreshStatus();
          if (alive) timer = setTimeout(tick, 3000);
        };
        tick();
        return () => {
          alive = false;
          clearTimeout(timer);
        };
      }, [visible, refreshStatus]);

      /* ---------- 画面：后台预取成 blob，加载完成才换 src（不闪白、不错帧） ---------- */
      const loadFrame = useCallback(async () => {
        if (inflight.current) return;
        inflight.current = true;
        try {
          const res = await request(ROUTES.shot + "?t=" + Date.now(), null, 12000);
          if (!res.ok) {
            const body = await readJson(res);
            throw new Error((body && (body.error || body.lastError)) || t("画面获取失败（HTTP ") + res.status + ")");
          }
          const type = res.headers.get("content-type") || "";
          if (type.indexOf("image/") !== 0) throw new Error(t("画面接口返回的不是图片"));
          const blob = await res.blob();
          if (!aliveRef.current) return;
          const objUrl = URL.createObjectURL(blob);
          const probe = new Image();
          probe.onload = () => {
            if (!aliveRef.current) {
              URL.revokeObjectURL(objUrl);
              return;
            }
            const prev = frameUrlRef.current;
            frameUrlRef.current = objUrl;
            setFrame({ url: objUrl, w: probe.naturalWidth || 1, h: probe.naturalHeight || 1 });
            setShotErr("");
            if (prev) setTimeout(() => URL.revokeObjectURL(prev), 2000);
          };
          probe.onerror = () => {
            URL.revokeObjectURL(objUrl);
            if (aliveRef.current) setShotErr(t("画面解码失败"));
          };
          probe.src = objUrl;
        } catch (e) {
          if (aliveRef.current) setShotErr(humanError(e, t("画面获取失败")));
        } finally {
          inflight.current = false;
        }
      }, []);

      /* 推流优先：SSE 收到帧就不再用 450ms 轮询（那玩意儿每帧 53ms 截图，卡） */
      const [streaming, setStreaming] = useState(false);
      const streamingRef = useRef(false);
      useEffect(() => { streamingRef.current = streaming; }, [streaming]);
      useEffect(() => {
        if (!visible || !connected) { setStreaming(false); return undefined; }
        if (typeof EventSource !== "function") return undefined;
        let src = null;
        let alive = true;
        try {
          src = new EventSource(ROUTES.stream + "?s=" + encodeURIComponent(props.sid || activeSid));
        } catch {
          return undefined;
        }
        src.onopen = () => { if (alive) setStreaming(true); };
        src.onerror = () => { if (alive) setStreaming(false); };
        src.onmessage = (ev) => {
          if (!alive || !ev || !ev.data || ev.data.length < 200) return;
          try {
            const bin = atob(ev.data);
            const arr = new Uint8Array(bin.length);
            for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
            const url = URL.createObjectURL(new Blob([arr], { type: "image/jpeg" }));
            const prev = frameUrlRef.current;
            frameUrlRef.current = url;
            const dim = jpegSize(arr) || frameRef.current || { w: 0, h: 0 };
            setFrame({ url, w: dim.w, h: dim.h });
            if (prev) setTimeout(() => URL.revokeObjectURL(prev), 1500);
          } catch {}
        };
        return () => { alive = false; try { src.close(); } catch {} };
      }, [visible, connected, streamEpoch]);

      useEffect(() => {
        if (!visible || !connected || streaming) return undefined;
        let alive = true;
        let timer = 0;
        const tick = async () => {
          if (!alive) return;
          if (!document.hidden) await loadFrame();
          // 标注模式下调快到 450ms：否则悬停白框要等一整轮轮询才看得到
          if (alive) timer = setTimeout(tick, armed ? Math.min(pollMs, 450) : pollMs);
        };
        tick();
        const onVis = () => {
          if (!document.hidden && alive) loadFrame();
        };
        document.addEventListener("visibilitychange", onVis);
        return () => {
          alive = false;
          clearTimeout(timer);
          document.removeEventListener("visibilitychange", onVis);
        };
      }, [visible, connected, pollMs, loadFrame, armed, streaming]);

      /* ---------- 动作 ---------- */
      const start = useCallback(async () => {
        setBusy("start");
        setBootErr("");
        try {
          const res = await request(ROUTES.start, { method: "POST" }, 25000);
          const d = await readJson(res);
          if (d && d.ok) {
            applyStatus(d);
            // Callers («open a visible window») need to know whether this worked
            // instead of assuming it did.
            return d;
          }
          setBootErr(
            (d && (d.lastError || d.error)) || t("启动失败（HTTP ") + res.status + ")"
          );
          return null;
        } catch (e) {
          setBootErr(humanError(e, t("启动失败")));
          return null;
        } finally {
          setBusy("");
          refreshStatus();
        }
      }, [applyStatus, refreshStatus]);

      /* ---------- 浏览器设置：Chrome 路径 / CDP 端点 ---------- */
      // 桌面版 DSH 里插件 config 没有可用的编辑入口，所以面板自己留一个：
      // GET 拿当前值与本机能找到的浏览器，POST 写覆盖文件后重连。
      const openSettings = useCallback(async () => {
        setCfgOpen(true);
        setCfgErr("");
        setCfgBusy("load");
        try {
          const res = await request(ROUTES.settings, null, 15000);
          const d = await readJson(res);
          if (!aliveRef.current) return;
          if (d && d.ok === false) throw new Error(String(d.error || t("读取设置失败")));
          const c = (d && d.config) || {};
          setCfgDraft({
            chromePath: String(c.chromePath || ""),
            wsUrl: String(c.wsUrl || ""),
            cdpUrl: String(c.cdpUrl || ""),
            autoLaunch: c.autoLaunch !== false,
            headless: c.headless !== false,
            humanMode: c.humanMode !== false,
            locale: String(c.locale || ""),
            ua: String(c.ua || ""),
            timezone: String(c.timezone || "")
          });
          setCfgInfo(d || null);
        } catch (e) {
          if (aliveRef.current) setCfgErr(humanError(e, t("读取设置失败")));
        } finally {
          if (aliveRef.current) setCfgBusy("");
        }
      }, []);

      const saveSettings = useCallback(async (reset) => {
        setCfgBusy("save");
        setCfgErr("");
        try {
          const body = reset ? { reset: true } : { patch: cfgDraft };
          const res = await request(
            ROUTES.settings,
            { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) },
            20000
          );
          const d = await readJson(res);
          if (!d || d.ok === false) throw new Error((d && d.error) || t("保存失败（HTTP ") + res.status + ")");
          if (!aliveRef.current) return;
          setCfgInfo((prev) => ({ ...(prev || {}), config: d.config, overrides: d.overrides }));
          setCfgOpen(false);
          setToast({ key: Date.now(), text: t("浏览器设置已保存，正在重连…") });
          await start();
        } catch (e) {
          if (aliveRef.current) setCfgErr(humanError(e, t("保存失败")));
        } finally {
          if (aliveRef.current) setCfgBusy("");
        }
      }, [cfgDraft, start]);

      /**
       * «Obre una finestra visible»: a captcha or a 2FA prompt cannot be solved
       * in a headless window, and starting over would throw the login away.
       * If the browser is already visible we reuse it; otherwise the settings
       * route restarts it on the SAME profileDir (cookies survive) and we reopen
       * the page the user was looking at. It only changes the window mode: a
       * humanMode the user turned off stays off across this restart (T10-F2).
       */
      const openVisibleWindow = useCallback(async () => {
        setMenuOpen(false);
        const target = String((status && status.page && status.page.url) || url || "").trim();
        const alreadyVisible = !!(status && status.config && status.config.headless === false);
        if (alreadyVisible && connected) {
          // Nothing to restart: the window is already there, just say where.
          setToast({ key: Date.now(), text: t("已经有一个可见窗口：在那个窗口里完成验证码 / 两步验证。") });
          return;
        }
        setBusy("visible");
        setErr("");
        try {
          const res = await request(
            ROUTES.settings,
            {
              method: "POST",
              headers: { "content-type": "application/json" },
              // Only the window mode changes: whoever turned human mode off keeps
              // it off across this restart (it is not a "fix my fingerprint" button).
              body: JSON.stringify({ patch: { headless: false } })
            },
            20000
          );
          const d = await readJson(res);
          if (!d || d.ok === false) throw new Error((d && d.error) || t("打开可见窗口失败"));
          if (aliveRef.current) setToast({ key: Date.now(), text: t("正在用同一个 profile 重启为可见窗口…") });
          // The settings route shuts the launched browser down; start() brings it
          // back with the new overrides and the same profileDir.
          const started = await start();
          // Only claim success when this plugin launched a browser and that
          // browser is visible: an attached external endpoint (info.launched is
          // null) cannot give the user a window, so keep the error instead.
          const launchedVisible = !!(started && started.ok && started.info && started.info.launched &&
            started.config && started.config.headless === false);
          if (!launchedVisible) throw new Error((started && started.lastError) || t("打开可见窗口失败"));
          if (target && /^https?:/i.test(target)) {
            const nav = await request(
              ROUTES.navigate,
              { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ url: target }) },
              25000
            );
            const nd = await readJson(nav);
            if (nd && nd.ok && nd.page && aliveRef.current) setUrl(nd.page.url || target);
          }
          if (aliveRef.current) setToast({ key: Date.now(), text: t("可见窗口已打开：在里面完成验证码 / 两步验证。") });
        } catch (e) {
          if (aliveRef.current) setErr(humanError(e, t("打开可见窗口失败")));
        } finally {
          if (aliveRef.current) setBusy("");
        }
      }, [status, url, connected, start]);

      const goUrl = useCallback(async (raw) => {
        // Accept "example.com" the same way a browser does: the scheme is
        // added here (https by default, http for local/dev hosts), so the
        // address bar and the native carrier agree on one canonical URL.
        const target = normalizeUrl(raw);
        if (!target) {
          setErr(t("网址无效，请输入 http(s) 地址"));
          return;
        }
        setUrl(target);
        setBusy("go");
        setErr("");
        try {
          const res = await request(
            ROUTES.navigate,
            {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ url: target })
            },
            25000
          );
          const d = await readJson(res);
          if (res.ok && d && d.ok) {
            urlTouched.current = false;
            setStreamEpoch((v) => v + 1);
            await refreshStatus(8000);
            reapplyViewport();
          } else {
            setErr((d && (d.error || d.lastError)) || t("打开失败（HTTP ") + res.status + ")");
          }
        } catch (e) {
          setErr(humanError(e, t("打开失败")));
        } finally {
          setBusy("");
        }
      }, [refreshStatus, reapplyViewport]);

      const go = useCallback(async () => {
        await goUrl(url);
      }, [url, goUrl]);

      const nav = useCallback(
        async (action) => {
          setBusy("nav:" + action);
          setErr("");
          try {
            const res = await request(
              ROUTES.nav,
              {
                method: "POST",
                headers: { "content-type": "application/json" },
                body: JSON.stringify({ action })
              },
              25000
            );
            const d = await readJson(res);
            if (!res.ok || !d || d.ok === false) {
              setErr((d && (d.error || d.lastError)) || t("导航失败（HTTP ") + res.status + ")");
            } else if (d.moved === false) {
              // 到底了，或站点把后退弹回去（如未登录时 / → /sign_in）—— 别静默无反应
              const why = d.reason === "no-back" ? t("已是最早一页")
                : d.reason === "no-forward" ? t("已是最新一页")
                : t("页面自动跳回，回退没有产生变化");
              setToast({ key: Date.now(), text: why });
            }
            urlTouched.current = false;
            await refreshStatus(8000);
            await loadFrame();
          } catch (e) {
            setErr(humanError(e, t("导航失败")));
          } finally {
            setBusy("");
          }
        },
        [refreshStatus, loadFrame]
      );

      const closePick = useCallback(() => {
        setPick(null);
        setPin(null);
        setPending(null);
        setNote("");
        setCardPos(null);
      }, []);

      /* DevTools 式悬停高亮：Overlay 域在页面里画白框，随下一帧截图回来 */
      const lastHoverAt = useRef(0);
      const lastHoverRefresh = useRef(0);
      const pushHover = useCallback(async (x, y) => {
        try {
          await request(ROUTES.hover, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ x: Math.round(x), y: Math.round(y) })
          }, 6000);
          const now = Date.now();
          // With the SSE stream running the highlight arrives with the next pushed
          // frame; a full screenshot per hover would be a duplicate capture.
          if (!streamingRef.current && now - lastHoverRefresh.current > 150) {
            lastHoverRefresh.current = now;
            loadFrame();
          }
        } catch {}
      }, [loadFrame]);

      const onFrameMove = useCallback((ev) => {
        if (!armed || !frameRef.current) return;
        const now = Date.now();
        if (now - lastHoverAt.current < 110) return;
        lastHoverAt.current = now;
        const rect = ev.currentTarget.getBoundingClientRect();
        if (!rect.width || !rect.height) return;
        const fx = clamp((ev.clientX - rect.left) / rect.width, 0, 1);
        const fy = clamp((ev.clientY - rect.top) / rect.height, 0, 1);
        const pt = remotePoint(fx, fy);
        lastPtRef.current = pt;
        pushHover(pt.x, pt.y);
      }, [armed, pushHover, remotePoint]);

      const onFrameLeave = useCallback(() => {
        if (!armed) return;
        request(ROUTES.hover, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ hide: true })
        }, 4000).catch(() => {});
      }, [armed]);

      const toggleArmed = useCallback(() => {
        // 标注期间冻结动效：元素在动会导致高亮/点击错位（借鉴 stagewise 的 page freeze）
        request(ROUTES.freeze, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ on: !armed })
        }, 6000).catch(() => {});
        if (armed) {
          closePick(); // 关模式顺手收掉卡片，别留一个半开状态
          request(ROUTES.hover, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ hide: true })
          }, 4000).catch(() => {});
        }
        setArmed(!armed);
      }, [armed, closePick]);

      /* ⌘C：复制悬停元素的载荷（react-grab 同款用法），不插入对话也能贴到别处 */
      const copyPayload = useCallback(async () => {
        const pt = lastPtRef.current;
        if (!pt) return false;
        try {
          const d = await request(ROUTES.element, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ x: pt.x, y: pt.y })
          }, 8000).then(readJson);
          if (!d || !d.ok || !d.element) return false;
          const text = buildLine(d.element, "", count + held.length + 1, "");
          await navigator.clipboard.writeText(text);
          setToast({ key: Date.now(), text: t("已复制元素载荷") });
          return true;
        } catch {
          return false;
        }
      }, [count, held.length]);

      /* ⌘I / Ctrl+I 开关标注（同 stagewise 的快捷���）；用 ref 避免重复订阅 */
      const toggleFnRef = useRef(null);
      toggleFnRef.current = toggleArmed;
      useEffect(() => {
        if (!visible || !connected) return undefined;
        const onKey = (ev) => {
          // Esc must work wherever focus is: the frame has no DOM focus once
          // the pointer is over the screencast, so a handler on the panel root
          // never fired. Capture on window and consume it before the page.
          if (ev.key === "Escape" && (armed || pick)) {
            ev.preventDefault();
            ev.stopPropagation();
            if (pick) closePick();
            else if (typeof toggleFnRef.current === "function") toggleFnRef.current();
            return;
          }
          if (!(ev.metaKey || ev.ctrlKey)) return;
          const k = String(ev.key).toLowerCase();
          if (k === "i") {
            ev.preventDefault();
            if (typeof toggleFnRef.current === "function") toggleFnRef.current();
            return;
          }
          if (k === "c" && armed) {
            ev.preventDefault();
            copyPayload();
          }
        };
        window.addEventListener("keydown", onKey, true);
        return () => window.removeEventListener("keydown", onKey, true);
      }, [visible, connected, armed, pick, closePick, copyPayload]);

      const onFrameClick = useCallback(
        async (ev) => {
          if (!armed || !frameRef.current) return;
          const rect = ev.currentTarget.getBoundingClientRect();
          if (!rect.width || !rect.height) return;
          const fx = clamp((ev.clientX - rect.left) / rect.width, 0, 1);
          const fy = clamp((ev.clientY - rect.top) / rect.height, 0, 1);
          const pt = remotePoint(fx, fy);
          setPending({ fx, fy });
          setErr("");
          try {
            const res = await request(
              ROUTES.element,
              {
                method: "POST",
                headers: { "content-type": "application/json" },
                body: JSON.stringify({ x: pt.x, y: pt.y })
              },
              15000
            );
            const d = await readJson(res);
            if (res.ok && d && d.ok && d.element) {
              setPick(d.element);
              setPin({ fx, fy });
            } else {
              setErr((d && (d.error || d.lastError)) || t("没有取到元素（点位可能落在空白处）"));
            }
          } catch (e) {
            setErr(humanError(e, t("取元素失败")));
          } finally {
            setPending(null);
          }
        },
        [armed, remotePoint]
      );

      /* 编号延续：刷新/重开面板后从服务端已有条数接着编号 */
      useEffect(() => {
        if (!connected) return undefined;
        let alive = true;
        fetch(ROUTES.annotationsCount, { cache: "no-store" })
          .then((r) => r.json())
          .then((d) => { if (alive && d && d.ok && Number.isFinite(d.count)) setCount(d.count); })
          .catch(() => {});
        return () => { alive = false; };
      }, [connected]);

      /* 直接操作：非标注模式下，点击/滚轮/键盘转发进页面 */
      const postInput = useCallback((body) => {
        request(
          ROUTES.input,
          { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) },
          6000
        ).catch(() => {});
      }, []);

      const toPage = useCallback((ev) => {
        if (!frameRef.current) return null;
        const rect = ev.currentTarget.getBoundingClientRect();
        if (!rect.width || !rect.height) return null;
        const fx = clamp((ev.clientX - rect.left) / rect.width, 0, 1);
        const fy = clamp((ev.clientY - rect.top) / rect.height, 0, 1);
        return remotePoint(fx, fy);
      }, [remotePoint]);

      const onFrameClickDirect = useCallback((ev) => {
        if (armed) { onFrameClick(ev); return; }
        const pt = toPage(ev);
        if (pt) postInput({ kind: "click", x: pt.x, y: pt.y });
      }, [armed, onFrameClick, toPage, postInput]);

      const onFrameDoubleClick = useCallback((ev) => {
        if (armed) return;
        ev.preventDefault();
        const pt = toPage(ev);
        if (pt) postInput({ kind: "dblclick", x: pt.x, y: pt.y });
      }, [armed, toPage, postInput]);

      const onFrameContextMenu = useCallback((ev) => {
        if (armed) return;
        ev.preventDefault();
        const pt = toPage(ev);
        if (pt) postInput({ kind: "rightclick", x: pt.x, y: pt.y });
      }, [armed, toPage, postInput]);

      /* 拖拽：按下记录起点，移动超过阈值才算拖，松开时发 drag */
      const dragRef = useRef(null);
      const onFrameMouseDown = useCallback((ev) => {
        if (ev.button !== 0) return;
        const pt = toPage(ev);
        if (pt) dragRef.current = pt;
      }, [toPage]);
      const onFrameMouseUp = useCallback(async (ev) => {
        const start = dragRef.current;
        dragRef.current = null;
        if (!start) return;
        const end = toPage(ev);
        if (!end) return;
        const moved = Math.abs(end.x - start.x) + Math.abs(end.y - start.y);
        if (moved <= 6) return; // 当成点击，交给 onClick
        postInput({ kind: "drag", x: start.x, y: start.y, toX: end.x, toY: end.y });
        if (!armed) return;
        // 标注模式下拖拽 = 在页面里选文字 → 读选区当标注目标
        await new Promise((r) => setTimeout(r, 260));
        try {
          const d = await request(ROUTES.selection, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }, 6000).then(readJson);
          if (d && d.ok && d.text && d.element) {
            setPick({ ...d.element, text: d.text, isSelection: true });
            setSelText(d.text.slice(0, 80));
            setErr("");
          }
        } catch {}
      }, [armed, toPage, postInput]);

      const onFrameWheel = useCallback((ev) => {
        if (armed) return;
        const pt = toPage(ev);
        if (!pt) return;
        ev.preventDefault();
        postInput({ kind: "wheel", x: pt.x, y: pt.y, deltaX: ev.deltaX || 0, deltaY: ev.deltaY || 0 });
      }, [armed, toPage, postInput]);

      const onFrameKeyDown = useCallback((ev) => {
        if (armed) return;
        // 宿主快捷键（Cmd/Ctrl）放行；但 Ctrl+A/C/V 这类编辑键要转给页面
        const editable = ev.metaKey || ev.ctrlKey
          ? ["a", "c", "v", "x", "z"].indexOf(String(ev.key).toLowerCase()) >= 0
          : false;
        if ((ev.metaKey || ev.ctrlKey) && !editable) return;
        const SPECIAL = ["Enter", "Backspace", "Delete", "Tab", "Escape", " ",
          "ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End", "PageUp", "PageDown"];
        if (SPECIAL.indexOf(ev.key) >= 0) {
          ev.preventDefault();
          postInput({ kind: "key", key: ev.key, code: ev.code || "" });
          return;
        }
        if (editable) {
          ev.preventDefault();
          postInput({ kind: "key", key: ev.key, code: "Key" + String(ev.key).toUpperCase() });
          return;
        }
        if (ev.key.length === 1) {
          ev.preventDefault();
          postInput({ kind: "text", text: ev.key });
        }
      }, [armed, postInput]);

      /* ---------- 标签页 ---------- */
      const refreshTabs = useCallback(async () => {
        try {
          const d = await request(ROUTES.tabs, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "list" }) }, 6000).then(readJson);
          if (d && d.ok) setTabs(Array.isArray(d.tabs) ? d.tabs : []);
        } catch {}
      }, []);
      useEffect(() => {
        if (!connected || !visible) return undefined;
        refreshTabs();
        const timer = setInterval(refreshTabs, 4000);
        return () => clearInterval(timer);
      }, [connected, refreshTabs, visible]);

      const tabAction = useCallback(async (action, targetId) => {
        try {
          await request(ROUTES.tabs, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action, targetId }) }, 8000).then(readJson);
          await refreshTabs();
          // 页面换了：重连推流 + 重新下发视口，否则画面/分辨率还停在旧页
          setStreamEpoch((v) => v + 1);
          reapplyViewport();
        } catch {}
      }, [refreshTabs, reapplyViewport]);

      /* ---------- 设备预设（响应式 / 桌面 / 平板 / 手机） ---------- */
      const applyDevice = useCallback(async (preset) => {
        const next = String(preset || "responsive");
        try {
          setBusy("device");
          const d = await request(
            ROUTES.device,
            { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ preset: next }) },
            15000
          ).then(readJson);
          const applied = (d && d.device && d.device.preset) || next;
          setDevice(applied);
          // The host pins the CSS viewport; mirror it so pointer math is right
          // before the next /status poll arrives.
          if (d && d.device && d.device.width) vpRef.current = { w: d.device.width, h: d.device.height };
          setStreamEpoch((v) => v + 1);
          setMenuOpen(false);
          await refreshStatus(8000);
          if (applied === "responsive") reapplyViewport();
        } catch {}
        finally { setBusy(""); }
      }, [refreshStatus, reapplyViewport]);

      /* Keep the address bar's suggestion list current (deduped, capped). */
      useEffect(() => {
        const seen = page && page.url;
        if (!seen || !/^https?:/i.test(seen) || seen.includes("/api/sidepanel-web/p/")) return;
        setRecent((list) => (list[0] === seen ? list : [seen, ...list.filter((u) => u !== seen)].slice(0, 30)));
      }, [page && page.url]);

      /* ---------- 外部导航：聊天里的链接 / openTab 带来的 params.url ---------- */
      // The address the tab was opened at, refreshed on every navigation
      // (revision bump) even when the URL repeats.
      useEffect(() => {
        if (navUrl) setWanted(navUrl);
        // Seed with the address the tab was opened at, so the first suggestion
        // exists before the page has loaded (and survives a failed load).
        if (navUrl && /^https?:/i.test(navUrl)) {
          setRecent((list) => (list[0] === navUrl ? list : [navUrl, ...list.filter((u) => u !== navUrl)].slice(0, 30)));
        }
      }, [navUrl, navRevision]);

      useEffect(() => {
        if (!wanted || !browserUp) return;
        if (!/^https?:\/\//i.test(wanted)) { setWanted(""); return; }
        const current = page && page.url;
        if (current === wanted) { setWanted(""); return; }
        const target = wanted;
        setWanted("");
        urlTouched.current = false;
        goUrl(target);
      }, [wanted, browserUp, page && page.url, goUrl]);

      /** 给元素补一张裁图，附在标注里（视觉改动时模型能“看到”） */
      const attachCrop = useCallback(async (el, pt, n) => {
        if (!el || !pt) return el;
        try {
          const d = await request(ROUTES.crop, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ x: pt.x, y: pt.y, n })
          }, 12000).then(readJson);
          if (d && d.ok && d.file) {
            return {
              ...el,
              crop: d.file,
              cropImage: d.data
                ? {
                    data: d.data,
                    mime: "image/png",
                    name: `annotation-${n || 1}-${String(el.tag || "element").toLowerCase()}.png`
                  }
                : null
            };
          }
        } catch {}
        return el;
      }, []);

      /** 多选第一步：把当前选中收进队列（页面照常留钉），继续选下一个 */
      const holdCurrent = useCallback(async () => {
        if (!pick) return;
        const n = count + held.length + 1;
        const pt = pin ? remotePoint(pin.fx, pin.fy) : null;
        let realN = n;
        if (pt) {
          try {
            const d = await request(ROUTES.mark, {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ x: pt.x, y: pt.y, n, note: note || "" })
            }, 8000).then(readJson);
            if (d && d.ok && d.n) realN = d.n;
          } catch {}
        }
        const withCrop = await attachCrop(pick, pt, realN);
        setHeld((list) => list.concat([{ element: withCrop, note: note || "", n: realN }]));
        setPick(null);
        setNote("");
        setErr("");
      }, [pick, note, pin, count, held.length, attachCrop, remotePoint]);

      /** 多选第二步：队列一次性写入（每条落 JSON + 一行摘要） */
      const insertAll = useCallback(async () => {
        if (!held.length) return;
        for (const item of held) {
          let file = "";
          try {
            const res = await request(ROUTES.annotations, {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ element: item.element, note: item.note, n: item.n })
            }, 8000);
            const d = await readJson(res);
            if (d && d.ok && d.file) file = d.file;
          } catch {}
          enqueue(buildLine(item.element, item.note, item.n, file), null);
        }
        // One annotated viewport image for the whole batch: DSH draws several
        // images in one message as 64px squares, so a crop per pick is worse
        // than useless. The live CDP page already carries the pins.
        const fallback = (held.find((item) => item.element && item.element.cropImage) || {}).element?.cropImage || null;
        const attach = typeof attachExtra === "function" ? attachExtra : null;
        if (attach) {
          let attached = false;
          try {
            const res = await request(ROUTES.composite, {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({
                url: "",
                marks: held
                  .map((item) => ({ selector: item.element && item.element.selector, n: item.n }))
                  .filter((mark) => mark.selector)
              })
            }, 15000);
            const out = await readJson(res);
            if (out && out.ok && out.data) {
              attached = attach([{ data: out.data, mime: "image/png", name: "annotations.png" }]);
            }
          } catch {}
          if (!attached && fallback) { try { attach([fallback]); } catch {} }
        }
        setCount((c) => c + held.length);
        setToast({ key: Date.now(), text: t("已插入 ") + held.length + t(" 条标注") });
        setHeld([]);
      }, [held]);

      const insert = useCallback(async () => {
        if (!pick) return;
        const el = pick;
        const noteText = note || "";
        const pt = pin ? remotePoint(pin.fx, pin.fy) : null;

        // ① 立刻收卡片，界面不再等待网络（之前顺序 await 裁图/落盘，最坏 30s 无反应）
        closePick();
        if (toggleRef.current && typeof toggleRef.current.focus === "function") toggleRef.current.focus();

        // ② 留钉 + 裁图 + 落盘，全部限时 1.2s；任何一步超时就先按无图/无路径入库
        const cap = (p, ms) => Promise.race([p, new Promise((r) => setTimeout(() => r(null), ms))]);
        const markP = pt
          ? request(ROUTES.mark, {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ x: pt.x, y: pt.y, n: count + 1, note: noteText })
            }, 5000).then(readJson).catch(() => null)
          : Promise.resolve(null);
        const cropP = pt ? attachCrop(el, pt, count + 1) : Promise.resolve(el);

        const markRes = await cap(markP, 1200);
        const useN = (markRes && markRes.ok && markRes.n) || count + 1;
        const withCrop = await cap(cropP, 1200) || el;

        let file = "";
        try {
          const d = await cap(
            request(ROUTES.annotations, {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ element: withCrop, note: noteText, n: useN })
            }, 5000).then(readJson),
            1200
          );
          if (d && d.ok && d.file) file = d.file;
        } catch {}

        const line = buildLine(withCrop, noteText, useN, file);
        if (!line) return;
        // One annotated viewport image, not the tiny element crop: DSH never
        // upscales a lone image past its natural size, and several images in
        // one message collapse to 64px squares.
        enqueue(line, null);
        const fallbackImage = withCrop.cropImage || null;
        const attach = typeof attachExtra === "function" ? attachExtra : null;
        if (attach) {
          (async () => {
            let attached = false;
            try {
              const res = await request(ROUTES.composite, {
                method: "POST",
                headers: { "content-type": "application/json" },
                body: JSON.stringify({
                  url: "",
                  marks: el.selector ? [{ selector: el.selector, n: useN }] : []
                })
              }, 15000);
              const out = await readJson(res);
              if (out && out.ok && out.data) {
                attached = attach([{ data: out.data, mime: "image/png", name: "annotations.png" }]);
              }
            } catch {}
            if (!attached && fallbackImage) { try { attach([fallbackImage]); } catch {} }
          })();
        }
        setCount((c) => Math.max(c + 1, useN));
        setToast({ key: Date.now(), text: t("已插入 ") + elementLabel(el) });
      }, [pick, note, pin, count, closePick, attachCrop, remotePoint]);

      useEffect(() => {
        if (!toast) return undefined;
        const t = setTimeout(() => setToast(null), 1800);
        return () => clearTimeout(t);
      }, [toast]);

      /* ---------- 等比缩放 + 卡片定位 ---------- */
      const frameBox = useMemo(() => {
        if (!frame || !stage.w || !stage.h) return { w: 0, h: 0 };
        const pad = 6;
        const availW = Math.max(1, stage.w - pad * 2);
        const availH = Math.max(1, stage.h - pad * 2);
        // 允许放大到 1.5×：小页面在小侧栏里也能点准，再大就糊了
        const scale = Math.min(availW / frame.w, availH / frame.h, 1.5);
        return { w: Math.max(1, Math.round(frame.w * scale)), h: Math.max(1, Math.round(frame.h * scale)) };
      }, [frame, stage]);

      const origin = {
        x: Math.round((stage.w - frameBox.w) / 2),
        y: Math.round((stage.h - frameBox.h) / 2)
      };

      const anchored = !!(pick && pin && stage.w >= 560 && stage.h >= 340);
      // 窄栏/小画面时卡片贴底；但落点本身就在下半区的话贴底会盖住它，于是改贴顶
      const dockTop = !!(
        pick &&
        pin &&
        !anchored &&
        origin.y + pin.fy * frameBox.h > stage.h * 0.55
      );

      useLayoutEffect(() => {
        if (!anchored) {
          setCardPos((p) => (p ? null : p));
          return;
        }
        const el = cardRef.current;
        if (!el) return;
        const cw = el.offsetWidth;
        const ch = el.offsetHeight;
        if (!cw || !ch) return;
        const ax = origin.x + pin.fx * frameBox.w;
        const ay = origin.y + pin.fy * frameBox.h;
        const gap = 16;
        let left = ax + gap;
        let top = ay + gap;
        if (left + cw > stage.w - 10) left = ax - gap - cw;
        if (top + ch > stage.h - 10) top = ay - gap - ch;
        left = clamp(left, 10, Math.max(10, stage.w - cw - 10));
        top = clamp(top, 10, Math.max(10, stage.h - ch - 10));
        const next = { left: Math.round(left), top: Math.round(top) };
        setCardPos((p) => (p && p.left === next.left && p.top === next.top ? p : next));
      }, [anchored, pick, pin, frameBox.w, frameBox.h, stage.w, stage.h, origin.x, origin.y, note]);

      /* ---------- 渲染片段 ---------- */
      const dotTone = (() => {
        if (booting || busy === "start") return "idle";
        if (bootErr || !browserUp) return "bad";
        if (shotErr) return frame ? "warn" : "bad";
        return "ok";
      })();

      const statusText = (() => {
        if (booting) return t("连接中…");
        if (bootErr || !browserUp) return t("未连接");
        if (!connected) return t("已连接 · 未打开页面");
        return shortUrl(page && page.url);
      })();

      const navBtn = (action, label, icon) =>
        h(
          "button",
          {
            type: "button",
            title: label,
            "aria-label": label,
            disabled: !connected || !!busy,
            "data-spin": busy === "nav:" + action ? "1" : "0",
            onClick: () => nav(action)
          },
          h(Icon, { name: icon })
        );

      const bar = h(
        "div",
        { className: "ab-bar" },
        h(
          "div",
          { className: "ab-nav", role: "group", "aria-label": t("页面导航") },
          navBtn("back", t("后退"), "back"),
          navBtn("forward", t("前进"), "forward"),
          navBtn("reload", t("刷新"), "reload")
        ),
        h(
          "label",
          { className: "ab-url" },
          h(Icon, { name: "globe", size: 11 }),
          h("input", {
            value: url,
            placeholder: t("输入网址，回车打开"),
            spellCheck: false,
            autoComplete: "off",
            inputMode: "url",
            list: recentId,
            "aria-label": t("页面地址"),
            title: t("输入 example.com 也可以，会自动补 https://"),
            onChange: (e) => {
              urlTouched.current = true;
              setUrl(e.target.value);
            },
            onKeyDown: (e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                if (browserUp) go();
                else start();
              }
            }
          })
        ),
        h("datalist", { id: recentId }, ...recent.map((u) => h("option", { key: u, value: u }))),
        browserUp
          ? h(
              "button",
              {
                type: "button",
                className: "ab-btn ab-btn--ghost ab-btn--icon",
                title: t("打开地址（Enter）"),
                "aria-label": t("打开地址"),
                disabled: busy === "go" || !url.trim(),
                onClick: go
              },
              busy === "go"
                ? h("span", { className: "ab-spin ab-spin--sm" })
                : h(Icon, { name: "arrowRight" })
            )
          : h(
              "button",
              {
                type: "button",
                className: "ab-btn ab-btn--ghost",
                disabled: booting || busy === "start",
                onClick: start
              },
              busy === "start" ? t("启动中…") : t("启动")
            ),
        h(
          "button",
          {
            type: "button",
            className: "ab-btn ab-btn--ghost ab-btn--icon",
            title: t("浏览器设置"),
            "aria-label": t("浏览器设置"),
            "aria-expanded": cfgOpen ? "true" : "false",
            onClick: openSettings
          },
          h(Icon, { name: "gear" })
        ),
        h(
          "div",
          { style: { position: "relative", flex: "none" } },
          h(
            "button",
            {
              type: "button",
              className: "ab-btn ab-btn--ghost ab-btn--icon",
              title: t("更多：设备 / 移动端 / 清标记"),
              "aria-expanded": menuOpen ? "true" : "false",
              onClick: () => setMenuOpen((v) => !v)
            },
            "⋯"
          ),
          menuOpen
            ? h(
                "div",
                {
                  style: {
                    position: "absolute", right: 0, top: "calc(100% + 6px)", zIndex: 20,
                    display: "flex", flexDirection: "column", gap: 4, padding: 8,
                    minWidth: 168, borderRadius: 8, background: "#161b22",
                    border: "1px solid #30363d", boxShadow: "0 12px 28px rgba(1,4,9,.7)"
                  },
                  onMouseLeave: () => setMenuOpen(false)
                },
                h("div", { style: { fontSize: 10, color: "#6e7781", padding: "0 2px 2px" } }, t("Device view")),
                ...DEVICE_MENU.map((entry) =>
                  h(
                    "button",
                    {
                      key: entry.id,
                      type: "button",
                      className: "ab-btn",
                      "data-variant": device === entry.id ? undefined : "ghost",
                      disabled: busy === "device",
                      onClick: () => applyDevice(entry.id)
                    },
                    (device === entry.id ? "✓ " : "") + t(entry.label)
                  )
                ),
                h("div", { style: { height: 1, background: "#30363d", margin: "2px 0" } }),
                h(
                  "button",
                  {
                    type: "button",
                    className: "ab-btn",
                    "data-variant": "ghost",
                    disabled: busy === "visible",
                    title: t("用同一个 profile 重启为可见窗口，用来过验证码 / 两步验证"),
                    onClick: openVisibleWindow
                  },
                  busy === "visible" ? t("正在打开可见窗口…") : t("打开可见窗口")
                ),
                !!(url || navUrl) && props.onOpenNative
                  ? h(React.Fragment, null,
                      h("div", { style: { height: 1, background: "#30363d", margin: "2px 0" } }),
                      h(
                        "button",
                        {
                          type: "button",
                          className: "ab-btn",
                          "data-variant": "ghost",
                          title: isLocalUrl(url || navUrl)
                            ? t("Render local pages natively through the same-origin proxy")
                            : t("Force this page through the same-origin proxy (it will share DSH's origin)"),
                          onClick: () => { setMenuOpen(false); props.onOpenNative(url || navUrl); }
                        },
                        isLocalUrl(url || navUrl) ? t("Native view (proxy)") : t("Force native view (unsafe)")
                      ),
                      isLocalUrl(url || navUrl)
                        ? null
                        : h("div", {
                            style: { fontSize: 10, lineHeight: 1.45, color: "#f0b429", padding: "0 2px 2px", maxWidth: 220 }
                          }, t("This page will share DSH's origin. Only force it for sites you trust."))
                    )
                  : null,
                h("div", { style: { height: 1, background: "#30363d", margin: "2px 0" } }),
                count > 0
                  ? h(
                      "button",
                      {
                        type: "button",
                        className: "ab-btn",
                        "data-variant": "ghost",
                        title: t("撤销页面上最后一个标注钉"),
                        onClick: async () => {
                          try {
                            await request(ROUTES.marksRemove, {
                              method: "POST", headers: { "content-type": "application/json" }, body: "{}"
                            }, 6000);
                          } catch {}
                          setCount((c) => Math.max(0, c - 1));
                          setMenuOpen(false);
                        }
                      },
                      t("撤销最后一条")
                    )
                  : null,
                count > 0
                  ? h(
                      "button",
                      {
                        type: "button",
                        className: "ab-btn",
                        "data-variant": "ghost",
                        title: t("清空页面上全部标注钉"),
                        onClick: async () => {
                          try { await request(ROUTES.marksClear, { method: "POST" }, 6000); } catch {}
                          setCount(0);
                          setMenuOpen(false);
                        }
                      },
                      t("清空标注 ") + count
                    )
                  : null
              )
            : null
        )
      );

      const modes = h(
        "div",
        { className: "ab-modes" },
        h(
          "button",
          {
            type: "button",
            ref: toggleRef,
            className: "ab-toggle",
            "aria-pressed": armed ? "true" : "false",
            disabled: !connected,
            title: !connected ? t("先打开一个页面") : armed ? t("关闭标注（Esc）") : t("开启后可点选画面里的元素"),
            onClick: toggleArmed
          },
          h(Icon, { name: "pen", size: 12 }),
          h("span", null, armed ? t("标注中") : t("标注"))
        ),

        device !== "responsive"
          ? h(
              "button",
              {
                type: "button",
                className: "ab-held-chip",
                title: t("Device emulation is on — click to go back to adaptive"),
                onClick: () => applyDevice("responsive")
              },
              (DEVICE_MENU.find((d) => d.id === device) || {}).label
                ? t((DEVICE_MENU.find((d) => d.id === device) || {}).label)
                : device
            )
          : null,

        held.length
          ? h(
              "div",
              { className: "ab-held" },
              ...held.map((it, i) =>
                h(
                  "span",
                  { key: i, className: "ab-held-chip", title: (it.note || "") + t("（点 × 剔除）") },
                  "[" + it.n + "] " + (it.element && it.element.tag ? it.element.tag : "el"),
                  h(
                    "span",
                    {
                      className: "ab-held-x",
                      onClick: () => setHeld((list) => list.filter((_, idx) => idx !== i))
                    },
                    "×"
                  )
                )
              )
            )
          : null,
        held.length
          ? h(
              "button",
              {
                type: "button",
                className: "ab-btn ab-btn--primary ab-btn--sm",
                title: t("把待插入列表里的标注一次性写入对话"),
                onClick: insertAll
              },
              t("插入 ") + held.length + t(" 条")
            )
          : null,
        h(
          "div",
          { className: "ab-status" },
          count
            ? h("span", { className: "ab-count", title: t("本次已插入 ") + count + t(" 条") }, count + t(" 条"))
            : null,
          toast
            ? h(
                "span",
                { key: toast.key, className: "ab-toast" },
                h(Icon, { name: "check", size: 11 }),
                h("span", null, toast.text)
              )
            : h(
                React.Fragment,
                null,
                h("i", { className: "ab-dot", "data-tone": dotTone }),
                h(
                  "span",
                  {
                    className: "ab-status-url",
                    title: (page && [page.title, page.url].filter(Boolean).join(" · ")) || ""
                  },
                  statusText
                ),
                connected && page && page.title
                  ? h(
                      React.Fragment,
                      null,
                      h("span", { className: "ab-status-sep" }, "·"),
                      h("span", { className: "ab-status-title" }, page.title)
                    )
                  : null
              )
        ),
        h("div", { className: "ab-sr", role: "status", "aria-live": "polite" }, toast ? toast.text : "")
      );

      const emptyArt = (name, tone) =>
        h(
          "div",
          { className: "ab-empty-art", "data-tone": tone || "" },
          name === "spin" ? h("span", { className: "ab-spin" }) : h(Icon, { name, size: 22 })
        );

      const center = (() => {
        if (frame && connected) return null;
        const wrap = (...kids) => h("div", { className: "ab-center" }, h("div", { className: "ab-empty" }, ...kids));

        if (booting) {
          return wrap(
            emptyArt("spin"),
            h("div", { className: "ab-empty-title" }, t("正在连接浏览器…")),
            h("p", { className: "ab-empty-body" }, t("首次连接会拉起一台无头 Chrome，不弹窗口，约需 2–5 秒。"))
          );
        }

        if (bootErr) {
          return wrap(
            emptyArt("alert", "bad"),
            h("div", { className: "ab-empty-title" }, t("连接失败")),
            h("div", { className: "ab-empty-err" }, bootErr),
            h(
              "button",
              { type: "button", className: "ab-btn ab-btn--primary", disabled: busy === "start", onClick: start },
              busy === "start" ? t("启动中…") : t("重试")
            ),
            h("div", { className: "ab-empty-tip" }, t("设置里可指定 wsUrl / chromePath，或关掉自动启动")),
            h(
              "button",
              { type: "button", className: "ab-btn ab-btn--ghost ab-btn--sm", onClick: openSettings },
              h(Icon, { name: "gear", size: 12 }),
              t("浏览器设置")
            )
          );
        }

        if (!browserUp) return null;

        if (!connected) {
          return wrap(
            emptyArt("cursor"),
            h("div", { className: "ab-empty-title" }, t("输入网址开始")),
            h(
              "p",
              { className: "ab-empty-body" },
              t("在上方地址栏粘贴地址并回车，画面每 ") + Math.round(pollMs / 100) / 10 + t(" 秒刷新一次。")
            )
          );
        }

        // 有页面但第一帧还没到
        if (!frame) {
          if (shotErr) {
            return wrap(
              emptyArt("alert", "bad"),
              h("div", { className: "ab-empty-title" }, t("画面获取失败")),
              h("div", { className: "ab-empty-err" }, shotErr),
              h(
                "button",
                { type: "button", className: "ab-btn ab-btn--primary", onClick: () => loadFrame() },
                t("重试")
              )
            );
          }
          return wrap(
            emptyArt("spin"),
            h("div", { className: "ab-empty-title" }, t("正在获取画面…")),
            h("p", { className: "ab-empty-body" }, t("页面已打开，等第一帧截图回来。"))
          );
        }

        return null;
      })();

      const card = pick
        ? h(
            "div",
            {
              ref: cardRef,
              className:
                "ab-card " + (anchored ? "ab-card--anchor" : dockTop ? "ab-card--dock-top" : "ab-card--dock"),
              style:
                anchored && cardPos
                  ? { left: cardPos.left + "px", top: cardPos.top + "px" }
                  : anchored
                  ? { left: "0px", top: "0px", visibility: "hidden" }
                  : null,
              role: "dialog",
              "aria-label": t("标注备注"),
              onClick: (e) => e.stopPropagation()
            },
            h(
              "div",
              { className: "ab-card-head" },
              h("span", { className: "ab-tag", title: elementLabel(pick) }, elementLabel(pick)),
              h("span", { className: "ab-snippet", title: elementSnippet(pick) }, elementSnippet(pick)),
              pick.rect && pick.rect.w
                ? h("span", { className: "ab-dims" }, pick.rect.w + "×" + pick.rect.h)
                : null,
              h(
                "button",
                {
                  type: "button",
                  className: "ab-x",
                  title: t("取消（Esc）"),
                  "aria-label": t("取消标注"),
                  onClick: closePick
                },
                h(Icon, { name: "close", size: 12 })
              )
            ),
            h("input", {
              className: "ab-note",
              autoFocus: true,
              value: note,
              placeholder: t("这个元素要改成什么？"),
              "aria-label": t("备注"),
              onChange: (e) => setNote(e.target.value),
              onKeyDown: (e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  e.stopPropagation();
                  insert();
                } else if (e.key === "Escape") {
                  e.preventDefault();
                  e.stopPropagation();
                  closePick();
                }
              }
            }),
            h(
              "div",
              { className: "ab-will" },
              h("b", null, t("将插入")),
              h("span", { title: buildLine(pick, note) }, buildLine(pick, note))
            ),
            h(
              "div",
              { className: "ab-acts" },
              h(
                "span",
                { className: "ab-acts-hint" },
                h("span", { className: "ab-kbd" }, "Enter"),
                t(" 插入 · "),
                h("span", { className: "ab-kbd" }, "Esc"),
                t(" 取消")
              ),
              h(
                "button",
                { type: "button", className: "ab-btn ab-btn--ghost ab-btn--sm", onClick: closePick },
                t("取消")
              ),
              h(
                "button",
                { type: "button", className: "ab-btn ab-btn--ghost ab-btn--sm", title: t("收入待插入列表，继续选下一个"), onClick: holdCurrent },
                held.length ? t("加入列表 ") + (held.length + 1) : t("加入列表")
              ),
              h(
                "button",
                { type: "button", className: "ab-btn ab-btn--primary ab-btn--sm", onClick: insert },
                t("插入对话")
              )
            )
          )
        : null;

      const bannerText = err || (frame ? shotErr || bootErr : "");
      const banner =
        bannerText && !pick
          ? h(
              "div",
              { className: "ab-banner", role: "alert" },
              h(Icon, { name: "alert", size: 13 }),
              h("div", { className: "ab-banner-text", title: bannerText }, bannerText),
              h(
                "div",
                { className: "ab-banner-acts" },
                h(
                  "button",
                  {
                    type: "button",
                    className: "ab-btn ab-btn--sm",
                    onClick: () => {
                      setErr("");
                      loadFrame();
                      refreshStatus(8000);
                    }
                  },
                  t("重试")
                ),
                err
                  ? h(
                      "button",
                      {
                        type: "button",
                        className: "ab-btn ab-btn--sm",
                        "aria-label": t("关闭提示"),
                        onClick: () => setErr("")
                      },
                      h(Icon, { name: "close", size: 11 })
                    )
                  : null
              )
            )
          : null;

      const tabStrip = tabs.length > 1 ? h(
        "div",
        {
          style: {
            display: "flex", alignItems: "center", gap: 4, padding: "4px 8px",
            borderBottom: "1px solid #30363d", overflowX: "auto", flex: "none"
          }
        },
        ...tabs.slice(0, 8).map((t) =>
          h(
            "button",
            {
              key: t.targetId,
              type: "button",
              title: t.url,
              onClick: () => tabAction("activate", t.targetId),
              style: {
                display: "inline-flex", alignItems: "center", gap: 6, maxWidth: 180,
                height: 24, padding: "0 8px", borderRadius: 6, cursor: "pointer",
                border: "1px solid " + (t.active ? "#1f6feb" : "#30363d"),
                background: t.active ? "rgba(31,111,235,.18)" : "#161b22",
                color: t.active ? "#58a6ff" : "#8b949e",
                font: "11px/22px -apple-system,system-ui,sans-serif",
                whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis"
              }
            },
            h("span", { style: { overflow: "hidden", textOverflow: "ellipsis" } }, String(t.title || t.url).slice(0, 22)),
            h("span", { style: { opacity: 0.6, padding: "0 2px" }, onClick: (e) => { e.stopPropagation(); tabAction("close", t.targetId); } }, "×")
          )
        ),
        h("button", {
          type: "button",
          title: t("新标签页"),
          onClick: () => tabAction("new"),
          style: { height: 24, width: 26, borderRadius: 6, border: "1px dashed #30363d", background: "transparent", color: "#8b949e", cursor: "pointer" }
        }, "+")
      ) : null;

      const detected = useMemo(() => {
        const list = cfgInfo && Array.isArray(cfgInfo.candidates) ? cfgInfo.candidates : [];
        return list.filter((c) => c && c.exists).slice(0, 4);
      }, [cfgInfo]);

      // 只露最后两段路径：/usr/bin/google-chrome 够认，整条太长放不进 chip
      // Only the last two segments: `/usr/bin/google-chrome` reads as
      // `…/bin/google-chrome`, which fits a chip and still identifies it.
      const shortPath = (p) => {
        const parts = String(p || "").split(/[\\/]/).filter(Boolean);
        if (!parts.length) return "";
        const tail = parts.slice(-2).join("/");
        return parts.length > 2 ? `…/${tail}` : tail;
      };

      const settingsNode = !cfgOpen
        ? null
        : h(
            "div",
            {
              className: "ab-modal",
              role: "dialog",
              "aria-modal": "true",
              "aria-label": t("浏览器设置"),
              onMouseDown: (e) => { if (e.target === e.currentTarget) setCfgOpen(false); }
            },
            h(
              "div",
              { className: "ab-modal-card" },
              h(
                "div",
                { className: "ab-modal-head" },
                h("span", { className: "ab-modal-title" }, t("浏览器设置")),
                h(
                  "button",
                  { type: "button", className: "ab-x", title: t("关闭"), "aria-label": t("关闭"), onClick: () => setCfgOpen(false) },
                  h(Icon, { name: "close", size: 12 })
                )
              ),
              h(
                "label",
                { className: "ab-field" },
                h("span", { className: "ab-field-label" }, t("Chrome 可执行文件")),
                h("input", {
                  className: "ab-input",
                  value: cfgDraft.chromePath,
                  spellCheck: false,
                  placeholder: t("留空 = 自动检测"),
                  onChange: (e) => {
                    const v = e.target.value;
                    setCfgDraft((d) => ({ ...d, chromePath: v }));
                  }
                }),
                h("span", { className: "ab-field-hint" }, t("留空则自动查找常见位置。桌面版里没装 Chrome 时，也可以填 Edge / Brave / Chromium 的路径。"))
              ),
              detected.length
                ? h(
                    "div",
                    { className: "ab-chips" },
                    ...detected.map((c) =>
                      h(
                        "button",
                        {
                          key: c.path,
                          type: "button",
                          className: "ab-chip",
                          title: c.path,
                          onClick: () => setCfgDraft((d) => ({ ...d, chromePath: c.path }))
                        },
                        shortPath(c.path)
                      )
                    )
                  )
                : h("span", { className: "ab-field-hint" }, t("这台机器上没找到浏览器，请在下面填完整路径。")),
              h(
                "label",
                { className: "ab-field" },
                h("span", { className: "ab-field-label" }, t("CDP 端点（可选）")),
                h("input", {
                  className: "ab-input",
                  value: cfgDraft.wsUrl,
                  spellCheck: false,
                  placeholder: "ws://127.0.0.1:9222/devtools/browser/…",
                  onChange: (e) => {
                    const v = e.target.value;
                    setCfgDraft((d) => ({ ...d, wsUrl: v }));
                  }
                }),
                h("span", { className: "ab-field-hint" }, t("填了就接这台现成的浏览器，不再自己启动。"))
              ),
              h(
                "label",
                { className: "ab-check" },
                h("input", {
                  type: "checkbox",
                  checked: cfgDraft.autoLaunch,
                  onChange: (e) => {
                    const on = e.target.checked;
                    setCfgDraft((d) => ({ ...d, autoLaunch: on }));
                  }
                }),
                t("自动启动浏览器")
              ),
              h(
                "label",
                { className: "ab-check" },
                h("input", {
                  type: "checkbox",
                  checked: cfgDraft.headless,
                  onChange: (e) => {
                    const on = e.target.checked;
                    setCfgDraft((d) => ({ ...d, headless: on }));
                  }
                }),
                t("无头模式（不弹窗口）")
              ),
              h(
                "label",
                { className: "ab-check" },
                h("input", {
                  type: "checkbox",
                  checked: cfgDraft.humanMode !== false,
                  onChange: (e) => {
                    const on = e.target.checked;
                    setCfgDraft((d) => ({ ...d, humanMode: on }));
                  }
                }),
                t("人类模式（UA / 语言 / 时区一致）")
              ),
              h(
                "label",
                { className: "ab-field" },
                h("span", { className: "ab-field-label" }, t("语言（如 ca-ES）")),
                h("input", {
                  className: "ab-input",
                  value: cfgDraft.locale || "",
                  spellCheck: false,
                  placeholder: "ca-ES",
                  onChange: (e) => {
                    const v = e.target.value;
                    setCfgDraft((d) => ({ ...d, locale: v }));
                  }
                }),
                h("span", { className: "ab-field-hint" }, t("留空 = 跟随系统语言；Accept-Language 与 navigator.language 一起固定。"))
              ),
              h(
                "label",
                { className: "ab-field" },
                h("span", { className: "ab-field-label" }, t("时区（如 Europe/Madrid）")),
                h("input", {
                  className: "ab-input",
                  value: cfgDraft.timezone || "",
                  spellCheck: false,
                  placeholder: "Europe/Madrid",
                  onChange: (e) => {
                    const v = e.target.value;
                    setCfgDraft((d) => ({ ...d, timezone: v }));
                  }
                }),
                h("span", { className: "ab-field-hint" }, t("留空 = 跟随系统时区。"))
              ),
              h(
                "label",
                { className: "ab-field" },
                h("span", { className: "ab-field-label" }, t("自定义 UA（留空 = 跟随真实版本）")),
                h("input", {
                  className: "ab-input",
                  value: cfgDraft.ua || "",
                  spellCheck: false,
                  placeholder: "Mozilla/5.0 (…) Chrome/…",
                  onChange: (e) => {
                    const v = e.target.value;
                    setCfgDraft((d) => ({ ...d, ua: v }));
                  }
                })
              ),
              h(UaRejectedNotice, { uaRejected: status && status.human && status.human.uaRejected }),
              cfgErr ? h("div", { className: "ab-modal-err" }, cfgErr) : null,
              h(
                "div",
                { className: "ab-modal-acts" },
                h(
                  "button",
                  { type: "button", className: "ab-btn ab-btn--quiet ab-btn--sm", disabled: !!cfgBusy, onClick: () => saveSettings(true) },
                  t("恢复默认")
                ),
                h(
                  "button",
                  { type: "button", className: "ab-btn ab-btn--ghost ab-btn--sm", disabled: !!cfgBusy, onClick: () => setCfgOpen(false) },
                  t("取消")
                ),
                h(
                  "button",
                  { type: "button", className: "ab-btn ab-btn--primary ab-btn--sm", disabled: !!cfgBusy, onClick: () => saveSettings(false) },
                  cfgBusy === "save" ? t("保存中…") : t("保存并重连")
                )
              ),
              cfgInfo && cfgInfo.settingsFile
                ? h("div", { className: "ab-field-hint", title: cfgInfo.settingsFile }, t("设置文件：") + shortPath(cfgInfo.settingsFile))
                : null
            )
          );

      const stageNode = h(
        "div",
        { className: "ab-stage", ref: stageRef, "data-armed": armed ? "1" : "0" },
        frame && frameBox.w
          ? h(
              "div",
              {
                className: "ab-frame",
                "data-armed": armed ? "1" : "0",
                style: { width: frameBox.w + "px", height: frameBox.h + "px" },
                tabIndex: armed ? -1 : 0,
                onClick: onFrameClickDirect,
                onMouseMove: onFrameMove,
                onMouseLeave: onFrameLeave,
                onWheel: onFrameWheel,
                onKeyDown: onFrameKeyDown,
                onDoubleClick: onFrameDoubleClick,
                onContextMenu: onFrameContextMenu,
                onMouseDown: onFrameMouseDown,
                onMouseUp: onFrameMouseUp
              },
              h("img", { src: frame.url, alt: page && page.title ? page.title : t("页面截图"), draggable: false })
            )
          : null,
        pending
          ? h("i", {
              className: "ab-pin",
              "data-pending": "1",
              style: {
                left: origin.x + pending.fx * frameBox.w + "px",
                top: origin.y + pending.fy * frameBox.h + "px"
              }
            })
          : null,
        pick && pin
          ? h("i", {
              className: "ab-pin",
              style: {
                left: origin.x + pin.fx * frameBox.w + "px",
                top: origin.y + pin.fy * frameBox.h + "px"
              }
            })
          : null,
        armed && connected && !pick
          ? h(
              "div",
              { className: "ab-hint" },
              h(Icon, { name: "cursor", size: 11 }),
              h("span", null, t("点画面选元素")),
              h("i", { className: "ab-kbd" }, "Esc")
            )
          : null,
        busy === "go" || busy.indexOf("nav:") === 0
          ? h("div", { className: "ab-progress" }, h("i", null))
          : null,
        center,
        card,
        banner
      );

      return h(
        "div",
        { className: "ab-root", ref: rootRef },
        bar,
        // The panel's own /status poll already carries the build: no second request.
        h(BuildBanner, { build: status && status.build }),
        tabStrip,
        modes,
        stageNode,
        settingsNode
      );
    }

    /* ------------------------------------------------------------------ *
     * Same-origin iframe panel: the page renders natively (no screencast),
     * and an injected overlay reports picks through postMessage.
     * ------------------------------------------------------------------ */
    const IFRAME_STYLE_ID = "sidepanel-web-iframe-style";
    const IFRAME_CSS = `
.ab2-root{position:relative;display:flex;flex-direction:column;height:100%;min-height:0;background:var(--dsw-alias-bg-base,#0d1117);color:var(--dsw-alias-label-primary,#e6edf3);font:12px system-ui,sans-serif}
.ab2-root .ab-build :focus-visible{outline:2px solid var(--ab-warn-ink,#1b1204);outline-offset:1px}
.ab2-bar{display:flex;align-items:center;gap:4px;padding:6px;border-bottom:1px solid rgba(127,127,127,.25);flex:none}
.ab2-btn{height:28px;min-width:28px;border:1px solid rgba(127,127,127,.3);background:transparent;color:inherit;border-radius:6px;cursor:pointer;font:inherit;padding:0 8px}
.ab2-btn:disabled{opacity:.35;cursor:default}
.ab2-btn.on{background:#2563eb;border-color:#2563eb;color:#fff}
.ab2-addr{flex:1;min-width:0;height:28px;border:1px solid rgba(127,127,127,.35);border-radius:6px;background:rgba(127,127,127,.08);color:inherit;font:inherit;padding:0 8px}
.ab2-frame{flex:1;min-height:0;width:100%;border:0;background:#fff}
.ab2-note{position:absolute;left:10px;right:10px;bottom:10px;z-index:5;background:var(--dsw-alias-bg-layer-1,#161b22);border:1px solid rgba(127,127,127,.35);border-radius:10px;padding:10px;box-shadow:0 12px 30px rgba(0,0,0,.35);display:flex;flex-direction:column;gap:6px}
.ab2-note-title{font-weight:600;font-size:12px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.ab2-note-text{opacity:.7;font-size:11px;max-height:34px;overflow:hidden}
.ab2-note textarea{width:100%;box-sizing:border-box;min-height:56px;resize:vertical;border:1px solid rgba(127,127,127,.35);border-radius:6px;background:rgba(127,127,127,.08);color:inherit;font:inherit;padding:6px}
.ab2-note-actions{display:flex;justify-content:flex-end;gap:6px}
.ab2-primary{background:#2563eb;border-color:#2563eb;color:#fff}
.ab2-count{font-size:11px;opacity:.8;white-space:nowrap}
.ab2-err{color:#f85149;font-size:11px;padding:0 8px 4px}
.ab2-warn{flex:none;color:#f0b429;background:rgba(240,180,41,.12);border-bottom:1px solid rgba(240,180,41,.35);font-size:11px;line-height:1.45;padding:5px 8px}
`;
    function ensureIframeStyle() {
      if (document.getElementById(IFRAME_STYLE_ID)) return;
      const el = document.createElement("style");
      el.id = IFRAME_STYLE_ID;
      el.textContent = IFRAME_CSS;
      document.head.appendChild(el);
    }

    /* @url-helpers-start — mirrored verbatim in lib/url.js and checked by
     * test/url-smoke.mjs. Keep both copies in sync: the client cannot import
     * the host module (it is loaded by DSH's browser ModuleLoader). */
    function isLocalUrl(raw) {
      let host = "";
      try {
        host = new URL(String(raw)).hostname.toLowerCase();
      } catch {
        return false;
      }
      host = host.replace(/^\[|\]$/g, "");
      return host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local")
        || host === "::1" || /^f[cd][0-9a-f]{2}:/.test(host)
        || /^127\./.test(host) || /^10\./.test(host)
        || /^192\.168\./.test(host) || /^172\.(1[6-9]|2\d|3[01])\./.test(host)
        || /^169\.254\./.test(host);
    }

    function normalizeUrl(raw) {
      let s = String(raw ?? "").trim();
      if (!s) return "";
      // Protocol-relative input ("//example.com") is a URL, not a host.
      if (s.startsWith("//")) s = "https:" + s;
      // "http:example.com" is accepted by browsers as http://example.com.
      if (/^https?:/i.test(s) && !/^https?:\/\//i.test(s)) s = s.replace(/^(https?):/i, "$1://");
      const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(s);
      if (scheme && !/^https?$/i.test(scheme[1])) {
        // `localhost:3000` and `example.com:8443` are host:port, not schemes.
        const hostPort = /^[a-z0-9.-]+:\d+(?:[/?#]|$)/i.test(s);
        if (!hostPort) return "";
      }
      if (!/^https?:\/\//i.test(s)) {
        const local = isLocalUrl("https://" + s);
        s = (local ? "http://" : "https://") + s;
      }
      let u;
      try {
        u = new URL(s);
      } catch {
        return "";
      }
      if (u.protocol !== "http:" && u.protocol !== "https:") return "";
      if (!u.hostname) return "";
      return u.href;
    }
    /* @url-helpers-end */
    function encodeOriginToken(origin, forced) {
      const token = btoa(origin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
      // Mirrors FORCE_PREFIX in lib/proxy.js: a dot is not base64url, so a
      // forced token can never be confused with a normal one.
      return (forced ? "f." : "") + token;
    }

    /**
     * Native carrier. For local/dev pages DSH proxies them same-origin, so the
     * iframe runs the real app and the injected overlay can annotate DOM nodes
     * without a screencast. A public page only reaches it through the explicit
     * "Force native view" override, remembered per origin; everything else is
     * handed to the CDP carrier (X-Frame-Options/CSP make a plain iframe
     * unreliable, and a forced page shares DSH's origin).
     */
    function IframePanel(props) {
      ensureIframeStyle();
      const start = normalizeUrl(props && props.initialUrl);
      // A saved "native" preference for a non-local origin is the explicit
      // override chosen from the CDP menu. It applies for the whole tab.
      const [forced] = useState(() => !!start && !isLocalUrl(start) && readCarrierPref(start) === "native");
      const HOME = start && (isLocalUrl(start) || forced) ? start : "http://localhost:3000";
      const [url, setUrl] = useState(HOME);
      const [input, setInput] = useState(HOME);
      const [nonce, setNonce] = useState(() => (globalThis.crypto?.randomUUID ? crypto.randomUUID() : String(Date.now())));
      const [reloadKey, setReloadKey] = useState(0);
      const [history, setHistory] = useState([HOME]);
      const [histIndex, setHistIndex] = useState(0);
      // The back/forward stack is also the address-bar history: same pages,
      // same order, so there is no second source of truth to keep in sync.
      const recent = useMemo(
        () => [...new Set(history.slice().reverse())].filter((u) => /^https?:/i.test(u)).slice(0, 30),
        [history]
      );
      const [recentId] = useState(() => "sp-recent-" + Math.random().toString(36).slice(2, 10));
      const [annotating, setAnnotating] = useState(false);
      const [pending, setPending] = useState(null);
      const [note, setNote] = useState("");
      const [picks, setPicks] = useState([]);
      const [ready, setReady] = useState(false);
      const [err, setErr] = useState("");
      // The URL the page actually ended at: a dev server can redirect to a
      // different path or port, and annotations/screenshots must cite the page
      // the user is looking at, not the seed they typed.
      const [realUrl, setRealUrl] = useState(HOME);
      const frameRef = useRef(null);

      const local = useMemo(() => isLocalUrl(url), [url]);
      // `local` decides the automatic carrier; `proxyable` is what actually
      // gates the iframe, and a forced origin makes any http(s) page proxyable.
      const proxyable = forced || local;
      const proxySrc = useMemo(() => {
        if (!proxyable) return "";
        try {
          const u = new URL(url);
          const token = encodeOriginToken(u.origin, forced);
          const path = u.pathname.replace(/^\//, "");
          const query = u.search ? u.search + "&nonce=" + encodeURIComponent(nonce) : "?nonce=" + encodeURIComponent(nonce);
          return "/api/sidepanel-web/p/" + token + "/" + path + query;
        } catch {
          return "";
        }
      }, [url, nonce, proxyable, forced]);

      // The proxy path handed to the composite renderer. Keeping it next to
      // `proxySrc` means both the iframe and the screenshot use the same
      // redirect-aware route.
      const proxyPath = proxyable ? proxySrc : "";
      useEffect(() => { setRealUrl(url); }, [url]);

      const post = useCallback((msg) => {
        const win = frameRef.current && frameRef.current.contentWindow;
        if (win) win.postMessage({ source: "sidepanel-web", nonce, ...msg }, "*");
      }, [nonce]);

      const navigate = useCallback((raw) => {
        const clean = normalizeUrl(raw);
        if (!clean) {
          setErr(t("网址无效，请输入 http(s) 地址"));
          return;
        }
        // A public site cannot be framed by default: hand it to the CDP
        // carrier, which renders it for real. A forced native tab keeps
        // everything on the proxy, public pages included.
        if (!forced && !isLocalUrl(clean)) {
          if (typeof props?.onOpenApp === "function" && nativeBridge()) { props.onOpenApp(clean); return; }
          if (typeof props?.onOpenRemote === "function") { props.onOpenRemote(clean); return; }
        }
        setErr("");
        setHistory((h) => [...h.slice(0, histIndex + 1), clean]);
        setHistIndex((i) => i + 1);
        setUrl(clean);
        setInput(clean);
        setReady(false);
        setPending(null);
        setNote("");
        setNonce(globalThis.crypto?.randomUUID ? crypto.randomUUID() : String(Date.now()));
      }, [histIndex, props, forced]);

      // The tab was re-navigated from outside (another chat link) while the
      // native carrier stayed mounted. Only react to a *new* seed: reacting to
      // `url` would drag the user back to the seed after an in-page link.
      const navUrlProp = normalizeUrl(props && props.initialUrl);
      const navigateRef = useRef(navigate);
      useEffect(() => { navigateRef.current = navigate; });
      const lastNavProp = useRef(navUrlProp);
      useEffect(() => {
        if (!navUrlProp || navUrlProp === lastNavProp.current) return;
        lastNavProp.current = navUrlProp;
        if (!forced && !isLocalUrl(navUrlProp)) {
          if (typeof props?.onOpenApp === "function" && nativeBridge()) { props.onOpenApp(navUrlProp); return; }
          if (typeof props?.onOpenRemote === "function") props.onOpenRemote(navUrlProp);
          return;
        }
        navigateRef.current(navUrlProp);
      }, [navUrlProp, props, forced]);

      useEffect(() => {
        function onMessage(e) {
          const d = e.data;
          if (!d || d.source !== "sidepanel-web" || d.nonce !== nonce) return;
          if (d.kind === "ready") {
            setReady(true);
            if (proxyable && annotating) {
              post({ kind: "mode", on: true });
              picks.forEach((p, i) => post({ kind: "pin", index: p.n || i + 1, rect: p.rect }));
            }
          } else if (d.kind === "pick") {
            setPending(d.payload);
            setNote("");
          } else if (d.kind === "cancel") {
            if (pending) {
              setPending(null);
              setNote("");
            } else {
              setAnnotating(false);
              post({ kind: "mode", on: false });
            }
          } else if (d.kind === "location" && typeof d.url === "string") {
            // The overlay reports the real URL after a server redirect (a dev
            // server moving the page to another path or port). The iframe stays
            // mounted; only the citation and the next Insert change. A page
            // served without the proxy shim cannot rebuild the target URL, so a
            // proxy path is ignored instead of poisoning the citation.
            if (/^https?:/i.test(d.url) && !d.url.includes("/api/sidepanel-web/p/")) {
              setRealUrl(d.url);
              // Show the page the server actually served, but never overwrite
              // an address the user is in the middle of typing.
              setInput((current) => (current === url ? d.url : current));
            }
          } else if ((d.kind === "navigate" || d.kind === "open") && typeof d.url === "string") {
            if (/^https?:/i.test(d.url)) navigate(d.url);
          }
        }
        window.addEventListener("message", onMessage);
        return () => window.removeEventListener("message", onMessage);
      }, [nonce, annotating, proxyable, picks, post, navigate, pending, url]);

      // Esc from the toolbar side (focus outside the iframe). Inside the page
      // the overlay posts "cancel"; both paths close the note card first and
      // then leave annotate mode.
      useEffect(() => {
        if (!annotating) return undefined;
        const onKey = (ev) => {
          if (ev.key !== "Escape") return;
          ev.preventDefault();
          ev.stopPropagation();
          if (pending) {
            setPending(null);
            setNote("");
            return;
          }
          setAnnotating(false);
          post({ kind: "mode", on: false });
        };
        window.addEventListener("keydown", onKey, true);
        return () => window.removeEventListener("keydown", onKey, true);
      }, [annotating, pending, post]);

      function go(delta) {
        const next = histIndex + delta;
        if (next < 0 || next >= history.length) return;
        setHistIndex(next);
        setUrl(history[next]);
        setInput(history[next]);
        setReady(false);
        setPending(null);
        setNote("");
        setNonce(globalThis.crypto?.randomUUID ? crypto.randomUUID() : String(Date.now()));
      }

      function toggleAnnotate() {
        if (!proxyable) {
          if (typeof props?.onOpenRemote === "function") props.onOpenRemote(url);
          return;
        }
        const next = !annotating;
        setAnnotating(next);
        setPending(null);
        setNote("");
        post({ kind: "mode", on: next });
      }

      async function savePick() {
        if (!pending) return;
        const pageUrl = realUrl || url;
        const payload = { ...pending, page: { ...(pending.page || {}), url: pageUrl } };
        // Persist the full DOM payload first: the chat only gets the compact
        // line, and the agent can open the JSON when it needs HTML, styles or
        // geometry. The server also renumbers across sessions so two picks
        // never share a number in today's file.
        let file = "";
        // Continue from the last number in this batch (the server may have
        // renumbered it to avoid a collision with today's file).
        let useN = picks.reduce((max, pick) => Math.max(max, Number(pick.n) || 0), 0) + 1;
        const saveCtl = typeof AbortController === "function" ? new AbortController() : null;
        const saveTimer = saveCtl ? setTimeout(() => { try { saveCtl.abort(); } catch {} }, 2000) : 0;
        try {
          const res = await pfetch(ROUTES.annotations, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ element: payload, note, n: useN }),
            signal: saveCtl ? saveCtl.signal : undefined,
          });
          const saved = await res.json();
          if (saved && saved.ok) {
            file = saved.file || "";
            if (saved.n) useN = saved.n;
          }
        } catch {} finally {
          if (saveTimer) clearTimeout(saveTimer);
        }
        const line = buildLine(payload, note, useN, file);
        const nextPicks = [...picks, { line, selector: pending.selector, n: useN, rect: pending.rect }];
        setPicks(nextPicks);
        post({ kind: "pin", index: useN, rect: pending.rect });
        setPending(null);
        setNote("");
      }

      function insertAll() {
        if (!picks.length) return;
        const marks = picks
          .map((pick) => ({ selector: pick.selector, n: pick.n }))
          .filter((mark) => mark.selector);
        const done = () => {
          setPicks([]);
          post({ kind: "clear" });
        };
        enqueue(picks.map((pick) => pick.line).join("\n\n"), null);
        try { if (typeof flush === "function") flush(); } catch {}
        const attach = typeof attachExtra === "function" ? attachExtra : null;
        if (!attach) {
          setErr(t("没能把标注图片附到输入框"));
          done();
          return;
        }
        (async () => {
          let attached = false;
          try {
            // `proxyPath` is the same URL the iframe is showing, so the
            // screenshot is captured through the proxy (redirects, port hops
            // and cookie jar included) instead of a second, direct render.
            const ctl = typeof AbortController === "function" ? new AbortController() : null;
            const timer = ctl ? setTimeout(() => { try { ctl.abort(); } catch {} }, 20000) : 0;
            let out = null;
            try {
              const res = await pfetch(ROUTES.composite, {
                method: "POST",
                headers: { "content-type": "application/json" },
                body: JSON.stringify({ url: realUrl || url, proxyPath: proxyPath || "", marks }),
                signal: ctl ? ctl.signal : undefined,
              });
              out = await res.json();
            } finally {
              if (timer) clearTimeout(timer);
            }
            if (out && out.ok && out.data) {
              attached = attach([{
                data: out.data,
                mime: "image/png",
                name: "annotations.png"
              }]);
            }
          } catch {}
          if (!attached) setErr(t("没能把标注图片附到输入框"));
          done();
        })();
      }

      const src = proxyable ? proxySrc : url;
      const frame = h("iframe", {
        ref: frameRef,
        key: (proxyable ? "proxy" : "live") + ":" + src + ":" + reloadKey,
        src,
        className: "ab2-frame",
        sandbox: proxyable
          ? "allow-scripts allow-forms allow-same-origin allow-popups"
          : "allow-scripts allow-forms allow-same-origin allow-popups allow-popups-to-escape-sandbox",
        allow: "clipboard-write; fullscreen",
        referrerPolicy: "no-referrer",
        title: "Browser",
        onLoad: () => {
          setReady(true);
          if (proxyable && annotating) post({ kind: "mode", on: true });
        },
      });

      return h("div", { className: "ab2-root" },
        h("div", { className: "ab2-bar" },
          h("button", { className: "ab2-btn", disabled: histIndex <= 0, title: t("后退"), onClick: () => go(-1) }, "‹"),
          h("button", { className: "ab2-btn", disabled: histIndex >= history.length - 1, title: t("前进"), onClick: () => go(1) }, "›"),
          h("button", { className: "ab2-btn", title: t("刷新"), onClick: () => { setReady(false); setReloadKey((k) => k + 1); } }, "⟳"),
          h("input", {
            className: "ab2-addr",
            value: input,
            spellCheck: false,
            list: recentId,
            placeholder: t("输入网址，回车打开"),
            title: t("输入 example.com 也可以，会自动补 https://"),
            onChange: (e) => setInput(e.target.value),
            onKeyDown: (e) => { if (e.key === "Enter") navigate(input); },
          }),
          h("datalist", { id: recentId }, ...recent.map((u) => h("option", { key: u, value: u }))),
          h("button", { className: "ab2-btn", title: t("打开地址"), onClick: () => navigate(input) }, "→"),
          // Always available: local sites the proxy cannot drive (heavy JS
          // apps) switch to the real-browser carrier without losing the tab.
          h("button", {
            className: "ab2-btn",
            title: t("Remote view (CDP): render this site in a real browser"),
            onClick: () => { if (typeof props?.onOpenRemote === "function") props.onOpenRemote(url); },
          }, t("Vista remota")),
          h("button", {
            className: "ab2-btn" + (annotating ? " on" : ""),
            disabled: !proxyable,
            title: proxyable
              ? (annotating ? t("关闭标注（Esc）") : t("开启后可点选画面里的元素"))
              : "Only local/dev pages are annotatable here",
            onClick: toggleAnnotate,
          }, annotating ? t("关闭标注（Esc）") : t("标注")),
          h("button", {
            className: "ab2-btn",
            title: t("插入对话"),
            disabled: !picks.length,
            onClick: insertAll,
          }, t("插入 ") + (picks.length || "")),
        ),
        h(BuildBanner, { visible: !props || props.visible !== false }),
        err ? h("div", { className: "ab2-err" }, err) : null,
        forced && !isLocalUrl(url)
          ? h("div", { className: "ab2-warn" }, t("Forced native view: this page shares DSH's origin. Only use it with sites you trust."))
          : null,
        frame,
        pending ? h("div", { className: "ab2-note" },
          h("div", { className: "ab2-note-title" }, pending.tag + (pending.id ? "#" + pending.id : "")),
          h("div", { className: "ab2-note-text" }, pending.text || pending.label || pending.selector || ""),
          h("textarea", {
            autoFocus: true,
            value: note,
            placeholder: t("这个元素要改成什么？"),
            onChange: (e) => setNote(e.target.value),
            onKeyDown: (e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) savePick(); },
          }),
          h("div", { className: "ab2-note-actions" },
            h("button", { className: "ab2-btn", onClick: () => { setPending(null); setNote(""); } }, t("取消")),
            h("button", { className: "ab2-btn ab2-primary", onClick: savePick }, t("加入列表")),
          ),
        ) : null,
      );
    }

    /**
     * One tab body, two carriers.
     *
     *  - public http(s)  → PanelTab  (CDP screencast: works on any site)
     *  - localhost/.local/private IP → IframePanel (same-origin proxy: native
     *    rendering, DOM annotation, no screencast cost)
     *
     * The carrier is decided per URL and can be overridden from the ⋯ menu or
     * by opening a URL of the other kind.
     */
    /** Last carrier the user picked for one site, so reopening it keeps the choice. */
    const CARRIER_PREF_PREFIX = "sidepanel-web:carrier:";

    function carrierPrefKey(url) {
      try { return CARRIER_PREF_PREFIX + new URL(url).origin; } catch { return ""; }
    }

    function AppNativePanel(props) {
      const containerRef = useRef(null);
      const carrierRef = useRef(null);
      const startUrl = normalizeUrl(props && props.initialUrl) || "";
      const [url, setUrl] = useState(startUrl);
      const [input, setInput] = useState(startUrl);
      const [title, setTitle] = useState("");
      const [loading, setLoading] = useState(!!startUrl);
      const [err, setErr] = useState("");
      const [dead, setDead] = useState(false);

      useEffect(() => {
        const container = containerRef.current;
        if (!container) return undefined;
        let alive = true;
        const sessionId = (props && (props.sessionId || (props.session && (props.session.sessionId || props.session.id)))) || "";
        const workspacePath = (props && props.workspacePath) || "";
        const carrier = createNativeCarrier({
          container,
          url: startUrl,
          workspaceKey: workspaceKeyFor({ sessionId, workspacePath }),
          onEvent: (event) => {
            if (!alive || !event) return;
            if (event.type === "navigated" || event.type === "open-requested") {
              if (event.url) { setUrl(event.url); setInput(event.url); }
            } else if (event.type === "title") {
              setTitle(event.title || "");
            } else if (event.type === "loading") {
              setLoading(!!event.loading);
            } else if (event.type === "failed") {
              setErr(String(event.error || "load failed"));
              setLoading(false);
            } else if (event.type === "destroyed") {
              if (!dead) setDead(true);
              setLoading(false);
              setErr(String((event && event.error) || "La vista de l'aplicacio s'ha tancat."));
              // A dead webview is a blank pane otherwise; the CDP carrier can
              // still show the page.
              if (typeof props?.onFallback === "function") props.onFallback(startUrl);
            }
          }
        });
        carrierRef.current = carrier;
        carrier.ready().then(() => {
          if (!alive) return;
          setLoading(false);
          try {
            const el = carrier.element;
            if (el && el.style) { el.style.width = "100%"; el.style.height = "100%"; el.style.border = "0"; el.style.display = "flex"; }
          } catch {}
        }).catch((error) => {
          if (!alive) return;
          setDead(true);
          setLoading(false);
          setErr(String((error && error.message) || error));
          if (typeof props?.onFallback === "function") props.onFallback(startUrl);
        });
        return () => {
          alive = false;
          carrierRef.current = null;
          carrier.dispose();
        };
      }, []);

      /* The sidebar reopens the single browser tab on a new link: the webview
       * instance survives, so the fresh URL has to be loaded explicitly. */
      const firstCarrierLoad = useRef(true);
      useEffect(() => {
        if (firstCarrierLoad.current) { firstCarrierLoad.current = false; return; }
        const carrier = carrierRef.current;
        if (carrier && startUrl) carrier.loadUrl(startUrl).catch(() => {});
      }, [startUrl]);

      const go = (event) => {
        if (event && typeof event.preventDefault === "function") event.preventDefault();
        const next = normalizeUrl(input);
        if (!next) { setErr(t("网址无效，请输入 http(s) 地址")); return; }
        setErr("");
        if (isLocalUrl(next)) {
          // A local/dev page needs the same-origin proxy to stay annotatable.
          if (typeof props?.onOpenProxy === "function") props.onOpenProxy(next);
          return;
        }
        setUrl(next);
        setLoading(true);
        const carrier = carrierRef.current;
        if (carrier) carrier.loadUrl(next);
      };

      const act = (what) => {
        const carrier = carrierRef.current;
        if (!carrier) return;
        if (what === "back") carrier.goBack();
        else if (what === "forward") carrier.goForward();
        else if (what === "reload") carrier.reload();
      };

      return h("div", { className: "ab2-root" },
        h("div", { className: "ab2-bar" },
          h("button", { type: "button", className: "ab2-btn", title: t("后退"), onClick: () => act("back") }, "\u2039"),
          h("button", { type: "button", className: "ab2-btn", title: t("前进"), onClick: () => act("forward") }, "\u203a"),
          h("button", { type: "button", className: "ab2-btn", title: t("刷新"), onClick: () => act("reload") }, "\u21bb"),
          h("form", { style: { display: "flex", flex: "1 1 auto", minWidth: 0, gap: "6px" }, onSubmit: go },
            h("input", {
              className: "ab2-addr",
              value: input,
              spellCheck: false,
              onChange: (event) => setInput(event.currentTarget.value),
              placeholder: "https://",
              "aria-label": t("地址")
            }),
            h("button", { type: "submit", className: "ab2-btn ab2-primary" }, "IR")
          )
        ),
        h("div", { className: "ab2-note" }, t("Navegador de l'aplicació") + (title ? " · " + title : "")),
        h(BuildBanner, { visible: !props || props.visible !== false }),
        err ? h("div", { className: "ab2-err" }, err) : null,
        h("div", { className: "ab2-frame", ref: containerRef, style: { position: "relative", display: "flex", flexDirection: "column" }, "aria-label": "Browser" })
      );
    }

    function readCarrierPref(url) {
      const key = carrierPrefKey(url);
      if (!key) return "";
      try {
        const value = window.localStorage.getItem(key);
        return value === "native" || value === "remote" || value === "app" ? value : "";
      } catch {
        return "";
      }
    }

    function writeCarrierPref(url, carrier) {
      const key = carrierPrefKey(url);
      if (!key) return;
      try { window.localStorage.setItem(key, carrier); } catch {}
    }

    /**
     * The carrier for one address: the user's last choice for that site wins,
     * then the default rule (local/dev → same-origin proxy, anything else →
     * CDP). Both carriers stay reachable from the panel, so a local site the
     * proxy cannot handle (heavy JS apps) can always be switched to CDP.
     */
    function preferredCarrier(url) {
      const saved = readCarrierPref(url);
      if (saved) return saved;
      // Desktop with the app webview: public pages render in the app's own
      // Chromium, not through the proxy and not through an external Chrome.
      if (url && !isLocalUrl(url) && nativeBridge()) return "app";
      return url && isLocalUrl(url) ? "native" : "remote";
    }

    /** The command README tells the user to run again after an update. */
    const RESTART_COMMAND = "dsh web";

    /**
     * Copy for the stale-build warning, or null when the running build still
     * matches the folder. Kept separate so the browser-free smoke test can
     * assert the exact sentence a user sees.
     */
    function buildWarning(build) {
      if (!build || build.stale !== true) return null;
      const changes = Array.isArray(build.changes) ? build.changes : [];
      const loaded = String(build.version || "");
      const disk = String(build.diskVersion || "");
      return {
        text: t("插件文件已在磁盘上更新，重启 DSH 后生效"),
        // Both versions answer "which build am I on?" before the restart.
        versions: disk && disk !== loaded ? t("已加载版本 ") + (loaded || "?") + t("，磁盘上是 ") + disk : "",
        command: RESTART_COMMAND,
        detail: changes.map((c) => c.path + " (" + c.kind + ")").join("\n")
      };
    }

    /** /status reply used by a carrier that has no poll of its own. */
    function buildTransport() {
      return request(ROUTES.status, null, 8000).then(readJson);
    }

    /** Clipboard is optional: a panel served over plain http may not expose it. */
    async function copyRestartCommand(text) {
      try {
        const clipboard = typeof navigator !== "undefined" && navigator.clipboard;
        if (!clipboard || typeof clipboard.writeText !== "function") return false;
        // Report what the clipboard accepted, not what it was asked to do.
        await clipboard.writeText(text);
        return true;
      } catch {
        return false;
      }
    }

    /**
     * A custom UA that is not a Chrome UA cannot be honoured: the panel keeps the
     * real Chrome version, and saying so is the only way the user learns it.
     */
    function UaRejectedNotice(props) {
      if (!props || props.uaRejected !== true) return null;
      return h(
        "div",
        { className: "ab-note-warn", role: "status" },
        h(Icon, { name: "alert", size: 12 }),
        h("span", null, t("自定义 UA 不是 Chrome UA，已忽略：浏览器继续使用真实 Chrome 版本。"))
      );
    }

    /**
     * DSH keeps imported modules in memory, so a file replaced on disk stays
     * invisible until a restart. A carrier that already polls /status passes its
     * reply down as `build`; the others poll here, and only while visible.
     */
    function BuildBanner(props) {
      const supplied = !!props && Object.prototype.hasOwnProperty.call(props, "build");
      const visible = !props || props.visible !== false;
      const transport = (props && props.transport) || buildTransport;
      const [fetched, setFetched] = useState(null);
      const [copied, setCopied] = useState("");
      const copyTimer = useRef(0);
      useEffect(() => () => clearTimeout(copyTimer.current), []);
      useEffect(() => {
        if (supplied || !visible) return undefined;
        let alive = true;
        let timer = 0;
        const poll = async () => {
          try {
            // A backgrounded browser tab is not on screen either: skip the tick.
            if (!document.hidden) {
              const reply = await transport();
              if (alive) setFetched(reply && reply.build ? reply.build : null);
            }
          } catch {}
          if (alive) timer = setTimeout(poll, 15000);
        };
        poll();
        return () => {
          alive = false;
          clearTimeout(timer);
        };
      }, [supplied, visible, transport]);
      const warning = buildWarning(supplied ? props.build : fetched);
      if (!warning) return null;
      const copy = async () => {
        const accepted = await copyRestartCommand(warning.command);
        setCopied(accepted ? "ok" : "fail");
        clearTimeout(copyTimer.current);
        copyTimer.current = setTimeout(() => setCopied(""), 1600);
      };
      return h(
        "div",
        { className: "ab-build", title: warning.detail },
        h(Icon, { name: "alert", size: 12 }),
        h("span", { role: "status" }, warning.text),
        warning.versions ? h("span", { className: "ab-build-vers" }, warning.versions) : null,
        h(
          "button",
          {
            type: "button",
            className: "ab-build-copy",
            title: t("复制重启命令"),
            "aria-label": t("复制重启命令"),
            onClick: copy
          },
          warning.command
        ),
        copied ? h("span", { className: "ab-build-copied", role: "status" }, copied === "ok" ? t("已复制") : t("无法复制")) : null
      );
    }

    function BrowserTab(props) {
      const navInfo = typeof (props && props.useTabInfo) === "function" ? props.useTabInfo() : null;
      const navTab = (navInfo && navInfo.tab) || null;
      // rc.4 reports visibility only through useTabInfo().tab.visible; older
      // hosts passed a flat `visible` prop. A hidden tab must do no background work.
      const flatVisible = !props || props.visible !== false;
      const visible = flatVisible && (!navTab || navTab.visible !== false);
      const tabNav = (navTab && navTab.navigation) || null;
      const paramUrl = (tabNav && tabNav.params && normalizeUrl(tabNav.params.url)) || "";
      const revision = tabNav ? (tabNav.revision || 0) : 0;
      /* The host marks the conversation's sidebar with data-sidebar-right-session; read it
       * from a probe before any page request so the first shot/stream is not "default". */
      const probeRef = useRef(null);
      const [domSid, setDomSid] = useState(null);
      useLayoutEffect(() => {
        const o = probeRef.current && probeRef.current.closest("[data-sidebar-right-session]");
        setDomSid((o && o.dataset.sidebarRightSession) || "");
      }, []);
      const sid = useSessionId(props, navInfo, domSid);
      const ownSessionId = (props && (props.sessionId || (props.session && (props.session.sessionId || props.session.id)) || (props.tab && props.tab.sessionId)))
        || (navInfo && (navInfo.sessionId || (navInfo.tab && navInfo.tab.sessionId))) || "";
      // rc.4 dropped the flat `workspacePath` prop. The desktop lease still
      // keys on the workspace cwd, read from the framework `useSessions` hook.
      const useSessions = props && props.useSessions;
      const sessionCwd = typeof useSessions === "function"
        ? useSessions((s) => (ownSessionId && s && s.byId ? (s.byId[ownSessionId] && s.byId[ownSessionId].cwd) || "" : ""))
        : "";
      const workspacePath = (props && (props.workspacePath || (props.workspace && props.workspace.path)))
        || (typeof sessionCwd === "string" ? sessionCwd : "");
      if (domSid !== null && visible) activeSid = sid;
      const [carrier, setCarrier] = useState(() => preferredCarrier(paramUrl));
      const [seed, setSeed] = useState(paramUrl);
      const seenRevision = useRef(0);
      // A host navigation (revision bump) must reach the carrier in the same
      // render it arrives: waiting for the effect below would pass one stale
      // initialUrl while PanelTab's own useTabInfo already reports the new
      // params, queuing an older navigation that can overwrite the new one.
      const liveSeed = paramUrl && revision !== seenRevision.current ? paramUrl : seed;

      useEffect(() => {
        if (!paramUrl) return;
        if (revision === seenRevision.current) return;
        seenRevision.current = revision;
        setSeed(paramUrl);
        setCarrier(preferredCarrier(paramUrl));
      }, [paramUrl, revision]);

      const openRemote = useCallback((url) => {
        writeCarrierPref(url, "remote");
        setSeed(url);
        setCarrier("remote");
      }, []);
      const openNative = useCallback((url) => {
        writeCarrierPref(url, "native");
        setSeed(url);
        setCarrier("native");
      }, []);
      const openApp = useCallback((url) => {
        writeCarrierPref(url, "app");
        setSeed(url);
        setCarrier("app");
      }, []);

      if (domSid === null) return h("span", { ref: probeRef, hidden: true });
      if (carrier === "app") {
        return h(AppNativePanel, {
          key: sid,
          initialUrl: liveSeed,
          sessionId: ownSessionId,
          workspacePath,
          visible,
          onOpenProxy: openNative,
          onFallback: openRemote
        });
      }
      return carrier === "native"
        ? h(IframePanel, { key: sid, initialUrl: liveSeed, onOpenRemote: openRemote, onOpenApp: openApp, visible })
        : h(PanelTab, {
            key: sid,
            sid,
            initialUrl: liveSeed,
            useTabInfo: props && props.useTabInfo,
            visible,
            onOpenNative: openNative
          });
    }

    /* 长文本胶囊（dsh-paste-chip）桥：拿到服务能力，写草稿时优先走胶囊 */
    const chipBridge = { svc: null, tried: false };

    /* ------------------------------------------------------------------ *
     * Composer writer: the dock seat is the only place with InputActions.
     * Prefer insertText at the caret (does not clobber the draft); fall back
     * to setDraft only when the editor refuses the captured span.
     * ------------------------------------------------------------------ */
    function DraftWriter(props) {
      const live = typeof props.useInput === "function" ? props.useInput((s) => s) : null;
      useEffect(() => {
        publishSession(props.sessionId || (props.session && (props.session.sessionId || props.session.id)) || "");
      }, [props.sessionId, props.session]);
      useEffect(() => {
        // One image draft, reused by the annotation Insert path. The
        // conversation service is session-scoped like the queue dock uses;
        // the root injection is the fallback.
        const attach = (images) => {
          const list = (images || []).filter(Boolean);
          // Slot props are not identical across DSH versions: be tolerant of a
          // session object instead of a flat sessionId, or the image silently
          // never reaches the composer.
          const sessionId = props.sessionId
            || (props.session && (props.session.sessionId || props.session.id))
            || "";
          if (!list.length || !sessionId) return false;
          const actions = props.inputActions;
          if (!actions) return false;
          let svc = conversationBridge.svc;
          try {
            const scoped = sessionsBridge.svc && sessionsBridge.svc.scope(sessionId);
            const fromScope = scoped && typeof scoped.get === "function" ? scoped.get("conversation") : null;
            if (fromScope) svc = fromScope;
          } catch {}
          if (!svc) return false;
          if (typeof svc.createDrafts !== "function" || typeof actions.addAttachments !== "function") return false;
          try {
            const files = list.map(cropFile).filter(Boolean);
            if (!files.length) return false;
            // rc.4 takes uploadImages as the third argument; a right-sidebar
            // tab lives in an ordinary user Session, which stages image uploads.
            const drafts = svc.createDrafts(sessionId, files, true) || [];
            const ids = drafts.map((draft) => draft && draft.id).filter(Boolean);
            if (!ids.length) return false;
            return actions.addAttachments(ids) !== false;
          } catch (e) {
            if (typeof console !== "undefined" && console.warn) {
              console.warn("[sidepanel-web] attaching annotation image failed", e);
            }
            return false;
          }
        };
        attachExtra = attach;

        const ownFlush = () => {
          if (!queue.length) return;
          const actions = props.inputActions;
          if (!actions) return;
          const items = queue.splice(0);
          const add = items.map((item) => item.text).join("\n");
          let placed = false;

          try {
            if (typeof actions.captureInsertion === "function" && typeof actions.insertText === "function") {
              const span = actions.captureInsertion();
              if (actions.insertText(add, span) !== false) placed = true;
            }
          } catch (e) {
            if (typeof console !== "undefined" && console.warn) {
              console.warn("[sidepanel-web] insertText failed, falling back to setDraft", e);
            }
          }

          if (!placed) {
            const draft = live && typeof live.draft === "string" ? live.draft : "";
            const next = draft ? draft + (/\n$/.test(draft) ? "" : "\n") + add : add;
            try {
              if (typeof actions.setDraft !== "function") throw new Error("setDraft unavailable");
              actions.setDraft(next);
              placed = true;
            } catch (e) {
              queue.unshift(...items); // keep the content for the next tick
              if (typeof console !== "undefined" && console.warn) {
                console.warn("[sidepanel-web] setDraft failed, re-queued", e);
              }
            }
          }

          if (!placed) return;
          const images = items.map((item) => item.image).filter(Boolean);
          if (images.length) attach(images);
        };
        flush = ownFlush;
        const timer = setInterval(() => {
          if (queue.length) ownFlush();
        }, 500);
        return () => {
          clearInterval(timer);
          if (flush === ownFlush) flush = null;
          if (attachExtra === attach) attachExtra = null;
        };
      }, [live, props.inputActions, props.sessionId]);
      return null;
    }

    /* ------------------------------------------------------------------ *
     * 插件设置页（Plugins → dsh-sidepanel-web）
     *
     * 宿主自带的设置表单只投影宿主的 Config，管不到「这台机器上 Chrome 在哪」。
     * 所以这一页自己来：检测本机浏览器，找不到就用文件浏览器挑一个，存到覆盖文件
     * （lib/settings.js），面板和启动器读的都是它。
     * ------------------------------------------------------------------ */
    const CF_STYLE_ID = "sidepanel-web-config-style";
    const CF_CSS = `
.cf-root{display:flex;flex-direction:column;gap:10px;max-width:640px;
  color:var(--dsw-alias-label-primary,#e6edf3);font-size:13px;line-height:1.5}
.cf-summary{color:var(--dsw-alias-label-secondary,#9aa4af);font-size:13px}
.cf-label{font-size:11px;font-weight:600;letter-spacing:.03em;text-transform:uppercase;
  color:var(--dsw-alias-label-tertiary,#7d8590);margin-bottom:4px}
.cf-row{display:flex;align-items:center;gap:6px;flex-wrap:wrap}
.cf-input{flex:1;min-width:0;height:30px;padding:0 8px;border:1px solid var(--dsw-alias-border-l2,#30363d);
  border-radius:var(--dsw-radius-sm,6px);background:transparent;color:inherit;
  font-family:var(--dsw-font-mono,ui-monospace,monospace);font-size:12px;outline:none}
.cf-input::placeholder{color:var(--dsw-alias-label-tertiary,#7d8590);font-family:inherit}
.cf-input:focus-visible{box-shadow:0 0 0 var(--dsw-focus-ring-width,2px) var(--dsw-focus-ring-color,#1f6feb)}
.cf-btn{height:30px;padding:0 10px;border:1px solid var(--dsw-alias-border-l2,#30363d);
  border-radius:var(--dsw-radius-sm,6px);background:transparent;color:inherit;cursor:pointer;
  font:inherit;font-size:12px;white-space:nowrap}
.cf-btn:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.16))}
.cf-btn:disabled{opacity:.5;cursor:default}
.cf-btn--primary{background:var(--dsw-alias-state-business-primary,#2563eb);border-color:transparent;
  color:#fff;font-weight:600}
.cf-chips{display:flex;flex-wrap:wrap;gap:6px}
.cf-chip{display:inline-flex;align-items:center;gap:6px;max-width:100%;height:26px;padding:0 8px;
  border:1px solid var(--dsw-alias-border-l2,#30363d);border-radius:999px;background:transparent;
  color:inherit;cursor:pointer;font-size:12px}
.cf-chip:hover{border-color:var(--dsw-alias-label-secondary,#9aa4af)}
.cf-chip[data-current="1"]{border-color:var(--dsw-alias-state-business-primary,#2563eb);
  color:var(--dsw-alias-state-business-primary,#2563eb)}
.cf-chip code{font-family:var(--dsw-font-mono,ui-monospace,monospace);font-size:11px;
  overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.cf-hint{color:var(--dsw-alias-label-tertiary,#7d8590);font-size:12px}
.cf-check{display:inline-flex;align-items:center;gap:6px;font-size:13px;cursor:pointer}
.cf-check input{margin:0;accent-color:var(--dsw-alias-state-business-primary,#2563eb)}
.cf-explorer{border:1px solid var(--dsw-alias-border-l2,#30363d);border-radius:var(--dsw-radius-md,8px);
  overflow:hidden}
.cf-explorer-head{display:flex;align-items:center;gap:6px;padding:6px 8px;
  border-bottom:1px solid var(--dsw-alias-border-l1,#21262d);
  background:var(--dsw-alias-bg-layer-2,rgba(127,127,127,.06))}
.cf-path{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;direction:rtl;
  text-align:left;font-family:var(--dsw-font-mono,ui-monospace,monospace);font-size:11px;
  color:var(--dsw-alias-label-secondary,#9aa4af)}
.cf-list{max-height:220px;overflow:auto;margin:0;padding:0;list-style:none}
.cf-item{display:flex;align-items:center;gap:8px;width:100%;padding:5px 8px;border:0;background:transparent;
  color:inherit;cursor:pointer;font:inherit;font-size:12px;text-align:left}
.cf-item:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.16))}
.cf-item span{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.cf-item i{flex:none;font-style:normal;color:var(--dsw-alias-label-tertiary,#7d8590)}
.cf-empty{padding:10px 8px;color:var(--dsw-alias-label-tertiary,#7d8590);font-size:12px}
.cf-err{padding:6px 8px;border-radius:var(--dsw-radius-sm,6px);
  border:1px solid var(--dsw-alias-state-error-primary,#f85149);
  color:var(--dsw-alias-state-error-primary,#f85149);font-size:12px;word-break:break-word}
.cf-ok{color:var(--dsw-alias-label-secondary,#9aa4af);font-size:12px}
.cf-acts{display:flex;align-items:center;gap:8px;flex-wrap:wrap;max-width:640px}
.cf-acts .cf-spacer{flex:1}
`;

    /** 设置页的样式单独一段，插件页里不会挂载面板，不能指望 ensureStyle。 */
    function ensureConfigStyle() {
      if (typeof document === "undefined") return;
      const existing = document.getElementById(CF_STYLE_ID);
      if (existing) {
        if (existing.textContent !== CF_CSS) existing.textContent = CF_CSS;
        return;
      }
      const el = document.createElement("style");
      el.id = CF_STYLE_ID;
      el.textContent = CF_CSS;
      document.head.appendChild(el);
    }

    /** 面板浮窗和插件设置页共用的一次请求。 */
    async function settingsRequest(init) {
      const res = await request(ROUTES.settings, init, 20000);
      return readJson(res);
    }

    /** 路径只露尾巴两段：chip 里放得下，也还认得出。 */
    function tailPath(path) {
      const parts = String(path || "").split(/[\\/]/).filter(Boolean);
      if (!parts.length) return "";
      const tail = parts.slice(-2).join("/");
      return parts.length > 2 ? `…/${tail}` : tail;
    }

    /**
     * 插件配置页：不在 `plugins.row.config` / `plugins.bundle.config` 里时渲染成
     * 一行说明，在页面里就是完整的设置表单。
     */
    function ConfigPage(props) {
      ensureConfigStyle();
      const page = props && props.view === "page";
      const [loaded, setLoaded] = useState(false);
      const [chromePath, setChromePath] = useState("");
      const [wsUrl, setWsUrl] = useState("");
      const [autoLaunch, setAutoLaunch] = useState(true);
      const [headless, setHeadless] = useState(true);
      const [humanMode, setHumanMode] = useState(true);
      const [locale, setLocale] = useState("");
      const [ua, setUa] = useState("");
      const [timezone, setTimezone] = useState("");
      const [candidates, setCandidates] = useState([]);
      const [listing, setListing] = useState(null);
      const [onlyExe, setOnlyExe] = useState(true);
      const [busy, setBusy] = useState("");
      const [err, setErr] = useState("");
      const [note, setNote] = useState("");
      const [uaRejected, setUaRejected] = useState(false);

      const load = useCallback(async () => {
        setBusy("load");
        setErr("");
        try {
          const d = await settingsRequest(null);
          if (!d || d.ok === false) throw new Error((d && d.error) || t("读取设置失败"));
          const c = (d && d.config) || {};
          setChromePath(String(c.chromePath || ""));
          setWsUrl(String(c.wsUrl || ""));
          setAutoLaunch(c.autoLaunch !== false);
          setHeadless(c.headless !== false);
          setHumanMode(c.humanMode !== false);
          setLocale(String(c.locale || ""));
          setUa(String(c.ua || ""));
          setTimezone(String(c.timezone || ""));
          setCandidates(Array.isArray(d.candidates) ? d.candidates : []);
          setUaRejected(!!(d.human && d.human.uaRejected));
          setLoaded(true);
        } catch (e) {
          setErr(humanError(e, t("读取设置失败")));
        } finally {
          setBusy("");
        }
      }, []);

      useEffect(() => {
        if (page && !loaded) load();
      }, [page, loaded, load]);

      const detect = useCallback(async () => {
        setBusy("detect");
        setErr("");
        setNote("");
        try {
          const d = await settingsRequest(null);
          if (!d || d.ok === false) throw new Error((d && d.error) || t("读取设置失败"));
          const list = Array.isArray(d.candidates) ? d.candidates : [];
          setCandidates(list);
          const first = list.find((c) => c && c.exists);
          if (first) setChromePath(first.path);
          setNote(first ? t("找到了浏览器，选中后保存。") : t("这台机器上没找到浏览器，用下面的浏览器选一个。"));
        } catch (e) {
          setErr(humanError(e, t("检测失败")));
        } finally {
          setBusy("");
        }
      }, []);

      const browse = useCallback(async (target) => {
        setBusy("browse");
        setErr("");
        try {
          const query = "?executables=" + (onlyExe ? "1" : "0") + (target ? "&path=" + encodeURIComponent(target) : "");
          const res = await request(ROUTES.browse + query, null, 15000);
          const d = await readJson(res);
          if (!d || d.ok === false) throw new Error((d && d.error) || t("无法读取目录"));
          setListing(d);
        } catch (e) {
          setErr(humanError(e, t("无法读取目录")));
        } finally {
          setBusy("");
        }
      }, [onlyExe]);

      const save = useCallback(async (reset) => {
        setBusy("save");
        setErr("");
        setNote("");
        try {
          const body = reset ? { reset: true } : { patch: { chromePath, wsUrl, autoLaunch, headless, humanMode, locale, ua, timezone } };
          const d = await settingsRequest({
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify(body)
          });
          if (!d || d.ok === false) throw new Error((d && d.error) || t("保存失败"));
          if (reset) {
            const c = (d && d.config) || {};
            setChromePath(String(c.chromePath || ""));
            setWsUrl(String(c.wsUrl || ""));
            setAutoLaunch(c.autoLaunch !== false);
            setHeadless(c.headless !== false);
            setHumanMode(c.humanMode !== false);
            setLocale(String(c.locale || ""));
            setUa(String(c.ua || ""));
            setTimezone(String(c.timezone || ""));
            setNote(t("已恢复默认。"));
          } else {
            setNote(t("已保存。侧栏面板下次连接时生效。"));
            // Ask again so the notice reflects what the host accepted, not the draft.
            const fresh = await settingsRequest(null).catch(() => null);
            if (fresh && fresh.human) setUaRejected(fresh.human.uaRejected === true);
          }
        } catch (e) {
          setErr(humanError(e, t("保存失败")));
        } finally {
          setBusy("");
        }
      }, [chromePath, wsUrl, autoLaunch, headless, humanMode, locale, ua, timezone]);

      if (!page) return h("span", { className: "cf-summary" }, t("自动探测本机的 Chrome；找不到就用文件浏览器挑一个。"));

      const found = candidates.filter((c) => c && c.exists);
      const chip = (c) =>
        h(
          "button",
          {
            key: c.path,
            type: "button",
            className: "cf-chip",
            "data-current": c.path === chromePath ? "1" : "0",
            title: c.path,
            onClick: () => {
              setChromePath(c.path);
              setNote("");
            }
          },
          h("code", null, tailPath(c.path)),
          c.source && c.source.startsWith("env:") ? h("i", null, t("环境变量")) : null
        );

      const explorer = !listing
        ? null
        : h(
            "div",
            { className: "cf-explorer" },
            h(
              "div",
              { className: "cf-explorer-head" },
              h(
                "button",
                {
                  type: "button",
                  className: "cf-btn",
                  disabled: !listing.parent || busy === "browse",
                  title: t("上一层"),
                  onClick: () => listing.parent && browse(listing.parent)
                },
                "↑"
              ),
              h("span", { className: "cf-path", title: listing.path }, listing.path),
              h(
                "label",
                { className: "cf-check" },
                h("input", {
                  type: "checkbox",
                  checked: onlyExe,
                  onChange: (e) => {
                    const on = e.target.checked;
                    setOnlyExe(on);
                    const query = "?executables=" + (on ? "1" : "0") + "&path=" + encodeURIComponent(listing.path);
                    request(ROUTES.browse + query, null, 15000)
                      .then(readJson)
                      .then((d) => { if (d && d.ok) setListing(d); })
                      .catch(() => {});
                  }
                }),
                t("只看可执行文件")
              )
            ),
            listing.entries.length
              ? h(
                  "ul",
                  { className: "cf-list" },
                  ...listing.entries.map((entry) =>
                    h(
                      "li",
                      { key: entry.path },
                      h(
                        "button",
                        {
                          type: "button",
                          className: "cf-item",
                          title: entry.path,
                          onClick: () => {
                            if (entry.type === "dir") browse(entry.path);
                            else {
                              setChromePath(entry.path);
                              setListing(null);
                              setNote(t("已填入路径，点保存生效。"));
                            }
                          }
                        },
                        h("i", null, entry.type === "dir" ? "▸" : "•"),
                        h("span", null, entry.name),
                        entry.executable ? h("i", null, t("可执行")) : null
                      )
                    )
                  )
                )
              : h("div", { className: "cf-empty" }, t("这个目录里没有匹配的项。")),
            listing.truncated ? h("div", { className: "cf-empty" }, t("条目太多，只显示前一部分。")) : null
          );

      return h(
        "div",
        { className: "cf-root" },
        h(
          "div",
          null,
          h("div", { className: "cf-label" }, t("检测到的浏览器")),
          found.length
            ? h("div", { className: "cf-chips" }, ...found.slice(0, 8).map(chip))
            : h("div", { className: "cf-hint" }, t("还没找到。点「检测」重新扫一遍，或用下面的浏览器挑一个。"))
        ),
        h(
          "div",
          null,
          h("div", { className: "cf-label" }, t("Chrome 可执行文件")),
          h(
            "div",
            { className: "cf-row" },
            h("input", {
              className: "cf-input",
              value: chromePath,
              spellCheck: false,
              placeholder: t("留空 = 自动检测"),
              onChange: (e) => setChromePath(e.target.value)
            }),
            h(
              "button",
              { type: "button", className: "cf-btn", disabled: busy === "detect", onClick: detect },
              busy === "detect" ? t("检测中…") : t("检测")
            ),
            h(
              "button",
              { type: "button", className: "cf-btn", disabled: busy === "browse", onClick: () => browse(listing ? listing.path : "") },
              t("浏览…")
            )
          ),
          h("div", { className: "cf-hint" }, t("留空时按常见位置自动查找；桌面版里也可以指向 Edge / Brave / Chromium。"))
        ),
        explorer,
        h(
          "div",
          null,
          h("div", { className: "cf-label" }, t("CDP 端点（可选）")),
          h("input", {
            className: "cf-input",
            style: { width: "100%" },
            value: wsUrl,
            spellCheck: false,
            placeholder: "ws://127.0.0.1:9222/devtools/browser/…",
            onChange: (e) => setWsUrl(e.target.value)
          })
        ),
        h(
          "div",
          { className: "cf-row" },
          h(
            "label",
            { className: "cf-check" },
            h("input", { type: "checkbox", checked: autoLaunch, onChange: (e) => setAutoLaunch(e.target.checked) }),
            t("自动启动浏览器")
          ),
          h(
            "label",
            { className: "cf-check" },
            h("input", { type: "checkbox", checked: headless, onChange: (e) => setHeadless(e.target.checked) }),
            t("无头模式（不弹窗口）")
          ),
          h(
            "label",
            { className: "cf-check" },
            h("input", { type: "checkbox", checked: humanMode, onChange: (e) => setHumanMode(e.target.checked) }),
            t("人类模式（UA / 语言 / 时区一致）")
          )
        ),
        h(
          "div",
          { className: "cf-row" },
          h("input", {
            className: "cf-input",
            value: locale,
            spellCheck: false,
            placeholder: t("语言（如 ca-ES）"),
            onChange: (e) => setLocale(e.target.value)
          }),
          h("input", {
            className: "cf-input",
            value: ua,
            spellCheck: false,
            placeholder: t("自定义 UA（留空 = 跟随真实版本）"),
            onChange: (e) => setUa(e.target.value)
          }),
          h("input", {
            className: "cf-input",
            value: timezone,
            spellCheck: false,
            placeholder: t("时区（如 Europe/Madrid）"),
            onChange: (e) => setTimezone(e.target.value)
          })
        ),
        h(UaRejectedNotice, { uaRejected }),
        err ? h("div", { className: "cf-err" }, err) : null,
        note ? h("div", { className: "cf-ok" }, note) : null,
        h(
          "div",
          { className: "cf-acts" },
          h(
            "button",
            { type: "button", className: "cf-btn", disabled: !!busy, onClick: () => save(true) },
            t("恢复默认")
          ),
          h("span", { className: "cf-spacer" }),
          h(
            "button",
            { type: "button", className: "cf-btn cf-btn--primary", disabled: !!busy, onClick: () => save(false) },
            busy === "save" ? t("保存中…") : t("保存")
          )
        )
      );
    }

    function apply(ctx) {
      ctx.effect(() => ctx.locale.register("sidebarAnnotator", { en: UI_EN, es: UI_ES, ca: UI_CA }), "sidepanel-web:copy");
      const bound = ctx.locale.bind("sidebarAnnotator");
      t = (s) => bound(s) || UI_EN[s] || s;
      ensureStyle();

      ctx.slots.inject("conversation.input.dock", () =>
        ctx.slots.register(
          { name: "conversation.input.dock", id: "sidepanel-web-writer-v1", order: 90 },
          DraftWriter
        )
      );

      // 插件自带的配置页。`plugins.row.config` 在插件行上加一个配置入口，
      // `plugins.bundle.config` 在 bundle 页里原地渲染同一份表单；宿主没声明
      // 这些 slot（旧版本）时静默跳过，面板本体不受影响。
      for (const [slot, key] of [
        ["plugins.row.config", "dsh-sidepanel-web#dsh-sidepanel-web"],
        ["plugins.bundle.config", "dsh-sidepanel-web"]
      ]) {
        // `inject` may throw when the host does not declare the slot; keep that
        // inside the effect body so a failure costs the config page only.
        ctx.effect(() => {
          try {
            return ctx.slots.inject(slot, () => ctx.slots.register({ name: slot, key }, ConfigPage));
          } catch {
            return () => {};
          }
        }, "sidepanel-web:config-page:" + slot);
      }

      // 长文本胶囊：可选依赖，拿不到就退化为普通插入
      try {
        if (typeof ctx.inject === "function") {
          ctx.inject(["pasteChip"], (scoped) => {
            try {
              chipBridge.svc = scoped.pasteChip || (typeof scoped.get === "function" ? scoped.get("pasteChip") : null) || null;
              if (chipBridge.svc && typeof console !== "undefined" && console.info) {
                console.info(t("[sidepanel-web] 已接入长文本胶囊"), chipBridge.svc.version || "");
              }
            } catch {}
          });
        }
      } catch {}

      // Conversation/sessions services: only used to create image drafts for
      // annotation crops. Optional — without them annotations still insert as
      // text.
      try {
        if (typeof ctx.inject === "function") {
          ctx.inject(["conversation"], (scoped) => {
            try {
              conversationBridge.svc =
                scoped.conversation ||
                (typeof scoped.get === "function" ? scoped.get("conversation") : null) ||
                null;
            } catch {}
          });
          ctx.inject(["sessions"], (scoped) => {
            try {
              sessionsBridge.svc =
                scoped.sessions ||
                (typeof scoped.get === "function" ? scoped.get("sessions") : null) ||
                null;
            } catch {}
          });
        }
      } catch {}

      // Official tab-type registry (stage one). Register synchronously: the
      // keyed body below is dispatched by this type id, so the type must be
      // present before the slot registration runs.
      //
      // kind: "browser" is what makes chat links land here: the chat opens
      // `ctx.sidebarRight.openTab("browser", { params: { url } })` when a type
      // with that kind exists (otherwise it falls back to a new system tab).
      // priority "extension" lets us win over the built-in sidebar browser if
      // a profile ever enables it.
      //
      // multiple: false on purpose. The host drives ONE CDP page, so several
      // tab bodies would all show that same page and fight over it. Re-opening
      // a link reveals this tab and navigates it (revision bump) instead.
      ctx.effect(() => ctx.sidebarRightTabs.register({
        id: TAB_ID,
        kind: "browser",
        multiple: false,
        keepMounted: true,
        priority: "extension",
        title: () => t("Navegador"),
        guide: [
          {
            id: "open",
            order: 30,
            icon: BrowserGlyph,
            title: () => t("Navegador amb anotacions"),
            description: () => t("Navega i assenyala elements per parlar-ne"),
          },
        ],
      }), "sidepanel-web:type");

      // Body of the official right-Sidebar tab, keyed by the type id.
      ctx.slots.inject("sidebar.right.pane.tab", () =>
        ctx.slots.register(
          { name: "sidebar.right.pane.tab", key: TAB_ID },
          BrowserTab
        )
      );
    }

    
    /* ------------------------------------------------------------------ *
     * UI dictionaries (EN / ES / CA). Keys are the original source strings so the
     * one-off replacement stays mechanical; ctx.locale resolves the active
     * profile language and falls back to English.
     * ------------------------------------------------------------------ */
    const UI_EN = {
  "时区（如 Europe/Madrid）": "Time zone (e.g. Europe/Madrid)",
  "留空 = 跟随系统时区。": "Empty = follow the system time zone.",
  "打开可见窗口": "Open a visible window",
  "正在打开可见窗口…": "Opening a visible window…",
  "用同一个 profile 重启为可见窗口，用来过验证码 / 两步验证": "Restart as a visible window on the same profile, to solve a captcha or 2FA",
  "正在用同一个 profile 重启为可见窗口…": "Restarting as a visible window with the same profile…",
  "可见窗口已打开：在里面完成验证码 / 两步验证。": "Visible window ready: solve the captcha / 2FA there.",
  "已经有一个可见窗口：在那个窗口里完成验证码 / 两步验证。": "There is already a visible window: solve the captcha / 2FA there.",
  "打开可见窗口失败": "Could not open a visible window",
  "人类模式（UA / 语言 / 时区一致）": "Human mode (coherent UA / language / time zone)",
  "语言（如 ca-ES）": "Language (e.g. ca-ES)",
  "留空 = 跟随系统语言；Accept-Language 与 navigator.language 一起固定。": "Empty = follow the system language; Accept-Language and navigator.language are pinned together.",
  "自定义 UA（留空 = 跟随真实版本）": "Custom UA (empty = follow the real version)",
  "自定义 UA 不是 Chrome UA，已忽略：浏览器继续使用真实 Chrome 版本。": "The custom UA is not a Chrome UA, so it was ignored: the browser keeps the real Chrome version.",
  "已加载版本 ": "Loaded ",
  "，磁盘上是 ": " · disk ",
  "复制重启命令": "Copy restart command",
  "已复制": "Copied",
  "无法复制": "Could not copy",
  " 取消": " Cancel",
  " 插入 · ": " Insert · ",
  " 条": " items",
  " 条标注": " annotations",
  " 秒刷新一次。": " s refresh.",
  "[sidepanel-web] 已接入长文本胶囊": "[sidepanel-web] long-text chip connected",
  "· 元素：": "· Element: ",
  "没能把标注图片附到输入框": "Could not attach the annotated image to the composer",
  "· 详情 JSON：": "· Details JSON: ",
  "· 选择器：": "· Selector: ",
  "· 页面：": "· Page: ",
  "〔标注 ": "[Annotation ",
  "先打开一个页面": "Open a page first",
  "关闭提示": "Dismiss",
  "关闭标注（Esc）": "Exit annotate (Esc)",
  "关闭移动端模拟": "Disable mobile emulation",
  "刷新": "Reload",
  "前进": "Forward",
  "加入列表": "Add to list",
  "加入列表 ": "Add to list ",
  "取元素失败": "Element capture failed",
  "取消": "Cancel",
  "取消标注": "Cancel annotation",
  "取消（Esc）": "Cancel (Esc)",
  "后退": "Back",
  "启动": "Start",
  "启动中…": "Starting…",
  "启动失败": "Start failed",
  "启动失败（HTTP ": "Start failed (HTTP ",
  "在上方地址栏粘贴地址并回车，画面每 ": "Paste an address above and press Enter; the view refreshes every ",
  "网址无效，请输入 http(s) 地址": "Enter a valid http(s) address",
  "输入 example.com 也可以，会自动补 https://": "Type example.com — https:// is added automatically",
  "备注": "Note",
  "导航失败": "Navigation failed",
  "导航失败（HTTP ": "Navigation failed (HTTP ",
  "将插入": "Will insert",
  "已复制元素载荷": "Element payload copied",
  "已插入 ": "Inserted ",
  "已是最新一页": "Already on the newest page",
  "已是最早一页": "Already on the first page",
  "已连接 · 未打开页面": "Connected · no page open",
  "开启后可点选画面里的元素": "Turn on to pick elements in the view",
  "开启移动端模拟": "Enable mobile emulation",
  "打开地址": "Open address",
  "打开地址（Enter）": "Open address (Enter)",
  "打开失败": "Open failed",
  "打开失败（HTTP ": "Open failed (HTTP ",
  "把待插入列表里的标注一次性写入对话": "Insert the queued annotations into the chat at once",
  "插入 ": "Insert ",
  "插入对话": "Insert into chat",
  "撤销最后一条": "Undo the last one",
  "撤销页面上最后一个标注钉": "Remove the last annotation pin on the page",
  "收入待插入列表，继续选下一个": "Add to the queue and pick the next one",
  "新标签页": "New tab",
  "更多：设备 / 移动端 / 清标记": "More: device / mobile / clear marks",
  "未知错误": "Unknown error",
  "未连接": "Not connected",
  "本次已插入 ": "Inserted this time: ",
  "标注": "Annotate",
  "标注中": "Annotating",
  "标注备注": "Annotation note",
  "正在获取画面…": "Fetching the view…",
  "正在连接浏览器…": "Connecting to the browser…",
  "没有取到元素（点位可能落在空白处）": "No element captured (the point may be on empty space)",
  "浏览器没有连上": "The browser is not connected",
  "清空标注 ": "Clear annotations ",
  "清空页面上全部标注钉": "Clear every annotation pin on the page",
  "点画面选元素": "Click the view to pick an element",
  "状态查询失败": "Status check failed",
  "画面接口返回的不是图片": "The view endpoint did not return an image",
  "画面获取失败": "Failed to fetch the view",
  "画面获取失败（HTTP ": "Failed to fetch the view (HTTP ",
  "画面解码失败": "Failed to decode the view",
  "设备宽度": "Device width",
  "设置里可指定 wsUrl / chromePath，或关掉自动启动": "Set wsUrl / chromePath in settings, or disable auto-launch",
  "请求超时：后端没有响应": "Request timed out: the backend did not respond",
  "输入网址开始": "Enter a URL to start",
  "输入网址，回车打开": "Enter a URL and press Enter",
  "这个元素要改成什么？": "What should this element become?",
  "连不上 DSH 后端（服务是否在运行？）": "Cannot reach the DSH backend (is it running?)",
  "连接中…": "Connecting…",
  "连接失败": "Connection failed",
  "重试": "Retry",
  "页面地址": "Page address",
  "页面导航": "Page navigation",
  "页面已打开，等第一帧截图回来。": "The page is open; waiting for the first frame.",
  "页面截图": "Page screenshot",
  "页面自动跳回，回退没有产生变化": "The page redirected back; going back made no change",
  "首次连接会拉起一台无头 Chrome，不弹窗口，约需 2–5 秒。": "The first connection starts a headless Chrome (no window), about 2–5 s.",
  "（未填写）": "(not set)",
  "（点 × 剔除）": "(click × to remove)",
  "，视口 ": ", viewport ",
  "Navegador": "Browser",
  "Navegador amb anotacions": "Browser with annotations",
  "Navega i assenyala elements per parlar-ne": "Browse and point at elements to talk about them",
  "Device view": "Device view",
  "Adaptive (fits the panel)": "Adaptive (fits the panel)",
  "Desktop 1280×800": "Desktop 1280×800",
  "Laptop 1440×900": "Laptop 1440×900",
  "Tablet 768×1024 (iPad)": "Tablet 768×1024 (iPad)",
  "Phone 390×844 (iPhone)": "Phone 390×844 (iPhone)",
  "Phone 412×915 (Android)": "Phone 412×915 (Android)",
  "Native view (proxy)": "Native view (proxy)",
  "Render local pages natively through the same-origin proxy": "Render local pages natively through the same-origin proxy",
  "Force native view (unsafe)": "Force native view (unsafe)",
  "Force this page through the same-origin proxy (it will share DSH's origin)": "Force this page through the same-origin proxy (it will share DSH's origin)",
  "This page will share DSH's origin. Only force it for sites you trust.": "This page will share DSH's origin. Only force it for sites you trust.",
  "Forced native view: this page shares DSH's origin. Only use it with sites you trust.": "Forced native view: this page shares DSH's origin. Only use it with sites you trust.",
  "Device emulation is on — click to go back to adaptive": "Device emulation is on — click to go back to adaptive",
  "Vista remota": "Remote view",
  "Remote view (CDP): render this site in a real browser": "Remote view (CDP): render this site in a real browser",
  "Aquesta pàgina no es pot mostrar amb la vista nativa (el proxy no executa JavaScript).": "This page cannot be shown in native view (the proxy does not run JavaScript).",
  "Obrir en vista remota": "Open in remote view",
  "浏览器设置": "Browser settings",
  "Chrome 可执行文件": "Chrome executable",
  "留空 = 自动检测": "Empty = auto-detect",
  "留空则自动查找常见位置。桌面版里没装 Chrome 时，也可以填 Edge / Brave / Chromium 的路径。": "Empty = look in the usual places. If this machine has no Chrome, point at Edge, Brave or Chromium instead.",
  "这台机器上没找到浏览器，请在下面填完整路径。": "No browser found on this machine — type the full path below.",
  "CDP 端点（可选）": "CDP endpoint (optional)",
  "填了就接这台现成的浏览器，不再自己启动。": "Set it to drive a browser you already run; nothing gets launched.",
  "自动启动浏览器": "Launch a browser automatically",
  "无头模式（不弹窗口）": "Headless (no window)",
  "恢复默认": "Reset",
  "保存中…": "Saving…",
  "保存并重连": "Save & reconnect",
  "关闭": "Close",
  "设置文件：": "Settings file: ",
  "读取设置失败": "Could not read settings",
  "保存失败": "Save failed",
  "保存失败（HTTP ": "Save failed (HTTP ",
  "浏览器设置已保存，正在重连…": "Browser settings saved — reconnecting…",
  "自动探测本机的 Chrome；找不到就用文件浏览器挑一个。": "Detects the Chrome on this machine; if there is none, pick one in the file browser.",
  "检测到的浏览器": "Detected browsers",
  "还没找到。点「检测」重新扫一遍，或用下面的浏览器挑一个。": "Nothing yet. Hit Detect again, or pick one with the browser below.",
  "环境变量": "env var",
  "检测": "Detect",
  "检测中…": "Detecting…",
  "检测失败": "Detection failed",
  "浏览…": "Browse…",
  "上一层": "Up one level",
  "只看可执行文件": "Executables only",
  "可执行": "executable",
  "这个目录里没有匹配的项。": "Nothing matching in this directory.",
  "条目太多，只显示前一部分。": "Too many entries — only the first ones are shown.",
  "无法读取目录": "Could not read the directory",
  "留空时按常见位置自动查找；桌面版里也可以指向 Edge / Brave / Chromium。": "Empty = look in the usual places. In a packaged build you can also point at Edge, Brave or Chromium.",
  "找到了浏览器，选中后保存。": "Found a browser — select it, then save.",
  "这台机器上没找到浏览器，用下面的浏览器选一个。": "No browser found on this machine — pick one with the browser below.",
  "已填入路径，点保存生效。": "Path filled in; save to apply.",
  "已保存。侧栏面板下次连接时生效。": "Saved. The sidebar panel picks it up on its next connection.",
  "已恢复默认。": "Reset to defaults.",
  "保存": "Save",
  "插件文件已在磁盘上更新，重启 DSH 后生效": "The plugin files changed on disk — restart DSH to load them",
};
    const UI_ES = {
  "时区（如 Europe/Madrid）": "Zona horaria (p. ej. Europe/Madrid)",
  "留空 = 跟随系统时区。": "Vacío = sigue la zona horaria del sistema.",
  "打开可见窗口": "Abrir una ventana visible",
  "正在打开可见窗口…": "Abriendo una ventana visible…",
  "用同一个 profile 重启为可见窗口，用来过验证码 / 两步验证": "Reiniciar como ventana visible con el mismo perfil, para resolver un captcha o 2FA",
  "正在用同一个 profile 重启为可见窗口…": "Reiniciando como ventana visible con el mismo perfil…",
  "可见窗口已打开：在里面完成验证码 / 两步验证。": "Ventana visible lista: resuelve el captcha / 2FA ahí.",
  "已经有一个可见窗口：在那个窗口里完成验证码 / 两步验证。": "Ya hay una ventana visible: resuelve el captcha / 2FA ahí.",
  "打开可见窗口失败": "No se ha podido abrir una ventana visible",
  "人类模式（UA / 语言 / 时区一致）": "Modo humano (UA / idioma / zona horaria coherentes)",
  "语言（如 ca-ES）": "Idioma (p. ej. ca-ES)",
  "留空 = 跟随系统语言；Accept-Language 与 navigator.language 一起固定。": "Vacío = sigue el idioma del sistema; Accept-Language y navigator.language se fijan a la vez.",
  "自定义 UA（留空 = 跟随真实版本）": "UA personalizado (vacío = sigue la versión real)",
  "自定义 UA 不是 Chrome UA，已忽略：浏览器继续使用真实 Chrome 版本。": "El UA personalizado no es un UA de Chrome, así que se ignoró: el navegador mantiene la versión real de Chrome.",
  "已加载版本 ": "Cargada ",
  "，磁盘上是 ": " · en disco ",
  "复制重启命令": "Copiar la orden de reinicio",
  "已复制": "Copiado",
  "无法复制": "No se pudo copiar",
  " 取消": " Cancelar",
  " 插入 · ": " Insertar · ",
  " 条": " elementos",
  " 条标注": " anotaciones",
  " 秒刷新一次。": " s de refresco.",
  "[sidepanel-web] 已接入长文本胶囊": "[sidepanel-web] chip de texto largo conectado",
  "· 元素：": "· Elemento: ",
  "没能把标注图片附到输入框": "No se pudo adjuntar la imagen anotada al composer",
  "· 详情 JSON：": "· Detalles JSON: ",
  "· 选择器：": "· Selector: ",
  "· 页面：": "· Página: ",
  "〔标注 ": "[Anotación ",
  "先打开一个页面": "Abre una página primero",
  "关闭提示": "Cerrar aviso",
  "关闭标注（Esc）": "Salir de anotación (Esc)",
  "关闭移动端模拟": "Desactivar emulación móvil",
  "刷新": "Recargar",
  "前进": "Adelante",
  "加入列表": "Añadir a la lista",
  "加入列表 ": "Añadir a la lista ",
  "取元素失败": "Error al capturar el elemento",
  "取消": "Cancelar",
  "取消标注": "Cancelar anotación",
  "取消（Esc）": "Cancelar (Esc)",
  "后退": "Atrás",
  "启动": "Iniciar",
  "启动中…": "Iniciando…",
  "启动失败": "Error al iniciar",
  "启动失败（HTTP ": "Error al iniciar (HTTP ",
  "在上方地址栏粘贴地址并回车，画面每 ": "Pega una dirección arriba y pulsa Enter; la vista se actualiza cada ",
  "网址无效，请输入 http(s) 地址": "Introduce una dirección http(s) válida",
  "输入 example.com 也可以，会自动补 https://": "Escribe example.com: https:// se añade automáticamente",
  "备注": "Nota",
  "导航失败": "Error de navegación",
  "导航失败（HTTP ": "Error de navegación (HTTP ",
  "将插入": "Se insertará",
  "已复制元素载荷": "Payload del elemento copiado",
  "已插入 ": "Insertado ",
  "已是最新一页": "Ya estás en la página más reciente",
  "已是最早一页": "Ya estás en la primera página",
  "已连接 · 未打开页面": "Conectado · sin página abierta",
  "开启后可点选画面里的元素": "Actívalo para seleccionar elementos en la vista",
  "开启移动端模拟": "Activar emulación móvil",
  "打开地址": "Abrir dirección",
  "打开地址（Enter）": "Abrir dirección (Enter)",
  "打开失败": "Error al abrir",
  "打开失败（HTTP ": "Error al abrir (HTTP ",
  "把待插入列表里的标注一次性写入对话": "Insertar las anotaciones en cola en el chat de una vez",
  "插入 ": "Insertar ",
  "插入对话": "Insertar en el chat",
  "撤销最后一条": "Deshacer la última",
  "撤销页面上最后一个标注钉": "Quitar el último pin de anotación de la página",
  "收入待插入列表，继续选下一个": "Añadir a la cola y seleccionar el siguiente",
  "新标签页": "Nueva pestaña",
  "更多：设备 / 移动端 / 清标记": "Más: dispositivo / móvil / borrar marcas",
  "未知错误": "Error desconocido",
  "未连接": "Sin conexión",
  "本次已插入 ": "Insertado esta vez: ",
  "标注": "Anotar",
  "标注中": "Anotando",
  "标注备注": "Nota de anotación",
  "正在获取画面…": "Obteniendo la vista…",
  "正在连接浏览器…": "Conectando al navegador…",
  "没有取到元素（点位可能落在空白处）": "No se capturó ningún elemento (el punto puede estar en un espacio vacío)",
  "浏览器没有连上": "El navegador no está conectado",
  "清空标注 ": "Borrar anotaciones ",
  "清空页面上全部标注钉": "Borrar todos los pines de anotación de la página",
  "点画面选元素": "Haz clic en la vista para seleccionar un elemento",
  "状态查询失败": "Error al consultar el estado",
  "画面接口返回的不是图片": "El endpoint de vista no devolvió una imagen",
  "画面获取失败": "Error al obtener la vista",
  "画面获取失败（HTTP ": "Error al obtener la vista (HTTP ",
  "画面解码失败": "Error al decodificar la vista",
  "设备宽度": "Ancho del dispositivo",
  "设置里可指定 wsUrl / chromePath，或关掉自动启动": "Configura wsUrl / chromePath en ajustes o desactiva el inicio automático",
  "请求超时：后端没有响应": "Tiempo de espera agotado: el backend no respondió",
  "输入网址开始": "Introduce una URL para empezar",
  "输入网址，回车打开": "Introduce una URL y pulsa Enter",
  "这个元素要改成什么？": "¿Qué debería ser este elemento?",
  "连不上 DSH 后端（服务是否在运行？）": "No se puede conectar al backend de DSH (¿está en ejecución?)",
  "连接中…": "Conectando…",
  "连接失败": "Error de conexión",
  "重试": "Reintentar",
  "页面地址": "Dirección de la página",
  "页面导航": "Navegación de la página",
  "页面已打开，等第一帧截图回来。": "La página está abierta; esperando el primer fotograma.",
  "页面截图": "Captura de la página",
  "页面自动跳回，回退没有产生变化": "La página volvió atrás; retroceder no produjo cambios",
  "首次连接会拉起一台无头 Chrome，不弹窗口，约需 2–5 秒。": "La primera conexión inicia un Chrome headless (sin ventana), unos 2–5 s.",
  "（未填写）": "(sin rellenar)",
  "（点 × 剔除）": "(pulsa × para quitar)",
  "，视口 ": ", viewport ",
  "Navegador": "Navegador",
  "Navegador amb anotacions": "Navegador con anotaciones",
  "Navega i assenyala elements per parlar-ne": "Navega y señala elementos para hablar de ellos",
  "Device view": "Vista de dispositivo",
  "Adaptive (fits the panel)": "Adaptativo (se ajusta al panel)",
  "Desktop 1280×800": "Escritorio 1280×800",
  "Laptop 1440×900": "Portátil 1440×900",
  "Tablet 768×1024 (iPad)": "Tableta 768×1024 (iPad)",
  "Phone 390×844 (iPhone)": "Móvil 390×844 (iPhone)",
  "Phone 412×915 (Android)": "Móvil 412×915 (Android)",
  "Native view (proxy)": "Vista nativa (proxy)",
  "Render local pages natively through the same-origin proxy": "Renderiza páginas locales de forma nativa mediante el proxy del mismo origen",
  "Force native view (unsafe)": "Forzar vista nativa (inseguro)",
  "Force this page through the same-origin proxy (it will share DSH's origin)": "Forzar esta página mediante el proxy del mismo origen (compartirá el origen de DSH)",
  "This page will share DSH's origin. Only force it for sites you trust.": "Esta página compartirá el origen de DSH. Fuerza solo sitios en los que confíes.",
  "Forced native view: this page shares DSH's origin. Only use it with sites you trust.": "Vista nativa forzada: esta página comparte el origen de DSH. Úsala solo con sitios en los que confíes.",
  "Device emulation is on — click to go back to adaptive": "La emulación de dispositivo está activa: pulsa para volver a adaptativo",
  "Vista remota": "Vista remota",
  "Remote view (CDP): render this site in a real browser": "Vista remota (CDP): renderiza este sitio en un navegador real",
  "Aquesta pàgina no es pot mostrar amb la vista nativa (el proxy no executa JavaScript).": "Esta página no se puede mostrar en vista nativa (el proxy no ejecuta JavaScript).",
  "Obrir en vista remota": "Abrir en vista remota",
  "浏览器设置": "Ajustes del navegador",
  "Chrome 可执行文件": "Ejecutable de Chrome",
  "留空 = 自动检测": "Vacío = detección automática",
  "留空则自动查找常见位置。桌面版里没装 Chrome 时，也可以填 Edge / Brave / Chromium 的路径。": "Vacío = se busca en las ubicaciones habituales. Si esta máquina no tiene Chrome, indica la ruta de Edge, Brave o Chromium.",
  "这台机器上没找到浏览器，请在下面填完整路径。": "No se ha encontrado ningún navegador en esta máquina: escribe la ruta completa abajo.",
  "CDP 端点（可选）": "Endpoint CDP (opcional)",
  "填了就接这台现成的浏览器，不再自己启动。": "Si lo rellenas, usa un navegador que ya tengas abierto y no lanza ninguno.",
  "自动启动浏览器": "Lanzar un navegador automáticamente",
  "无头模式（不弹窗口）": "Sin interfaz (no abre ventana)",
  "恢复默认": "Restablecer",
  "保存中…": "Guardando…",
  "保存并重连": "Guardar y reconectar",
  "关闭": "Cerrar",
  "设置文件：": "Archivo de ajustes: ",
  "读取设置失败": "No se han podido leer los ajustes",
  "保存失败": "Error al guardar",
  "保存失败（HTTP ": "Error al guardar (HTTP ",
  "浏览器设置已保存，正在重连…": "Ajustes guardados: reconectando…",
  "自动探测本机的 Chrome；找不到就用文件浏览器挑一个。": "Detecta el Chrome de esta máquina; si no hay, elígelo en el explorador de archivos.",
  "检测到的浏览器": "Navegadores detectados",
  "还没找到。点「检测」重新扫一遍，或用下面的浏览器挑一个。": "Todavía nada. Pulsa Detectar otra vez o elige uno con el explorador de abajo.",
  "环境变量": "variable de entorno",
  "检测": "Detectar",
  "检测中…": "Detectando…",
  "检测失败": "Error al detectar",
  "浏览…": "Explorar…",
  "上一层": "Subir un nivel",
  "只看可执行文件": "Solo ejecutables",
  "可执行": "ejecutable",
  "这个目录里没有匹配的项。": "No hay nada que coincida en este directorio.",
  "条目太多，只显示前一部分。": "Demasiadas entradas: solo se muestran las primeras.",
  "无法读取目录": "No se ha podido leer el directorio",
  "留空时按常见位置自动查找；桌面版里也可以指向 Edge / Brave / Chromium。": "Vacío = busca en las ubicaciones habituales. En la versión de escritorio también puedes indicar Edge, Brave o Chromium.",
  "找到了浏览器，选中后保存。": "Navegador encontrado: selecciónalo y guarda.",
  "这台机器上没找到浏览器，用下面的浏览器选一个。": "No hay ningún navegador en esta máquina: elige uno con el explorador de abajo.",
  "已填入路径，点保存生效。": "Ruta rellenada; guarda para aplicarla.",
  "已保存。侧栏面板下次连接时生效。": "Guardado. El panel lateral lo usará en la próxima conexión.",
  "已恢复默认。": "Valores por defecto restaurados.",
  "保存": "Guardar",
  "插件文件已在磁盘上更新，重启 DSH 后生效": "Los archivos del plugin han cambiado en el disco: reinicia DSH para cargarlos",
};

    /* Catalan mirror of UI_EN. Keys are the same source strings, so a locale ca
     * user sees the whole panel in Catalan; ctx.locale still falls back to EN for
     * any string that is not in a dictionary. */
    const UI_CA = {
  "时区（如 Europe/Madrid）": "Zona horària (p. ex. Europe/Madrid)",
  "留空 = 跟随系统时区。": "Buit = segueix la zona horària del sistema.",
  "打开可见窗口": "Obre una finestra visible",
  "正在打开可见窗口…": "S'està obrint una finestra visible…",
  "用同一个 profile 重启为可见窗口，用来过验证码 / 两步验证": "Reinicia com a finestra visible amb el mateix perfil, per resoldre un captcha o 2FA",
  "正在用同一个 profile 重启为可见窗口…": "S'està reiniciant com a finestra visible amb el mateix perfil…",
  "可见窗口已打开：在里面完成验证码 / 两步验证。": "Finestra visible a punt: resol-hi el captcha o 2FA.",
  "已经有一个可见窗口：在那个窗口里完成验证码 / 两步验证。": "Ja hi ha una finestra visible: resol-hi el captcha o 2FA.",
  "打开可见窗口失败": "No s'ha pogut obrir una finestra visible",
  "人类模式（UA / 语言 / 时区一致）": "Mode humà (UA / idioma / zona horària coherents)",
  "语言（如 ca-ES）": "Idioma (p. ex. ca-ES)",
  "留空 = 跟随系统语言；Accept-Language 与 navigator.language 一起固定。": "Buit = segueix l'idioma del sistema; Accept-Language i navigator.language es fixen alhora.",
  "自定义 UA（留空 = 跟随真实版本）": "UA personalitzat (buit = segueix la versió real)",
  "自定义 UA 不是 Chrome UA，已忽略：浏览器继续使用真实 Chrome 版本。": "L'UA personalitzat no és un UA de Chrome, així que s'ha ignorat: el navegador manté la versió real de Chrome.",
  "已加载版本 ": "Carregada ",
  "，磁盘上是 ": " · al disc ",
  "复制重启命令": "Copia l'ordre de reinici",
  "已复制": "Copiat",
  "无法复制": "No s'ha pogut copiar",
  " 取消": " Cancel·la",
  " 插入 · ": " Insereix · ",
  " 条": " elements",
  " 条标注": " anotacions",
  " 秒刷新一次。": " s.",
  "[sidepanel-web] 已接入长文本胶囊": "[sidepanel-web] xip de text llarg connectat",
  "· 元素：": "· Element: ",
  "没能把标注图片附到输入框": "No s'ha pogut adjuntar la imatge anotada al quadre d'entrada",
  "· 详情 JSON：": "· Detalls JSON: ",
  "· 选择器：": "· Selector: ",
  "· 页面：": "· Pàgina: ",
  "〔标注 ": "[Anotació ",
  "先打开一个页面": "Obre una pàgina primer",
  "关闭提示": "Tanca l'avís",
  "关闭标注（Esc）": "Surt de l'anotació (Esc)",
  "关闭移动端模拟": "Desactiva la simulació de mòbil",
  "刷新": "Recarrega",
  "前进": "Endavant",
  "加入列表": "Afegeix a la llista",
  "加入列表 ": "Afegeix a la llista ",
  "取元素失败": "No s'ha pogut capturar l'element",
  "取消": "Cancel·la",
  "取消标注": "Cancel·la l'anotació",
  "取消（Esc）": "Cancel·la (Esc)",
  "后退": "Enrere",
  "启动": "Inicia",
  "启动中…": "S'està iniciant…",
  "启动失败": "No s'ha pogut iniciar",
  "启动失败（HTTP ": "No s'ha pogut iniciar (HTTP ",
  "在上方地址栏粘贴地址并回车，画面每 ": "Enganxa una adreça a dalt i prem Enter; la vista es refresca cada ",
  "网址无效，请输入 http(s) 地址": "Introdueix una adreça http(s) vàlida",
  "输入 example.com 也可以，会自动补 https://": "Escriu example.com — https:// s'afegeix automàticament",
  "备注": "Nota",
  "导航失败": "No s'ha pogut navegar",
  "导航失败（HTTP ": "No s'ha pogut navegar (HTTP ",
  "将插入": "S'inserirà",
  "已复制元素载荷": "Còpia feta de les dades de l'element",
  "已插入 ": "Inserits: ",
  "已是最新一页": "Ja ets a la pàgina més recent",
  "已是最早一页": "Ja ets a la primera pàgina",
  "已连接 · 未打开页面": "Connectat · cap pàgina oberta",
  "开启后可点选画面里的元素": "Activa-ho per triar elements de la vista",
  "开启移动端模拟": "Activa la simulació de mòbil",
  "打开地址": "Obre l'adreça",
  "打开地址（Enter）": "Obre l'adreça (Enter)",
  "打开失败": "No s'ha pogut obrir",
  "打开失败（HTTP ": "No s'ha pogut obrir (HTTP ",
  "把待插入列表里的标注一次性写入对话": "Insereix al xat totes les anotacions en cua alhora",
  "插入 ": "Insereix ",
  "插入对话": "Insereix al xat",
  "撤销最后一条": "Desfés l'última",
  "撤销页面上最后一个标注钉": "Treu l'últim marcador d'anotació de la pàgina",
  "收入待插入列表，继续选下一个": "Afegeix-ho a la cua i tria el següent",
  "新标签页": "Pestanya nova",
  "更多：设备 / 移动端 / 清标记": "Més: dispositiu / mòbil / neteja les marques",
  "未知错误": "Error desconegut",
  "未连接": "No connectat",
  "本次已插入 ": "Inserits aquesta vegada: ",
  "标注": "Anota",
  "标注中": "Anotant",
  "标注备注": "Nota de l'anotació",
  "正在获取画面…": "S'està obtenint la vista…",
  "正在连接浏览器…": "S'està connectant amb el navegador…",
  "没有取到元素（点位可能落在空白处）": "No s'ha capturat cap element (potser el punt cau en un espai buit)",
  "浏览器没有连上": "El navegador no està connectat",
  "清空标注 ": "Buida les anotacions ",
  "清空页面上全部标注钉": "Treu tots els marcadors d'anotació de la pàgina",
  "点画面选元素": "Fes clic a la vista per triar un element",
  "状态查询失败": "No s'ha pogut consultar l'estat",
  "画面接口返回的不是图片": "El punt final de la vista no ha retornat una imatge",
  "画面获取失败": "No s'ha pogut obtenir la vista",
  "画面获取失败（HTTP ": "No s'ha pogut obtenir la vista (HTTP ",
  "画面解码失败": "No s'ha pogut descodificar la vista",
  "设备宽度": "Amplada del dispositiu",
  "设置里可指定 wsUrl / chromePath，或关掉自动启动": "A la configuració pots indicar wsUrl / chromePath, o desactivar l'inici automàtic",
  "请求超时：后端没有响应": "Temps d'espera exhaurit: el backend no ha respost",
  "输入网址开始": "Introdueix una URL per començar",
  "输入网址，回车打开": "Introdueix una URL i prem Enter",
  "这个元素要改成什么？": "Què hauria de ser aquest element?",
  "连不上 DSH 后端（服务是否在运行？）": "No es pot connectar amb el backend del DSH (és en marxa?)",
  "连接中…": "S'està connectant…",
  "连接失败": "No s'ha pogut connectar",
  "重试": "Torna-ho a provar",
  "页面地址": "Adreça de la pàgina",
  "页面导航": "Navegació de la pàgina",
  "页面已打开，等第一帧截图回来。": "La pàgina ja és oberta; s'espera el primer fotograma.",
  "页面截图": "Captura de la pàgina",
  "页面自动跳回，回退没有产生变化": "La pàgina ha tornat enrere sola; retrocedir no ha canviat res",
  "首次连接会拉起一台无头 Chrome，不弹窗口，约需 2–5 秒。": "La primera connexió engega un Chrome sense interfície (sense finestra), uns 2–5 s.",
  "（未填写）": "(no definit)",
  "（点 × 剔除）": "(fes clic a × per treure'l)",
  "，视口 ": ", visor ",
  "Navegador": "Navegador",
  "Navegador amb anotacions": "Navegador amb anotacions",
  "Navega i assenyala elements per parlar-ne": "Navega i assenyala elements per parlar-ne",
  "Device view": "Vista de dispositiu",
  "Adaptive (fits the panel)": "Adaptativa (s'ajusta al panell)",
  "Desktop 1280×800": "Escriptori 1280×800",
  "Laptop 1440×900": "Portàtil 1440×900",
  "Tablet 768×1024 (iPad)": "Tauleta 768×1024 (iPad)",
  "Phone 390×844 (iPhone)": "Telèfon 390×844 (iPhone)",
  "Phone 412×915 (Android)": "Telèfon 412×915 (Android)",
  "Native view (proxy)": "Vista nativa (proxy)",
  "Render local pages natively through the same-origin proxy": "Renderitza pàgines locals de manera nativa amb el proxy del mateix origen",
  "Force native view (unsafe)": "Força la vista nativa (insegur)",
  "Force this page through the same-origin proxy (it will share DSH's origin)": "Força aquesta pàgina pel proxy del mateix origen (compartirà l'origen del DSH)",
  "This page will share DSH's origin. Only force it for sites you trust.": "Aquesta pàgina compartirà l'origen del DSH. Força-ho només en llocs de confiança.",
  "Forced native view: this page shares DSH's origin. Only use it with sites you trust.": "Vista nativa forçada: aquesta pàgina comparteix l'origen del DSH. Fes-la servir només en llocs de confiança.",
  "Device emulation is on — click to go back to adaptive": "La simulació de dispositiu està activa: fes clic per tornar a adaptativa",
  "Vista remota": "Vista remota",
  "Remote view (CDP): render this site in a real browser": "Vista remota (CDP): renderitza aquest lloc en un navegador real",
  "Aquesta pàgina no es pot mostrar amb la vista nativa (el proxy no executa JavaScript).": "Aquesta pàgina no es pot mostrar amb la vista nativa (el proxy no executa JavaScript).",
  "Obrir en vista remota": "Obrir en vista remota",
  "浏览器设置": "Configuració del navegador",
  "Chrome 可执行文件": "Executable del Chrome",
  "留空 = 自动检测": "Buit = detecció automàtica",
  "留空则自动查找常见位置。桌面版里没装 Chrome 时，也可以填 Edge / Brave / Chromium 的路径。": "Buit = es busca a les ubicacions habituals. Si aquesta màquina no té Chrome, indica la ruta d'Edge, Brave o Chromium.",
  "这台机器上没找到浏览器，请在下面填完整路径。": "No s'ha trobat cap navegador en aquesta màquina: escriu la ruta completa a sota.",
  "CDP 端点（可选）": "Punt final CDP (opcional)",
  "填了就接这台现成的浏览器，不再自己启动。": "Si l'omples, s'usa un navegador que ja tinguis obert i no se n'engega cap.",
  "自动启动浏览器": "Engega un navegador automàticament",
  "无头模式（不弹窗口）": "Sense interfície (no obre cap finestra)",
  "恢复默认": "Restaura els valors per defecte",
  "保存中…": "S'està desant…",
  "保存并重连": "Desa i reconnecta",
  "关闭": "Tanca",
  "设置文件：": "Fitxer de configuració: ",
  "读取设置失败": "No s'ha pogut llegir la configuració",
  "保存失败": "No s'ha pogut desar",
  "保存失败（HTTP ": "No s'ha pogut desar (HTTP ",
  "浏览器设置已保存，正在重连…": "Configuració del navegador desada: s'està reconnectant…",
  "自动探测本机的 Chrome；找不到就用文件浏览器挑一个。": "Detecta el Chrome d'aquesta màquina; si no n'hi ha, tria'n un amb l'explorador de fitxers.",
  "检测到的浏览器": "Navegadors detectats",
  "还没找到。点「检测」重新扫一遍，或用下面的浏览器挑一个。": "Encara res. Torna a prémer Detecta o tria'n un amb l'explorador de sota.",
  "环境变量": "variable d'entorn",
  "检测": "Detecta",
  "检测中…": "S'està detectant…",
  "检测失败": "No s'ha pogut detectar",
  "浏览…": "Explora…",
  "上一层": "Puja un nivell",
  "只看可执行文件": "Només executables",
  "可执行": "executable",
  "这个目录里没有匹配的项。": "No hi ha res que coincideixi en aquest directori.",
  "条目太多，只显示前一部分。": "Massa entrades: només es mostren les primeres.",
  "无法读取目录": "No s'ha pogut llegir el directori",
  "留空时按常见位置自动查找；桌面版里也可以指向 Edge / Brave / Chromium。": "Buit = es busca a les ubicacions habituals. A la versió d'escriptori també pots indicar Edge, Brave o Chromium.",
  "找到了浏览器，选中后保存。": "Navegador trobat: selecciona'l i desa.",
  "这台机器上没找到浏览器，用下面的浏览器选一个。": "No hi ha cap navegador en aquesta màquina: tria'n un amb l'explorador de sota.",
  "已填入路径，点保存生效。": "Ruta omplerta; desa per aplicar-la.",
  "已保存。侧栏面板下次连接时生效。": "Desat. El panell lateral ho aplicarà a la propera connexió.",
  "已恢复默认。": "Valors per defecte restaurats.",
  "保存": "Desa",
  "插件文件已在磁盘上更新，重启 DSH 后生效": "Els fitxers del plugin han canviat al disc: reinicia el DSH per carregar-los",
};

    // buildWarning/BuildBanner/ConfigPage are exposed for the browser-free smoke test.
    return { inject: ["slots", "locale", "sidebarRightTabs"], apply, buildWarning, BuildBanner, UaRejectedNotice, ConfigPage };
  }
});
