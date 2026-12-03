
/**
 * Stream lifecycle: a release or a tab switch that lands while Chrome is arming
 * the screencast must not leave it encoding frames, and stopStream() must stop
 * the session that is actually casting rather than whatever page is current.
 */
import assert from "node:assert/strict";
import { AnnotateBrowserService } from "../lib/service.js";

function make(send, page = { targetId: "T1", sessionId: "S1", url: "https://a.test/", title: "A" }) {
  const svc = new AnnotateBrowserService({ getConfig: () => ({ humanMode: false, device: "responsive" }) });
  svc.resolveEndpoint = async () => "ws://fake";
  svc.cdp = {
    ws: { readyState: 1 },
    wsUrl: "ws://fake",
    listPages: async () => [{ targetId: page.targetId, url: page.url, title: page.title }],
    send: async (method, params, sessionId) => {
      await send(method, sessionId);
      if (method === "Runtime.evaluate") {
        return { result: { value: JSON.stringify({ u: page.url, t: page.title, w: 900, h: 700, dpr: 1 }) } };
      }
      return {};
    },
    on: () => () => {},
    attachTarget: async (targetId) => ({ targetId, sessionId: "S-" + targetId })
  };
  svc.page = page;
  svc.launched = {};
  return svc;
}

const calls = [];
let releaseGate = null;
const svc = make(async (method) => {
  calls.push(method);
  if (method === "Page.startScreencast") {
    await new Promise((resolve) => { releaseGate = resolve; });
  }
});
const acquiring = svc.acquireStream({ fps: 10 });
while (!releaseGate) await new Promise((resolve) => setTimeout(resolve, 0));
const releasing = svc.releaseStream();
releaseGate();
await Promise.all([acquiring, releasing]);
assert.equal(svc._streaming, false, "a release during start must not leave the cast running");
assert.ok(calls.includes("Page.stopScreencast"), "the cancelled start must undo its own cast");

const sessions = [];
const second = make(async (method, sessionId) => { if (method === "Page.stopScreencast") sessions.push(sessionId); });
await second.acquireStream({ fps: 10 });
assert.equal(second._streamPageId, "T1");
second.page = { targetId: "T2", sessionId: "S2", url: "https://b.test/", title: "B" };
await second.stopStream();
assert.deepEqual(sessions, ["S1"], "stopStream must target the casting session, not the current page");
assert.equal(second._streamPageId, "", "a stopped stream must not report a stream target");

const idle = make(async () => {});
assert.deepEqual(await idle.startStream({ fps: 10 }), { ok: false, cancelled: true }, "no watchers, no cast");
console.log("stream-smoke: ok");
