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
export function nativeBridge() {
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
export function workspaceKeyFor(input) {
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
export function createNativeCarrier(options = {}) {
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
