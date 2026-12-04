/**
 * The restart warning, from the real client module and without a browser.
 *
 * lib/client.js is loaded the way the host does (window.__ModuleLoader__) and
 * applied to a stub host, so the dictionaries, the sentences and the polling
 * schedule all come from the shipped module. The React stub runs hooks for real
 * (state updates, dependencies, cleanup) and the timers are fake, so the
 * schedule can be observed instead of asserted from source text.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const source = readFileSync(new URL("../lib/client.js", import.meta.url), "utf8");
const STALE_KEY = "插件文件已在磁盘上更新，重启 DSH 后生效";
const INSERTED = { "已插入 ": "Inserits: ", "本次已插入 ": "Inserits aquesta vegada: " };
const DEAD_KEYS = [
  "· 上下文：",
  "· 位置：",
  "· 备注：",
  "· 文本：",
  "· 样式：display=",
  "· 源码：",
  "· 父级：",
  "· 组件：",
  "· 截图：",
  "· 页面截图："
];

const stale = {
  stale: true,
  version: "0.5.2",
  loadedAt: "2026-12-04T07:00:00.000Z",
  changes: [
    { path: "lib/client.js", kind: "modified" },
    { path: "lib/build.js", kind: "added" }
  ]
};
const staleDetail = "lib/client.js (modified)\nlib/build.js (added)";

const SENTENCE = {
  en: "The plugin files changed on disk — restart DSH to load them",
  es: "Los archivos del plugin han cambiado en el disco: reinicia DSH para cargarlos",
  ca: "Els fitxers del plugin han canviat al disc: reinicia el DSH per carregar-los"
};

const flush = async () => {
  for (let i = 0; i < 25; i += 1) await Promise.resolve();
};

const sameDeps = (a, b) => {
  if (!a || !b) return false;
  return a.length === b.length && a.every((value, i) => value === b[i]);
};

function load(lang, options = {}) {
  const hooks = [];
  let cursor = 0;
  let queued = [];
  let mod = null;
  let dict = null;

  const React = {
    createElement: (type, props, ...children) => ({ type, props: props || {}, children }),
    Fragment: "Fragment",
    useState(initial) {
      const i = cursor++;
      if (!(i in hooks)) hooks[i] = { value: typeof initial === "function" ? initial() : initial };
      return [
        hooks[i].value,
        (next) => {
          hooks[i].value = typeof next === "function" ? next(hooks[i].value) : next;
        }
      ];
    },
    useEffect(fn, deps) {
      const i = cursor++;
      const prev = hooks[i];
      if (prev && sameDeps(prev.deps, deps)) return;
      hooks[i] = { deps };
      queued.push(() => {
        if (prev && typeof prev.cleanup === "function") prev.cleanup();
        const cleanup = fn();
        hooks[i].cleanup = typeof cleanup === "function" ? cleanup : null;
      });
    },
    useMemo: (fn) => fn(),
    useCallback: (fn) => fn,
    useRef: (value) => ({ current: value })
  };
  React.useLayoutEffect = (fn) => React.useEffect(fn, []);

  const clock = { now: 0, queue: [], nextId: 1 };
  const net = { calls: 0 };
  const sandbox = {
    window: {
      __ModuleLoader__: {
        load(entry) {
          mod = entry.factory((name) => (name === "react" ? React : {}));
        }
      }
    },
    document: {
      hidden: false,
      getElementById: () => null,
      createElement: () => ({ style: {}, textContent: "", setAttribute() {}, appendChild() {}, addEventListener() {} }),
      head: { appendChild() {} },
      addEventListener() {},
      removeEventListener() {}
    },
    fetch: async () => {
      net.calls += 1;
      return { ok: true, json: async () => (options.fetchReply || { build: null }) };
    },
    setTimeout(fn, ms) {
      const id = clock.nextId++;
      clock.queue.push({ id, at: clock.now + (Number(ms) || 0), fn });
      return id;
    },
    clearTimeout(id) {
      clock.queue = clock.queue.filter((timer) => timer.id !== id);
    },
    AbortController,
    ...(options.clipboard ? {
      navigator: {
        clipboard: {
          writeText: async () => {
            if (options.clipboard === "reject") throw new Error("clipboard denied");
          }
        }
      }
    } : {}),
    console
  };
  vm.createContext(sandbox);
  vm.runInContext(source, sandbox, { filename: "client.js" });
  assert.ok(mod && typeof mod.apply === "function", "client.js did not register a module");

  mod.apply({
    logger: null,
    effect(fn) {
      try {
        const off = fn();
        return typeof off === "function" ? off : () => {};
      } catch {
        return () => {};
      }
    },
    locale: {
      register(id, value) {
        dict = value;
        return () => {};
      },
      bind() {
        return (key) => {
          const table = (dict && (dict[lang] || dict.en)) || {};
          return table[key] || (dict && dict.en && dict.en[key]) || key;
        };
      }
    },
    slots: { inject() {}, register() {} },
    sidebarRightTabs: { register() {} },
    inject() {}
  });
  assert.ok(dict && dict.en && dict.es, "apply() did not register the en/es dictionaries");

  async function paintComponent(component, props) {
    cursor = 0;
    queued = [];
    const tree = component(props);
    const effects = queued;
    queued = [];
    for (const effect of effects) effect();
    await flush();
    return tree;
  }
  async function paint(props) {
    return paintComponent(mod.BuildBanner, props);
  }

  return {
    mod,
    dict,
    net,
    clock,
    document: sandbox.document,
    paint,
    paintComponent,
    /** Render, let the effects settle, then read the tree they produced. */
    async mount(props) {
      await paint(props);
      return paint(props);
    },
    async advance(ms) {
      const target = clock.now + ms;
      for (;;) {
        const due = clock.queue.filter((timer) => timer.at <= target).sort((a, b) => a.at - b.at)[0];
        if (!due) break;
        clock.queue = clock.queue.filter((timer) => timer !== due);
        clock.now = due.at;
        due.fn();
        await flush();
      }
      clock.now = target;
    }
  };
}

