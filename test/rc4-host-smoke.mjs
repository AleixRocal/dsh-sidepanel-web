/**
 * DSH 0.3.0-rc.4 host contract smoke test (no browser needed).
 *
 * rc.4 admits a request before the route handler runs: `auth` defaults to
 * 'required', and a route's auth may be a synchronous policy selector over the
 * request headers. The old `connection.requestRejection` hook no longer exists.
 *
 * This test mounts the real host half on a tiny HTTP server that reproduces
 * that order, and drives the real proxy upstream plus the composite route that
 * mints the per-process render cookie:
 *   - every ordinary route requires a live DSH session;
 *   - only the proxy prefix accepts the render cookie, and only while valid;
 *   - an unauthenticated proxy probe gets 401 instead of reaching the upstream;
 *   - older hosts that still expose requestRejection keep being enforced.
 */
import assert from "node:assert/strict";
import http from "node:http";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const stateDir = mkdtempSync(join(tmpdir(), "sidepanel-rc4-host-"));
process.env.DSH_SIDEPANEL_STATE_DIR = stateDir;
const { AnnotateBrowserService } = await import("../lib/service.js");
const { encodeOrigin, PROXY_PREFIX } = await import("../lib/proxy.js");
const plugin = await import("../lib/index.js");

const cleanups = [];
const listen = (server) =>
  new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve(server.address().port));
  });
const closeServer = (server) =>
  new Promise((resolve) => {
    try {
      server.closeAllConnections();
    } catch {}
    server.close(() => resolve());
  });
const withTimeout = (promise, ms, label) =>
  Promise.race([
    promise,
    new Promise((_, reject) => setTimeout(() => reject(new Error(`${label} timed out`)), ms)),
  ]);

const originalComposite = AnnotateBrowserService.prototype.compositeShot;
let minted = null;
AnnotateBrowserService.prototype.compositeShot = async function (options) {
  minted = options && options.renderCookie;
  return { ok: true, data: "iVBORw0KGgo=", size: { w: 1, h: 1 } };
};

const liveSession = (req) => /(?:^|;\s*)dsh_session=live(?:;|$)/.test(String(req.headers.cookie || ""));

/** The rc.4 WebServer admission order, reduced to what the plugin depends on. */
function createRc4Host() {
  const routes = [];
  const disposers = [];
  let base = "";
  const ctx = {
    logger: null,
    effect(fn) {
      try {
        const off = fn();
        if (typeof off === "function") disposers.push(off);
        return typeof off === "function" ? off : () => {};
      } catch {
        return () => {};
      }
    },
    get() {
      return null;
    },
    webServer: {
      register(spec) {
        routes.push(spec);
        return () => {
          const at = routes.indexOf(spec);
          if (at >= 0) routes.splice(at, 1);
        };
      },
      getOrigin() {
        return base;
      },
    },
  };
  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url || "/", "http://x");
      const exact = routes.find((route) => route.kind === "exact" && route.path === url.pathname);
      const prefix = routes
        .filter((route) => route.kind === "prefix" && (url.pathname === route.path || url.pathname.startsWith(`${route.path}/`)))
        .sort((a, b) => b.path.length - a.path.length)[0];
      const route = exact || prefix;
      if (!route) {
        res.writeHead(404);
        res.end("not found");
        return;
      }
      // rc.4: auth is a fixed policy, a selector, or omitted ('required'). The
      // handler runs only after the policy admitted the request.
      const policy =
        typeof route.auth === "function"
          ? route.auth({ headers: req.headers, method: req.method, url, transport: "http", signal: undefined, socket: req.socket })
          : route.auth ?? "required";
      if (policy !== "anonymous" && policy !== "required" && policy !== "deny") {
        res.writeHead(500);
        res.end("invalid-policy");
        return;
      }
      if (policy === "deny" || (policy === "required" && !liveSession(req))) {
        res.writeHead(policy === "deny" ? 403 : 401, { "cache-control": "no-store" });
        res.end(policy === "deny" ? "forbidden" : "unauthorized");
        return;
      }
      await route.handler(req, res);
    } catch (error) {
      if (!res.headersSent) res.writeHead(500);
      res.end(String((error && error.message) || error));
    }
  });
  return {
    ctx,
    server,
    routes,
    setBase(value) {
      base = value;
    },
    async dispose() {
      for (const off of disposers.splice(0).reverse()) {
        try {
          off();
        } catch {}
      }
      await closeServer(server);
    },
  };
}

