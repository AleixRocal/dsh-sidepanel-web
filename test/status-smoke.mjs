/**
 * Status poll cost: one CDP round trip per poll, and profile application is
 * idempotent per session. Both were regressions the benchmark harness caught:
 * /status paid a Target.getTargets, a viewport evaluation and two full UA-clears
 * every 1.2 s even when nothing had changed.
 */
import assert from "node:assert/strict";
import { AnnotateBrowserService } from "../lib/service.js";

function service(config) {
  const svc = new AnnotateBrowserService({ getConfig: () => config });
  const sends = [];
  svc.resolveEndpoint = async () => "ws://fake";
  svc.cdp = {
    ws: { readyState: 1 },
    wsUrl: "ws://fake",
    listPages: async () => [{ targetId: "T", url: "https://example.test/", title: "T" }],
    send: async (method) => {
      sends.push(method);
      if (method === "Runtime.evaluate") {
        return { result: { value: JSON.stringify({ u: "https://example.test/", t: "T", w: 900, h: 700, dpr: 1 }) } };
      }
      return {};
    },
    on: () => () => {},
    attachTarget: async () => ({ targetId: "T", sessionId: "S" })
  };
  svc.page = { targetId: "T", sessionId: "S", url: "https://example.test/", title: "T" };
  svc.launched = {};
  return { svc, sends };
}

const off = service({ humanMode: false, device: "responsive" });
await off.svc.applyProfiles("S");
let before = off.sends.length;
await off.svc.applyProfiles("S");
assert.equal(off.sends.length - before, 0, "a second apply with nothing installed must not send");

await off.svc.status();
before = off.sends.length;
await off.svc.status();
assert.equal(off.sends.length - before, 1, "a warm status poll must be one CDP round trip");
assert.deepEqual(off.svc.status && (await off.svc.status()).viewport, { w: 900, h: 700, dpr: 1 });

const on = service({ humanMode: true, device: "responsive" });
await on.svc.applyProfiles("S");
before = on.sends.length;
await on.svc.applyProfiles("S");
assert.equal(on.sends.length - before, 0, "the human profile must not reinstall on every poll");
console.log("status-smoke: ok");