const sentenceOf = (tree) => {
  const span = tree && tree.type === "div" && (tree.children || []).find((child) => child && child.type === "span");
  return span ? span.children.join("") : null;
};

/* Copy for a stale build, in every language the client registers. */
for (const lang of Object.keys(SENTENCE)) {
  const page = load(lang);
  assert.equal(page.mod.buildWarning(stale).text, SENTENCE[lang], `${lang}: wrong stale-build sentence`);
  assert.equal(page.mod.buildWarning(stale).detail, staleDetail);
  assert.equal(page.mod.buildWarning({ stale: false, changes: [] }), null, "a matching build must not warn");
  assert.equal(page.mod.buildWarning(null), null, "no status reply yet must not warn");

  const tree = await page.mount({ build: stale });
  assert.ok(tree, `${lang}: a stale build must render the notice`);
  assert.equal(tree.type, "div");
  assert.equal(tree.props.className, "ab-build");
  assert.equal(tree.props.title, staleDetail);
  assert.equal(sentenceOf(tree), SENTENCE[lang], `${lang}: the notice does not show the sentence`);
  assert.equal(tree.children[1].props.role, "status", "the sentence, not the copy button, is the live region");
  assert.equal(await page.mount({ build: { stale: false, changes: [] } }), null, "a matching build must render nothing");
}

/* Polling: one request on mount, one per interval, none while the tab is hidden. */
const asleep = load("en");
const asleepCalls = { n: 0 };
const asleepTree = await asleep.mount({
  visible: false,
  transport: async () => {
    asleepCalls.n += 1;
    return { build: stale };
  }
});
assert.equal(asleepTree, null, "a hidden tab must render nothing");
assert.equal(asleepCalls.n, 0, "a hidden tab must not poll");
await asleep.advance(60000);
assert.equal(asleepCalls.n, 0, "a hidden tab must stay quiet");

const live = load("en");
const transportCalls = { n: 0 };
const transport = async () => {
  transportCalls.n += 1;
  return { build: stale };
};
let tree = await live.mount({ visible: true, transport });
assert.equal(transportCalls.n, 1, "the notice must check once when it mounts");
assert.equal(sentenceOf(tree), SENTENCE.en, "the first reply must reach the notice");
await live.advance(15000);
assert.equal(transportCalls.n, 2, "the notice must check again after one interval");
await live.paint({ visible: false, transport });
await live.advance(60000);
assert.equal(transportCalls.n, 2, "a hidden tab must not poll");
await live.paint({ visible: true, transport });
assert.equal(transportCalls.n, 3, "becoming visible must check at once");

/* The default transport really asks /status; the injected one is not the only path. */
const plain = load("en");
await plain.mount({ visible: true });
assert.ok(plain.net.calls > 0, "the default transport must reach /status");

