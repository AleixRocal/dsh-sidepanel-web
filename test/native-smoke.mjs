/**
 * Smoke test for the native carrier (lib/native.js): the whole handshake with a
 * fake bridge, a fake container and a fake `document`, plus the contract the
 * client half relies on (carrier choice, partition passthrough, lease release).
 *
 * Run with: node test/native-smoke.mjs
 */
import assert from "node:assert/strict";
import { createNativeCarrier, nativeBridge, workspaceKeyFor } from "../lib/native.js";

const checks = [];
function check(name, fn) {
  fn();
  checks.push(name);
}
async function checkAsync(name, fn) {
  await fn();
  checks.push(name);
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

/** Stand-in for the host's <webview>: attributes, listeners and loadURL. */
class FakeWebview {
  constructor(tag) {
    this.tag = tag;
    this.attributes = {};
    this.listeners = new Map();
    this.loaded = [];
  }
  setAttribute(name, value) {
    this.attributes[name] = String(value);
  }
  getAttribute(name) {
    return this.attributes[name];
  }
  addEventListener(type, handler) {
    const set = this.listeners.get(type) || new Set();
    set.add(handler);
    this.listeners.set(type, set);
  }
  removeEventListener(type, handler) {
    const set = this.listeners.get(type);
    if (set) set.delete(handler);
  }
  emit(type, detail) {
    for (const handler of [...(this.listeners.get(type) || [])]) handler({ type, detail });
  }
  listenerCount() {
    let total = 0;
    for (const set of this.listeners.values()) total += set.size;
    return total;
  }
  loadURL(url) {
    this.loaded.push(url);
  }
  getURL() {
    return this.loaded.length ? this.loaded[this.loaded.length - 1] : "";
  }
  getTitle() {
    return "Example";
  }
  goBack() {}
  goForward() {}
  reload() {}
  remove() {}
}

function fakeContainer() {
  const children = [];
  return {
    children,
    append(node) {
      children.push(node);
    },
    appendChild(node) {
      children.push(node);
    },
    removeChild(node) {
      const index = children.indexOf(node);
      if (index >= 0) children.splice(index, 1);
    },
    contains(node) {
      return children.includes(node);
    }
  };
}

function installGlobals({ bridge } = {}) {
  const created = [];
  globalThis.dshDesktop = bridge === undefined
    ? { protocolVersion: 1, browser: { acquire: async () => ({ lease: "lease-1", partition: "persist:sp-test" }), release: async () => {} } }
    : bridge;
  globalThis.document = {
    createElement(tag) {
      const element = new FakeWebview(tag);
      created.push(element);
      return element;
    }
  };
  return created;
}

function resetGlobals() {
  delete globalThis.dshDesktop;
  delete globalThis.document;
}

/* ------------------------------------------------------------------------- *
 * 1. Bridge discovery
 * ------------------------------------------------------------------------- */
check("nativeBridge() is null outside DSH Desktop and non-null with the bridge", () => {
  resetGlobals();
  assert.equal(nativeBridge(), null);
  installGlobals();
  assert.equal(nativeBridge(), globalThis.dshDesktop);
  // A bridge that does not expose acquire/release is not usable.
  installGlobals({ bridge: { protocolVersion: 1, browser: { release: async () => {} } } });
  assert.equal(nativeBridge(), null);
  resetGlobals();
});

check("workspaceKeyFor prefers the cwd, then the session, then a shared default", () => {
  assert.equal(workspaceKeyFor({ workspacePath: "/w", sessionId: "s1" }), "cwd:/w");
  assert.equal(workspaceKeyFor({ sessionId: "s1" }), "session:s1");
  assert.equal(workspaceKeyFor({}), "native:default");
  assert.equal(workspaceKeyFor(null), "native:default");
});

/* ------------------------------------------------------------------------- *
 * 2. The handshake: acquire -> append -> dom-ready -> loadURL
 * ------------------------------------------------------------------------- */
await checkAsync("acquire -> append -> dom-ready -> loadURL, then dispose releases the lease once", async () => {
  const acquired = [];
  const released = [];
  const openedRequests = [];
  const events = [];
  const container = fakeContainer();
  installGlobals({
    bridge: {
      protocolVersion: 1,
      browser: {
        acquire: async (key) => {
          acquired.push(key);
          return { lease: "lease-42", partition: "persist:sidepanel-7" };
        },
        release: async (lease) => {
          released.push(lease);
        },
        onOpenRequested: (lease, listener) => {
          openedRequests.push({ lease, listener });
          return () => {
            openedRequests.push({ lease, unsubscribe: true });
          };
        }
      }
    }
  });
  const created = globalThis.document.createElement ? [] : [];

  const carrier = createNativeCarrier({
    container,
    url: "https://example.com/start",
    workspaceKey: "cwd:/tmp/workspace",
    onEvent: (event) => events.push(event)
  });
  assert.equal(carrier.element, null, "the webview only exists once acquire resolves");

  await tick();
  const element = carrier.element;
  assert.ok(element, "the webview is attached after acquire resolves");
  assert.deepEqual(acquired, ["cwd:/tmp/workspace"]);
  assert.equal(container.children.length, 1, "the webview is appended to the container");
  assert.equal(element.attributes.name, "lease-42");
  assert.equal(element.attributes.partition, "persist:sidepanel-7", "the host partition is passed through verbatim");
  assert.equal(element.attributes.allowpopups, "");
  assert.match(element.attributes.src, /^about:blank#lease-42$/);
  assert.deepEqual(element.loaded, [], "loadURL is not legal before dom-ready");
  assert.deepEqual(openedRequests.map((entry) => entry.lease), ["lease-42"]);

  // A loadUrl() issued before dom-ready is queued, not dropped.
  carrier.loadUrl("https://example.org/later");
  assert.deepEqual(element.loaded, []);

  element.emit("dom-ready");
  assert.deepEqual(element.loaded, ["https://example.org/later"], "the queued URL is loaded on dom-ready");
  assert.equal(await carrier.ready(), element);
  assert.equal(carrier.element, element);
  assert.equal(carrier.url(), "https://example.org/later");
  assert.equal(carrier.title(), "Example");

  // Every event the client half branches on reaches onEvent.
  element.emit("did-start-loading");
  element.emit("page-title-updated", { title: "Later" });
  element.emit("did-navigate", { url: "https://example.org/later?x=1" });
  element.emit("did-stop-loading");
  element.emit("did-fail-load", { errorDescription: "ERR_BLOCKED", validatedURL: "https://example.org/later?x=2" });
  const opened = openedRequests.find((entry) => typeof entry.listener === "function");
  opened.listener("https://example.net/from-app");
  assert.deepEqual(events.map((event) => event.type), [
    "ready",
    "loading",
    "title",
    "navigated",
    "loading",
    "failed",
    "open-requested"
  ]);
  assert.equal(events[2].title, "Later");
  assert.equal(events[3].url, "https://example.org/later?x=1");
  assert.equal(events[5].error.code, "NATIVE_LOAD_FAILED");
  assert.equal(events[6].url, "https://example.net/from-app");

  const disposePromise = carrier.dispose();
  assert.equal(carrier.dispose(), disposePromise, "dispose() is idempotent");
  await disposePromise;
  assert.deepEqual(released, ["lease-42"], "the lease is released exactly once");
  assert.equal(carrier.element, null);
  assert.ok(!container.contains(element), "the webview leaves the container");
  assert.equal(element.listenerCount(), 0, "no CDP-style listener is left behind");
  assert.ok(openedRequests.some((entry) => entry.unsubscribe), "the open-requested subscription is dropped");
  await carrier.dispose();
  assert.deepEqual(released, ["lease-42"]);
  resetGlobals();
  return created;
});

await checkAsync("dispose() while acquire is still in flight releases the lease anyway", async () => {
  const released = [];
  const container = fakeContainer();
  installGlobals({
    bridge: {
      protocolVersion: 1,
      browser: {
        acquire: async () => {
          await tick();
          return { lease: "lease-late", partition: "" };
        },
        release: async (lease) => released.push(lease)
      }
    }
  });
  const carrier = createNativeCarrier({ container, url: "https://example.com/" });
  const disposed = carrier.dispose();
  await disposed;
  await tick();
  assert.deepEqual(released, ["lease-late"], "the late lease is not stranded");
  assert.equal(container.children.length, 0);
  resetGlobals();
});

await checkAsync("an empty partition is not invented: no partition attribute", async () => {
  const container = fakeContainer();
  installGlobals({
    bridge: {
      protocolVersion: 1,
      browser: {
        acquire: async () => ({ lease: "lease-3", partition: "" }),
        release: async () => {}
      }
    }
  });
  const carrier = createNativeCarrier({ container, url: "https://example.com/" });
  await tick();
  const element = carrier.element;
  assert.equal(element.getAttribute("partition"), undefined, "the carrier never fabricates a persisted partition");
  await carrier.dispose();
  resetGlobals();
});

await checkAsync("a failed acquire rejects ready() with NATIVE_ACQUIRE_FAILED", async () => {
  const container = fakeContainer();
  installGlobals({
    bridge: {
      protocolVersion: 1,
      browser: {
        acquire: async () => {
          throw new Error("no lease for you");
        },
        release: async () => {}
      }
    }
  });
  const events = [];
  const carrier = createNativeCarrier({ container, url: "https://example.com/", onEvent: (event) => events.push(event) });
  await assert.rejects(carrier.ready(), (error) => error && error.code === "NATIVE_ACQUIRE_FAILED");
  assert.equal(carrier.element, null);
  await carrier.dispose();
  resetGlobals();
});

/* ------------------------------------------------------------------------- *
 * 3. No bridge: a harmless carrier, never a throw
 * ------------------------------------------------------------------------- */
await checkAsync("without the bridge the carrier is a no-op and ready() rejects with NATIVE_UNAVAILABLE", async () => {
  resetGlobals();
  const container = fakeContainer();
  const carrier = createNativeCarrier({ container, url: "https://example.com/" });
  assert.equal(carrier.element, null);
  carrier.loadUrl("https://example.com/");
  carrier.goBack();
  carrier.reload();
  assert.equal(await carrier.executeJavaScript("1"), null);
  assert.equal(await carrier.capturePage(), null);
  await assert.rejects(carrier.ready(), (error) => error && error.code === "NATIVE_UNAVAILABLE");
  await carrier.dispose();
  assert.equal(container.children.length, 0);
});

await checkAsync("a container that is not a DOM node is refused instead of throwing", async () => {
  installGlobals();
  const carrier = createNativeCarrier({ container: null, url: "https://example.com/" });
  await assert.rejects(carrier.ready(), (error) => error && error.code === "NATIVE_UNAVAILABLE");
  await carrier.dispose();
  resetGlobals();
});

console.log(JSON.stringify({ ok: true, checks: checks.length, names: checks }, null, 1));
