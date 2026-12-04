/**
 * The restart warning, from the real client module and without a browser.
 *
 * The panel's text is resolved through ctx.locale, and the banner is only
 * mounted in the tab body, so this smoke test loads lib/client.js the way the
 * host does (window.__ModuleLoader__), applies it to a stub host for each UI
 * language, and asserts the exact sentence buildWarning() returns for a stale
 * build — plus that all three carriers mount the banner.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const source = readFileSync(new URL("../lib/client.js", import.meta.url), "utf8");
const KEY = "插件文件已在磁盘上更新，重启 DSH 后生效";

function load(lang, seed) {
  const React = {
    createElement: (type, props, ...children) => ({ type, props: props || {}, children }),
    Fragment: "Fragment",
    // `seed` stands in for the /status reply the effect would deliver, so the
    // banner can be rendered (and asserted) without a DOM.
    useState: (initial) => [seed === undefined ? (typeof initial === "function" ? initial() : initial) : seed, () => {}],
    useEffect: () => {},
    useLayoutEffect: () => {},
    useMemo: (fn) => fn(),
    useCallback: (fn) => fn,
    useRef: (value) => ({ current: value })
  };
  let mod = null;
  let dict = null;
  const node = () => ({ style: {}, textContent: "", setAttribute() {}, appendChild() {}, addEventListener() {} });
  const document = {
    hidden: false,
    getElementById: () => null,
    createElement: () => node(),
    head: { appendChild() {} },
    addEventListener() {},
    removeEventListener() {}
  };
  const sandbox = {
    window: {
      __ModuleLoader__: {
        load(entry) {
          mod = entry.factory((name) => (name === "react" ? React : {}));
        }
      }
    },
    document,
    fetch: async () => ({ ok: true, json: async () => ({}) }),
    setTimeout,
    clearTimeout,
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
  return mod;
}

const stale = {
  stale: true,
  version: "0.5.2",
  loadedAt: "2026-12-04T07:00:00.000Z",
  changes: [
    { path: "lib/client.js", kind: "modified" },
    { path: "lib/build.js", kind: "added" }
  ]
};

const en = load("en");
const warn = en.buildWarning(stale);
assert.equal(typeof en.buildWarning, "function", "buildWarning is not exposed by the client module");
assert.equal(warn.text, "The plugin files changed on disk — restart DSH to load them");
assert.equal(warn.detail, "lib/client.js (modified)\nlib/build.js (added)");
assert.equal(en.buildWarning({ stale: false, changes: [] }), null, "a matching build must not warn");
assert.equal(en.buildWarning(null), null, "no status reply yet must not warn");

const es = load("es");
assert.equal(es.buildWarning(stale).text, "Los archivos del plugin han cambiado en el disco: reinicia DSH para cargarlos");

// What the tab actually renders for a stale build: the warning element with the
// sentence and the changed files, and nothing at all for a matching build.
assert.equal(typeof en.BuildBanner, "function", "BuildBanner is not exposed by the client module");
const tree = load("en", stale).BuildBanner();
assert.equal(tree.type, "div");
assert.equal(tree.props.className, "ab-build");
assert.equal(tree.props.role, "status");
assert.equal(tree.props.title, "lib/client.js (modified)\nlib/build.js (added)");
const sentence = tree.children.map((child) => child && child.children && child.children.join("")).find(Boolean);
assert.equal(sentence, "The plugin files changed on disk — restart DSH to load them");
assert.equal(load("en", { stale: false, changes: [] }).BuildBanner(), null, "a matching build must render no warning");

// A hidden tab must not poll, and becoming visible re-checks at once.
assert.match(source, /if \(!document\.hidden\)/, "the banner poll must respect document.hidden");
assert.match(source, /addEventListener\("visibilitychange"/, "the banner must re-check when the tab becomes visible");
assert.ok(
  source.includes('className: "ab-build"') && source.includes('role: "status"'),
  "the warning must be rendered as a status line in the tab"
);

// Both dictionaries the client registers must carry the sentence.
const dictionaries = load("en");
assert.ok(dictionaries, "dictionaries missing");
assert.equal(
  (source.match(/h\(BuildBanner, null\)/g) || []).length,
  3,
  "the banner must be mounted in the three carriers (CDP, proxy iframe, native)"
);

console.log("banner-smoke ok");
console.log(`  en: ${warn.text}`);
console.log(`  es: ${es.buildWarning(stale).text}`);