/* Dictionaries: same keys everywhere, no dead surface, Catalan copy in Catalan. */
let reference = null;
for (const lang of ["en", "es", "ca"]) {
  const page = load(lang);
  assert.ok(page.dict && page.dict.ca, "apply() must register the Catalan dictionary");
  const keys = Object.keys(page.dict[lang]).sort();
  if (reference) assert.deepEqual(keys, reference, `${lang}: the key set must match English`);
  else reference = keys;
  for (const dead of DEAD_KEYS) {
    assert.ok(!(dead in page.dict[lang]), `${lang}: ${dead} is never looked up and must not ship`);
  }
}
const ca = load("ca").dict.ca;
for (const [key, value] of Object.entries(INSERTED)) {
  assert.equal(ca[key], value, `ca: ${key} still leaks English`);
}
assert.equal(ca[STALE_KEY], SENTENCE.ca);

/* A custom UA that cannot be honoured is announced where the UA is edited. */
const UA_KEY = "自定义 UA 不是 Chrome UA，已忽略：浏览器继续使用真实 Chrome 版本。";
const UA_SENTENCE = {
  en: "The custom UA is not a Chrome UA, so it was ignored: the browser keeps the real Chrome version.",
  es: "El UA personalizado no es un UA de Chrome, así que se ignoró: el navegador mantiene la versión real de Chrome.",
  ca: "L'UA personalitzat no és un UA de Chrome, així que s'ha ignorat: el navegador manté la versió real de Chrome."
};
for (const lang of Object.keys(UA_SENTENCE)) {
  const page = load(lang);
  assert.equal(page.dict[lang][UA_KEY], UA_SENTENCE[lang], `${lang}: the rejected-UA notice is missing or untranslated`);
  const notice = page.mod.UaRejectedNotice({ uaRejected: true });
  assert.ok(notice, `${lang}: a rejected UA must show a notice`);
  assert.equal(notice.props.className, "ab-note-warn");
  assert.equal(notice.props.role, "status");
  const span = (notice.children || []).find((child) => child && child.type === "span");
  assert.equal(span.children.join(""), UA_SENTENCE[lang], `${lang}: the notice does not show the sentence`);
  assert.equal(page.mod.UaRejectedNotice({ uaRejected: false }), null, "an accepted UA must show nothing");
  assert.equal(page.mod.UaRejectedNotice({}), null, "a missing uaRejected must show nothing");
  assert.equal(page.mod.UaRejectedNotice(undefined), null, "no status yet must show nothing");
}

/* A backgrounded browser tab is not on screen even when the panel is visible. */
const background = load("en");
background.document.hidden = true;
const backgroundCalls = { n: 0 };
await background.mount({
  visible: true,
  transport: async () => {
    backgroundCalls.n += 1;
    return { build: stale };
  }
});
assert.equal(backgroundCalls.n, 0, "a backgrounded tab must not poll");
await background.advance(15000);
assert.equal(backgroundCalls.n, 0, "a backgrounded tab must stay quiet");
background.document.hidden = false;
await background.advance(15000);
assert.equal(backgroundCalls.n, 1, "the first tick after the tab returns must check");

/* The stale-build notice names both versions and offers the restart command. */
const versioned = load("en");
const versionedBuild = { stale: true, version: "0.5.2", diskVersion: "0.5.3", changes: [] };
const versionMessage = versioned.mod.buildWarning(versionedBuild);
assert.equal(versionMessage.versions, "Loaded 0.5.2 · disk 0.5.3", "the notice must name the loaded and the on-disk version");
assert.equal(versionMessage.command, "dsh web", "the notice must offer the documented restart command");
const versionTree = await versioned.mount({ build: versionedBuild });
const versionSpans = (versionTree.children || []).filter((child) => child && child.type === "span");
assert.deepEqual(
  versionSpans.map((child) => child.children.join("")),
  ["The plugin files changed on disk — restart DSH to load them", "Loaded 0.5.2 · disk 0.5.3"],
  "the banner must render both the sentence and the version gap"
);
const copyButton = (versionTree.children || []).find((child) => child && child.type === "button");
assert.ok(copyButton, "the banner must offer a copy button");
assert.equal(copyButton.props.title, "Copy restart command");
assert.equal(copyButton.children.join(""), "dsh web");
await copyButton.props.onClick(); // no clipboard in the sandbox: the handler must not throw
assert.equal(
  versioned.mod.buildWarning({ stale: true, version: "0.5.3", diskVersion: "0.5.3", changes: [] }).versions,
  "",
  "the same version on both sides is not a version gap"
);