const mockResponse = () => {
  const reply = { code: 0, statusCode: 0, headers: {}, body: "" };
  let settle;
  reply.done = new Promise((resolve) => {
    settle = resolve;
  });
  reply.writeHead = (code, headers) => {
    reply.code = code;
    Object.assign(reply.headers, headers || {});
  };
  reply.setHeader = (name, value) => {
    reply.headers[String(name).toLowerCase()] = value;
  };
  reply.end = (body) => {
    if (body !== undefined) reply.body += String(body);
    settle(reply);
  };
  return reply;
};

let host = null;
let upstream = null;
try {
  /* ------------------------------------------------- rc.4 route admission */
  host = createRc4Host();
  const port = await listen(host.server);
  host.setBase(`http://127.0.0.1:${port}`);
  const base = `http://127.0.0.1:${port}`;
  plugin.apply(host.ctx, {
    autoLaunch: false,
    headless: true,
    persistentCookies: false,
    cookieStore: join(stateDir, "cookies.json"),
  });

  const exactCount = Object.values(plugin.ROUTES).length;
  assert.equal(host.routes.filter((route) => route.kind === "exact").length, exactCount, "every named route must be registered");
  for (const path of Object.values(plugin.ROUTES)) {
    const route = host.routes.find((candidate) => candidate.kind === "exact" && candidate.path === path);
    assert.ok(route, `${path} was not registered`);
    assert.equal(route.auth, "required", `${path} must stay 'required' under rc.4`);
  }
  const proxy = host.routes.find((route) => route.kind === "prefix");
  assert.ok(proxy, "the proxy prefix was not registered");
  assert.equal(typeof proxy.auth, "function", "the proxy prefix needs an auth selector, never an unconditional anonymous rule");

  let upstreamHits = 0;
  upstream = http.createServer((req, res) => {
    upstreamHits += 1;
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end("<!doctype html><html><body><h1>rc4 upstream says hello</h1></body></html>");
  });
  const upstreamPort = await listen(upstream);
  const proxyPath = `${PROXY_PREFIX}/${encodeOrigin(`http://127.0.0.1:${upstreamPort}`)}/index.html`;

  const statusNoPeer = await fetch(`${base}${plugin.ROUTES.status}`);
  assert.equal(statusNoPeer.status, 401, "an ordinary route without a DSH session must be rejected before the handler");

  const statusWithPeer = await fetch(`${base}${plugin.ROUTES.status}`, { headers: { cookie: "dsh_session=live" } });
  assert.equal(statusWithPeer.status, 200, "an authenticated DSH request must still reach ordinary routes");
  const statusBody = await statusWithPeer.json();
  assert.equal(typeof statusBody.build, "object", "the authenticated status route returned its payload");

  // The composite route mints the renderer credential (captured from the real
  // handler wiring above; the screenshot itself is stubbed).
  const composite = await fetch(`${base}${plugin.ROUTES.composite}`, {
    method: "POST",
    headers: { "content-type": "application/json", cookie: "dsh_session=live" },
    body: JSON.stringify({ url: "https://example.test/", marks: [{ selector: "#cta", n: 1 }] }),
  });
  assert.equal(composite.status, 200, "the composite route must admit an authenticated UI request");
  const compositeBody = await composite.json();
  assert.equal(compositeBody.ok, true, "the stubbed composite answered");
  assert.ok(minted && minted.name === "sidepanel_render", "compositeShot did not receive the render cookie");
  assert.equal(minted.path, "/api/sidepanel-web/p/", "the render cookie must stay scoped to the proxy prefix");
  assert.ok(typeof minted.value === "string" && minted.value.length >= 32, "the render secret must be a per-process random value");
  const renderCookie = `${minted.name}=${minted.value}`;

  const cookieRequest = (cookie, path = proxyPath) => ({ headers: { cookie }, method: "GET", url: new URL(path, "http://x") });
  assert.equal(proxy.auth(cookieRequest(renderCookie)), "anonymous", "a valid render cookie unlocks the proxy prefix");
  assert.equal(proxy.auth(cookieRequest("")), "required", "a missing render cookie stays required");
  assert.equal(proxy.auth(cookieRequest("sidepanel_render=wrong")), "required", "a wrong render cookie stays required");
  assert.equal(proxy.auth(cookieRequest("sidepanel_render=")), "required", "an empty render cookie stays required");

  const probeHeaders = { cookie: renderCookie };
  const probeNoCookie = await fetch(`${base}${proxyPath}`);
  assert.equal(probeNoCookie.status, 401, "an anonymous proxy probe without the cookie must stay 401");
  const probeWrong = await fetch(`${base}${proxyPath}`, { headers: { cookie: "sidepanel_render=wrong" } });
  assert.equal(probeWrong.status, 401, "a forged render cookie must stay 401");
  assert.equal(upstreamHits, 0, "rejected proxy probes must never reach the upstream target");

  // The renderer has no DSH session: the render cookie alone must admit the
  // prefix and let the real proxy handler answer (this is the rc.4 regression).
  const probeValid = await fetch(`${base}${proxyPath}`, { headers: probeHeaders });
  assert.equal(probeValid.status, 200, "the render cookie must admit the proxy prefix under rc.4");
  const proxiedBody = await probeValid.text();
  assert.match(proxiedBody, /rc4 upstream says hello/, "the proxied upstream body must come back through the handler");
  const hitsAfterValidProbe = upstreamHits;
  assert.ok(hitsAfterValidProbe >= 1, "the admitted probe must have reached the upstream target");

  const renderOnStatus = await fetch(`${base}${plugin.ROUTES.status}`, { headers: { cookie: renderCookie } });
  assert.equal(renderOnStatus.status, 401, "the render cookie must not unlock any ordinary route");

  const peerOnProxy = await fetch(`${base}${proxyPath}`, { headers: { cookie: `dsh_session=live; ${renderCookie}` } });
  assert.equal(peerOnProxy.status, 200, "an authenticated DSH request must keep working on the proxy too");
  const hitsBeforeLegacy = upstreamHits;

  console.log("rc4-host-smoke: rc.4 admission ok");
  console.log(`  ${exactCount} named routes required; proxy prefix: render cookie only`);

  /* ------------------------------------- legacy host requestRejection path */
  const legacyRoutes = new Map();
  const legacy = { requestRejection: (req) => (req.headers["x-legacy-session"] === "live" ? 0 : 401) };
  plugin.apply(
    {
      logger: null,
      effect(fn) {
        try {
          const off = fn();
          return typeof off === "function" ? off : () => {};
        } catch {
          return () => {};
        }
      },
      get(name) {
        return name === "connection" ? legacy : null;
      },
      webServer: {
        register(spec) {
          if (spec && spec.path) legacyRoutes.set(spec.path, spec);
          return () => {};
        },
        getOrigin() {
          return "http://127.0.0.1:1";
        },
      },
    },
    {
      autoLaunch: false,
      headless: true,
      persistentCookies: false,
      cookieStore: join(stateDir, "legacy-cookies.json"),
    }
  );
  const legacyStatus = legacyRoutes.get(plugin.ROUTES.status);
  assert.ok(legacyStatus && typeof legacyStatus.handler === "function", "legacy mount did not register status");

  const denied = mockResponse();
  await legacyStatus.handler({ url: plugin.ROUTES.status, method: "GET", headers: {} }, denied);
  assert.equal(denied.statusCode || denied.code, 401, "legacy hosts must still deny unauthenticated routes through requestRejection");
  assert.deepEqual(JSON.parse(denied.body), { ok: false, error: "unauthorized" });

  const allowed = mockResponse();
  await withTimeout(
    Promise.resolve(legacyStatus.handler({ url: plugin.ROUTES.status, method: "GET", headers: { "x-legacy-session": "live" } }, allowed)).then(() => allowed.done),
    5000,
    "legacy status"
  );
  assert.equal(allowed.code, 200, "legacy hosts must keep admitting an authenticated request");

  const legacyProxy = legacyRoutes.get(PROXY_PREFIX);
  assert.ok(legacyProxy && typeof legacyProxy.handler === "function", "legacy mount did not register the proxy prefix");
  const legacyDeniedProxy = mockResponse();
  await legacyProxy.handler({ url: `${proxyPath}`, method: "GET", headers: {} }, legacyDeniedProxy);
  assert.equal(legacyDeniedProxy.statusCode || legacyDeniedProxy.code, 401, "legacy proxy requests without a cookie or session must stay denied");
  assert.equal(upstreamHits, hitsBeforeLegacy, "the legacy-denied proxy request must not reach the upstream target");

  console.log("rc4-host-smoke: legacy requestRejection fallback ok");
  console.log("rc4-host-smoke ok");
} finally {
  AnnotateBrowserService.prototype.compositeShot = originalComposite;
  if (host) await host.dispose().catch(() => {});
  if (upstream) await closeServer(upstream).catch(() => {});
  rmSync(stateDir, { recursive: true, force: true });
}