/* The copy affordance reports through the live region and the state expires. */
const noClipboard = load("en");
const noClipboardTree = await noClipboard.mount({ build: stale });
const failButton = (noClipboardTree.children || []).find((child) => child && child.type === "button");
await failButton.props.onClick();
const failedTree = await noClipboard.paint({ build: stale });
const failure = (failedTree.children || []).find((child) => child && child.props && child.props.className === "ab-build-copied");
assert.ok(failure, "a missing clipboard must be reported, not swallowed");
assert.equal(failure.props.role, "status");
assert.equal(failure.children.join(""), "Could not copy");
await noClipboard.advance(1600);
const clearedTree = await noClipboard.paint({ build: stale });
assert.equal(
  (clearedTree.children || []).some((child) => child && child.props && child.props.className === "ab-build-copied"),
  false,
  "the copy state must be transient"
);

const withClipboard = load("en", { clipboard: true });
const withClipboardTree = await withClipboard.mount({ build: stale });
const okButton = (withClipboardTree.children || []).find((child) => child && child.type === "button");
await okButton.props.onClick();
const copiedTree = await withClipboard.paint({ build: stale });
const copiedSpan = (copiedTree.children || []).find((child) => child && child.props && child.props.className === "ab-build-copied");
assert.equal(copiedSpan.children.join(""), "Copied", "a successful copy must say so");

/* The copy button must not claim success when the clipboard rejects the write. */
const denied = load("en", { clipboard: "reject" });
const deniedTree = await denied.mount({ build: stale });
const deniedButton = (deniedTree.children || []).find((child) => child && child.type === "button");
await deniedButton.props.onClick();
const deniedAfter = await denied.paint({ build: stale });
const deniedSpan = (deniedAfter.children || []).find((child) => child && child.props && child.props.className === "ab-build-copied");
assert.equal(deniedSpan.children.join(""), "Could not copy", "a denied clipboard write must not claim success");

/* The focus ring declarations themselves, parsed from the module source: reverting
   the rule must fail this test, not just the arithmetic. */
const ruleBody = (selector) => {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const found = source.match(new RegExp(escaped + "\\{([^}]*)\\}"));
  return found ? found[1] : "";
};
const bannerRing = ruleBody(".ab-build :focus-visible");
const ab2BannerRing = ruleBody(".ab2-root .ab-build :focus-visible");
assert.match(bannerRing, /outline:2px solid var\(--ab-warn-ink,#[0-9a-f]{6}\)/i, "the banner focus ring must use the ink token");
assert.match(ab2BannerRing, /var\(--ab-warn-ink,#[0-9a-f]{6}\)/, "the ab2 banner focus ring must use the ink token");
assert.ok(!/\.ab2-root :focus-visible\{/.test(source), "no global ab2 focus ring in this change");

const luminance = (hex) => {
  const channels = hex.replace("#", "").match(/../g).map((pair) => parseInt(pair, 16) / 255);
  const linear = channels.map((value) => (value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4));
  return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
};
const contrast = (a, b) => {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (light + 0.05) / (dark + 0.05);
};
const fill = (ruleBody(".ab-build").match(/background:var\(--ab-warn,(#[0-9a-f]{6})\)/i) || [])[1];
const ink = (bannerRing.match(/var\(--ab-warn-ink,(#[0-9a-f]{6})\)/i) || [])[1];
assert.ok(fill && ink, "the banner CSS must declare its fill and ink colours");
assert.ok(contrast(ink, fill) >= 3, "the banner focus ring must clear 3:1 on the amber fill");

/* The plugin config page renders the same notice from the settings payload. */
const rejected = load("en", { fetchReply: { ok: true, config: {}, candidates: [], human: { uaRejected: true } } });
await rejected.paintComponent(rejected.mod.ConfigPage, { view: "page" });
const configTree = await rejected.paintComponent(rejected.mod.ConfigPage, { view: "page" });
assert.equal(configTree.props.className, "cf-root");
const configNotice = (configTree.children || []).find((child) => child && child.type === rejected.mod.UaRejectedNotice);
assert.ok(configNotice, "the config page must render the uaRejected notice");
assert.equal(configNotice.props.uaRejected, true, "a rejected UA must reach the config page");
const accepted = load("en", { fetchReply: { ok: true, config: {}, candidates: [], human: { uaRejected: false } } });
await accepted.paintComponent(accepted.mod.ConfigPage, { view: "page" });
const acceptedTree = await accepted.paintComponent(accepted.mod.ConfigPage, { view: "page" });
const acceptedNotice = (acceptedTree.children || []).find((child) => child && child.type === accepted.mod.UaRejectedNotice);
assert.ok(acceptedNotice && acceptedNotice.props.uaRejected === false, "an accepted UA must reach the page as false");

console.log("banner-smoke ok");
console.log(`  keys: ${reference.length} in en/es/ca`);
console.log(`  en: ${SENTENCE.en}`);
console.log(`  ca: ${SENTENCE.ca}`);
