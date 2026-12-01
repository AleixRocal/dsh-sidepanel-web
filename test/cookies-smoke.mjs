/**
 * RFC 6265 cookie jar -- the pieces a real login needs, pinned as assertions:
 * parsing and attributes, domain/subdomain sharing (SSO), path matching with
 * the segment boundary, expiry (Max-Age over Expires, deletion), Secure and
 * HttpOnly, the __Host-/__Secure- prefixes, the persistence round-trip, a
 * corrupt jar file, and `persistent: false` never touching the disk.
 *
 *   node test/cookies-smoke.mjs
 */
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { apply, ROUTES } from "../lib/index.js";
import { getCookieStore } from "../lib/proxy.js";
import {
  COOKIE_FILE_VERSION,
  DIR_MODE,
  FILE_MODE,
  MAX_COOKIE_BYTES,
  MAX_COOKIES_PER_DOMAIN,
  MAX_COOKIES_TOTAL,
  createCookieStore,
  parseSetCookie,
  removeCookieStoreFile,
} from "../lib/cookies.js";

const workdir = mkdtempSync(join(tmpdir(), "spw-cookies-"));
const jarFile = join(workdir, "cookies.json");
const future = new Date(Date.now() + 86_400_000).toUTCString();
const past = new Date(Date.now() - 86_400_000).toUTCString();

/** True when a Cookie header carries `name`. */
const has = (header, name) => String(header || "").split("; ").some((part) => part.startsWith(`${name}=`));

// ---------------------------------------------------------------------------
// 1. Parsing: every attribute a login flow uses, plus an unknown one.
// ---------------------------------------------------------------------------
{
  const parsed = parseSetCookie("sid=abc.def; Domain=.example.test; Path=/auth; Expires=Wed, 09 Jun 2100 10:18:14 GMT; Max-Age=3600; Secure; HttpOnly; SameSite=Lax; Priority=High");
  assert.equal(parsed.name, "sid");
  assert.equal(parsed.value, "abc.def");
  assert.equal(parsed.attrs.domain, ".example.test");
  assert.equal(parsed.attrs.path, "/auth");
  assert.equal(parsed.attrs.expires, "Wed, 09 Jun 2100 10:18:14 GMT");
  assert.equal(parsed.attrs["max-age"], "3600");
  assert.ok("secure" in parsed.attrs && "httponly" in parsed.attrs);
  assert.equal(parsed.attrs.samesite, "Lax");
  assert.equal(parsed.attrs.priority, "High", "unknown attributes are kept, not fatal");
  assert.equal(parseSetCookie("novalue"), null, "a line without = is not a cookie");
  assert.equal(parseSetCookie("=x"), null, "an empty name is not a cookie");

  const store = createCookieStore();
  assert.equal(store.persistent, false, "no filePath means memory only");
  const stored = store.setCookie(
    "sid=abc; Domain=.example.test; Path=/; Expires=" + future + "; Secure; HttpOnly; SameSite=Lax",
    { url: "https://app.example.test/login" }
  );
  assert.equal(stored, 1, "the line is applied");
  const [cookie] = store.list();
  assert.equal(cookie.name, "sid");
  assert.equal(cookie.domain, "example.test", "a leading dot is not part of the domain");
  assert.equal(cookie.hostOnly, false, "a Domain attribute makes it a domain cookie");
  assert.equal(cookie.path, "/");
  assert.equal(cookie.secure, true);
  assert.equal(cookie.httpOnly, true);
  assert.equal(cookie.sameSite, "lax");
  assert.equal(cookie.session, false);
  assert.match(cookie.expires, /^\d{4}-\d{2}-\d{2}T/, "expires is reported as an ISO instant");
}

// ---------------------------------------------------------------------------
// 2. Domain sharing: the SSO case. A domain cookie reaches every subdomain; a
//    host-only cookie reaches exactly one host.
// ---------------------------------------------------------------------------
{
  const store = createCookieStore();
  store.setCookie("sso=tok; Domain=example.test; Path=/", { url: "https://example.test/login" });
  store.setCookie("hostonly=1; Path=/", { url: "https://app.example.test/page" });

  assert.ok(has(store.getCookieHeader("https://example.test/"), "sso"), "apex gets the domain cookie");
  assert.ok(has(store.getCookieHeader("https://app.example.test/x"), "sso"), "app subdomain gets the domain cookie");
  assert.ok(has(store.getCookieHeader("https://auth.example.test/x"), "sso"), "auth subdomain gets it too (SSO)");

  assert.ok(has(store.getCookieHeader("https://app.example.test/x"), "hostonly"), "host-only reaches its host");
  assert.ok(!has(store.getCookieHeader("https://auth.example.test/x"), "hostonly"), "host-only never leaves its host");
  assert.ok(!has(store.getCookieHeader("https://example.test/"), "hostonly"), "host-only does not reach the apex");

  assert.equal(store.getCookieHeader("https://notexample.test/"), "", "a suffix-sharing host is not a match");
  assert.equal(store.getCookieHeader("https://example.test.evil.test/"), "", "the boundary is a real dot");

  // A Domain that does not domain-match the response host is ignored entirely.
  assert.equal(store.setCookie("x=1; Domain=other.test", { url: "https://example.test/" }), 0, "foreign Domain is rejected");
  assert.ok(!has(store.getCookieHeader("https://example.test/"), "x"));
  // IP hosts never domain-match a name.
  const ipJar = createCookieStore();
  ipJar.setCookie("ip=1; Domain=example.test", { url: "http://127.0.0.1:3000/" });
  assert.equal(ipJar.list().length, 0, "an IP host cannot take a Domain cookie");
  // A two-label host may keep a single-label Domain on itself (intranet), but a
  // bare public suffix must not become a cookie for every ".test" site.
  assert.equal(store.setCookie("tld=1; Domain=test", { url: "https://app.example.test/" }), 0, "a bare public suffix is refused");
  assert.equal(store.setCookie("lan=1; Domain=intranet", { url: "http://intranet/" }), 1, "a single-label Domain on its own host is fine");
}

// ---------------------------------------------------------------------------
// 3. Path matching (§5.1.4): segment boundary, default-path, ordering.
// ---------------------------------------------------------------------------
{
  const store = createCookieStore();
  store.setCookie("deep=1; Path=/app", { url: "https://h.test/app" });
  store.setCookie("root=1; Path=/", { url: "https://h.test/" });
  store.setCookie("def=1", { url: "https://h.test/dir/page" });
  store.setCookie("rel=1; Path=relative", { url: "https://h.test/dir/other" });

  assert.ok(has(store.getCookieHeader("https://h.test/app"), "deep"), "the cookie path itself matches");
  assert.ok(has(store.getCookieHeader("https://h.test/app/"), "deep"), "a trailing slash matches");
  assert.ok(has(store.getCookieHeader("https://h.test/app/x/y"), "deep"), "deeper segments match");
  assert.ok(!has(store.getCookieHeader("https://h.test/application"), "deep"), "no match across a segment boundary");
  assert.ok(!has(store.getCookieHeader("https://h.test/appx"), "deep"), "no prefix match either");

  assert.ok(has(store.getCookieHeader("https://h.test/dir/x"), "def"), "the default path is the directory of the response");
  assert.ok(!has(store.getCookieHeader("https://h.test/other"), "def"), "another directory does not match");
  assert.equal(store.list().find((c) => c.name === "def").path, "/dir");
  assert.ok(has(store.getCookieHeader("https://h.test/dir/z"), "rel"), "a relative Path falls back to the default path");

  const ordered = store.getCookieHeader("https://h.test/app/x");
  assert.ok(ordered.indexOf("deep=1") < ordered.indexOf("root=1"), `longest path first (${ordered})`);
}

// ---------------------------------------------------------------------------
// 4. Expiry: Max-Age beats Expires, and three ways to delete a cookie.
// ---------------------------------------------------------------------------
{
  const store = createCookieStore();
  store.setCookie("keep=1; Max-Age=60; Expires=Thu, 01 Jan 1970 00:00:00 GMT", { url: "https://h.test/" });
  assert.ok(has(store.getCookieHeader("https://h.test/"), "keep"), "Max-Age wins over a past Expires");

  store.setCookie("killed=1; Max-Age=0; Expires=" + future, { url: "https://h.test/" });
  assert.ok(!has(store.getCookieHeader("https://h.test/"), "killed"), "Max-Age=0 beats a future Expires");

  store.setCookie("keep=v2; Max-Age=120", { url: "https://h.test/" });
  store.setCookie("keep=; Max-Age=0", { url: "https://h.test/" });
  assert.ok(!has(store.getCookieHeader("https://h.test/"), "keep"), "Max-Age<=0 deletes a stored cookie");

  store.setCookie("e=1; Expires=" + future, { url: "https://h.test/" });
  assert.ok(has(store.getCookieHeader("https://h.test/"), "e"));
  store.setCookie("e=1; Expires=" + past, { url: "https://h.test/" });
  assert.ok(!has(store.getCookieHeader("https://h.test/"), "e"), "a past Expires deletes");

  store.setCookie("v=1", { url: "https://h.test/" });
  assert.ok(has(store.getCookieHeader("https://h.test/"), "v"));
  store.setCookie("v=", { url: "https://h.test/" });
  assert.ok(!has(store.getCookieHeader("https://h.test/"), "v"), "an empty value deletes");

  assert.equal(store.list().filter((c) => c.name === "killed").length, 0, "list() hides expired cookies");
  assert.equal(store.setCookie("fresh=1; Max-Age=60", { url: "https://h.test/" }), 1);
  assert.equal(store.list().find((c) => c.name === "fresh").session, false);
  assert.equal(store.setCookie("sess=1", { url: "https://h.test/" }), 1);
  assert.equal(store.list().find((c) => c.name === "sess").session, true, "no expiry means a session cookie");
}

// ---------------------------------------------------------------------------
// 5. Secure: https only, plus the loopback carve-out browsers make.
// ---------------------------------------------------------------------------
{
  const store = createCookieStore();
  store.setCookie("sec=1; Secure; Path=/", { url: "https://example.test/login" });
  assert.ok(has(store.getCookieHeader("https://example.test/"), "sec"), "Secure travels over https");
  assert.ok(!has(store.getCookieHeader("http://example.test/"), "sec"), "Secure never travels over plain http");

  store.setCookie("local=1; Secure; Path=/", { url: "http://localhost:3000/" });
  assert.ok(has(store.getCookieHeader("http://localhost:3000/x"), "local"), "http loopback counts as secure");
  store.setCookie("lo4=1; Secure; Path=/", { url: "http://127.0.0.1:3000/" });
  assert.ok(has(store.getCookieHeader("http://127.0.0.1:3000/x"), "lo4"), "127/8 is loopback too");
  store.setCookie("lan=1; Secure; Path=/", { url: "http://192.168.1.10/" });
  assert.ok(!has(store.getCookieHeader("http://192.168.1.10/"), "lan"), "a LAN host is not loopback");
  assert.equal(store.setCookie("sneaky=1; Secure; Path=/", { url: "http://example.test/" }), 0, "a Secure cookie cannot be set over plain http");
  assert.ok(!has(store.getCookieHeader("https://example.test/"), "sneaky"));
}

// ---------------------------------------------------------------------------
// 6. HttpOnly: marked in list(), still delivered to the server.
// ---------------------------------------------------------------------------
{
  const store = createCookieStore();
  store.setCookie("h=secret; HttpOnly; Path=/", { url: "https://h.test/" });
  store.setCookie("j=visible; Path=/", { url: "https://h.test/" });
  const snapshot = store.list();
  assert.equal(snapshot.find((c) => c.name === "h").httpOnly, true, "HttpOnly is marked in list()");
  assert.equal(snapshot.find((c) => c.name === "j").httpOnly, false);
  const header = store.getCookieHeader("https://h.test/x");
  assert.equal(header, "h=secret; j=visible", "the server still receives HttpOnly cookies, unchanged");
}

// ---------------------------------------------------------------------------
// 7. Prefixes (§4.1.3): __Host- and __Secure- are enforced, not decorative.
// ---------------------------------------------------------------------------
{
  const store = createCookieStore();
  assert.equal(store.setCookie("__Host-sid=1; Secure; Path=/", { url: "https://h.test/" }), 1, "__Host- with Secure and Path=/ is valid");
  assert.equal(store.setCookie("__Host-bad=1; Secure", { url: "https://h.test/" }), 0, "__Host- requires Path=/");
  assert.equal(store.setCookie("__Host-bad=1; Secure; Path=/; Domain=h.test", { url: "https://h.test/" }), 0, "__Host- forbids Domain");
  assert.equal(store.setCookie("__Host-bad=1; Path=/", { url: "https://h.test/" }), 0, "__Host- requires Secure");
  assert.equal(store.setCookie("__Secure-ok=1; Secure; Path=/", { url: "https://h.test/" }), 1, "__Secure- with Secure is valid");
  assert.equal(store.setCookie("__Secure-bad=1; Path=/", { url: "https://h.test/" }), 0, "__Secure- requires Secure");
  assert.equal(store.setCookie("__Secure-enforced=1; Path=/; Domain=h.test", { url: "https://h.test/" }), 0);
  const header = store.getCookieHeader("https://h.test/");
  assert.ok(has(header, "__Host-sid") && has(header, "__Secure-ok"), header);
  assert.ok(!/__Host-bad|__Secure-bad|__Secure-enforced/.test(header), header);
  assert.ok(!has(store.getCookieHeader("https://sub.h.test/"), "__Host-sid"), "__Host- stays on its own host");
}

// ---------------------------------------------------------------------------
// 8. Persistence: versioned, atomic, reloaded on start, subdomains included.
// ---------------------------------------------------------------------------
{
  const store = createCookieStore({ filePath: jarFile });
  assert.equal(store.persistent, true, "a filePath implies persistence");
  store.setCookie("persist=1; Path=/; Max-Age=86400; HttpOnly; Domain=example.test", { url: "https://sso.example.test/" });
  store.setCookie("session=abc; Path=/", { url: "https://sso.example.test/app" });
  assert.equal(store.flush(), true, "flush() reports the write");
  assert.ok(existsSync(jarFile), "the jar file exists");
  const saved = JSON.parse(readFileSync(jarFile, "utf8"));
  assert.equal(saved.version, COOKIE_FILE_VERSION, "the file is versioned");
  assert.equal(saved.cookies.length, 2);
  assert.ok(!readdirSync(workdir).some((name) => name.endsWith(".tmp")), "no temp file is left behind");

  const reloaded = createCookieStore({ filePath: jarFile });
  const header = reloaded.getCookieHeader("https://app.example.test/app/x");
  assert.ok(has(header, "persist"), "domain cookies reload on start, subdomains included");
  assert.ok(has(reloaded.getCookieHeader("https://sso.example.test/app/x"), "session"), "session cookies survive a restart too -- that is the login");
  const persisted = reloaded.list().find((c) => c.name === "persist");
  assert.equal(persisted.httpOnly, true, "flags survive the round-trip");
  assert.equal(persisted.domain, "example.test");
  assert.equal(reloaded.list().find((c) => c.name === "session").session, true);
  assert.equal(reloaded.flush(), false, "a clean jar does not rewrite the file");
}

// ---------------------------------------------------------------------------
// 9. A corrupt jar must never break the host.
// ---------------------------------------------------------------------------
{
  const corrupt = join(workdir, "corrupt.json");
  writeFileSync(corrupt, "{ this is not json ", "utf8");
  let store;
  assert.doesNotThrow(() => {
    store = createCookieStore({ filePath: corrupt });
  }, "a corrupt jar does not throw");
  assert.equal(store.list().length, 0, "a corrupt jar reads as empty");
  store.setCookie("fresh=1; Path=/", { url: "https://h.test/" });
  assert.equal(store.flush(), true);
  assert.equal(JSON.parse(readFileSync(corrupt, "utf8")).version, COOKIE_FILE_VERSION, "the next flush writes a valid jar");

  writeFileSync(corrupt, JSON.stringify({ version: 99, cookies: [{ name: "x", value: "1", domain: "h.test", path: "/" }] }), "utf8");
  assert.equal(createCookieStore({ filePath: corrupt }).list().length, 0, "an unknown version is ignored");

  writeFileSync(corrupt, JSON.stringify({
    version: COOKIE_FILE_VERSION,
    cookies: [null, { name: "", value: "x" }, { name: "ok", value: "1", domain: "h.test", path: "/" }],
  }), "utf8");
  assert.deepEqual(createCookieStore({ filePath: corrupt }).list().map((c) => c.name), ["ok"], "junk rows are skipped, good rows load");
}

// ---------------------------------------------------------------------------
// 10. persistent:false never touches the disk.
// ---------------------------------------------------------------------------
{
  const memoryOnly = join(workdir, "nested", "deeper", "cookies.json");
  const store = createCookieStore({ filePath: memoryOnly, persistent: false });
  assert.equal(store.persistent, false);
  store.setCookie("m=1; Path=/", { url: "https://h.test/" });
  assert.ok(has(store.getCookieHeader("https://h.test/"), "m"), "a memory-only jar still works in this process");
  assert.equal(store.flush(), false, "flush() writes nothing when persistence is off");
  assert.ok(!existsSync(memoryOnly), "no jar file is created");
  assert.ok(!existsSync(dirname(memoryOnly)), "not even the directory");
  assert.throws(() => createCookieStore({ persistent: true }), /filePath/, "persistence needs a path");
  assert.equal(createCookieStore({ filePath: "", persistent: false }).persistent, false);
}

// ---------------------------------------------------------------------------
// 11. clear(): the jar, and the file, end up empty.
// ---------------------------------------------------------------------------
{
  const clearFile = join(workdir, "clear.json");
  const store = createCookieStore({ filePath: clearFile });
  store.setCookie("a=1; Path=/", { url: "https://h.test/" });
  store.setCookie("b=2; Path=/", { url: "https://h.test/" });
  assert.equal(store.clear(), 2, "clear() reports how many cookies it dropped");
  assert.equal(store.getCookieHeader("https://h.test/"), "");
  assert.equal(store.list().length, 0);
  assert.equal(store.flush(), true);
  assert.deepEqual(JSON.parse(readFileSync(clearFile, "utf8")).cookies, [], "clear() is persisted");
  assert.equal(createCookieStore({ filePath: clearFile }).list().length, 0);
}

// ---------------------------------------------------------------------------
// 12. File hygiene: 0600 for the jar, 0700 for the directory it creates.
// ---------------------------------------------------------------------------
if (process.platform !== "win32") {
  const dir = join(workdir, "state");
  const file = join(dir, "cookies.json");
  const store = createCookieStore({ filePath: file });
  store.setCookie("p=1; Path=/", { url: "https://h.test/" });
  assert.equal(store.flush(), true);
  assert.equal(statSync(file).mode & 0o777, FILE_MODE, "the jar is 0600");
  assert.equal(statSync(dir).mode & 0o777, DIR_MODE, "the directory we created is 0700");

  store.setCookie("q=1; Path=/", { url: "https://h.test/" });
  assert.equal(store.flush(), true);
  assert.equal(statSync(file).mode & 0o777, 0o600, "a later flush keeps 0600");

  chmodSync(file, 0o644);
  store.setCookie("r=1; Path=/", { url: "https://h.test/" });
  assert.equal(store.flush(), true);
  assert.equal(statSync(file).mode & 0o777, 0o600, "a pre-existing wider jar is tightened");
  assert.equal(FILE_MODE, 0o600);
  assert.equal(DIR_MODE, 0o700);
}

// ---------------------------------------------------------------------------
// 13. A hostile expiry is clamped, never fatal: no target can poison the jar.
// ---------------------------------------------------------------------------
{
  const file = join(workdir, "clamp.json");
  const store = createCookieStore({ filePath: file });
  assert.equal(store.setCookie("huge=1; Max-Age=999999999999999999999; Path=/", { url: "https://h.test/" }), 1, "an absurd Max-Age is still a cookie");
  const huge = store.list().find((c) => c.name === "huge");
  const horizon = Date.now() + 400 * 24 * 60 * 60 * 1000;
  assert.ok(Date.parse(huge.expires) <= horizon + 1000, `capped at 400 days (${huge.expires})`);
  assert.equal(store.flush(), true, "flush() is not poisoned by an absurd expiry");
  assert.ok(Number.isFinite(Date.parse(JSON.parse(readFileSync(file, "utf8")).cookies[0].expires)));

  // A row with a date no Date can hold must not throw from list() or flush().
  writeFileSync(file, JSON.stringify({
    version: COOKIE_FILE_VERSION,
    cookies: [
      { name: "bad", value: "1", domain: "h.test", path: "/", expires: 1e30, creation: 1e30, lastAccess: 1e30 },
      { name: "good", value: "2", domain: "h.test", path: "/" },
    ],
  }), "utf8");
  const reloaded = createCookieStore({ filePath: file });
  let rows;
  assert.doesNotThrow(() => { rows = reloaded.list(); }, "list() survives an impossible date");
  assert.deepEqual(rows.map((c) => c.name).sort(), ["bad", "good"]);
  const header = reloaded.getCookieHeader("https://h.test/");
  assert.ok(has(header, "bad") && has(header, "good"), `both rows still answer (${header})`);
  assert.deepEqual(JSON.parse(JSON.stringify(reloaded.list())).length, 2);
  assert.doesNotThrow(() => { reloaded.setCookie("x=1", { url: "https://h.test/" }); reloaded.flush(); }, "flush() survives the bad row");
}

// ---------------------------------------------------------------------------
// 14. Public suffixes: no site can scope a cookie to co.uk, github.io or a TLD.
// ---------------------------------------------------------------------------
{
  const store = createCookieStore();
  assert.equal(store.setCookie("x=1; Domain=co.uk", { url: "https://evil.co.uk/" }), 0, "Domain=co.uk refused from evil.co.uk");
  assert.equal(store.setCookie("x=1; Domain=bank.co.uk", { url: "https://evil.co.uk/" }), 0, "Domain=bank.co.uk refused from evil.co.uk");
  assert.equal(store.setCookie("x=1; Domain=github.io", { url: "https://evil.github.io/" }), 0, "a hosted suffix (github.io) is refused");
  assert.equal(store.setCookie("x=1; Domain=com", { url: "https://shop.example.com/" }), 0, "a bare TLD is refused");
  assert.equal(store.setCookie("x=1; Domain=co.uk", { url: "https://bank.co.uk/" }), 0, "co.uk is refused even from a bank host");
  assert.equal(store.setCookie("x=1; Domain=shop.example.com", { url: "https://shop.example.com/" }), 1, "your own host is fine");
  assert.equal(store.setCookie("y=1; Domain=example.com", { url: "https://shop.example.com/" }), 1, "the registrable domain is fine");
  assert.ok(has(store.getCookieHeader("https://other.example.com/"), "y"), "and it is shared with its siblings");
  assert.equal(store.setCookie("z=1; Domain=localhost", { url: "http://localhost:3000/" }), 1, "loopback is not a public suffix");
}

// ---------------------------------------------------------------------------
// 15. Capacity: 180 per domain, 3000 total, 4096 bytes per name+value, and a
//     stress burst that must stay bounded instead of growing without limit.
// ---------------------------------------------------------------------------
{
  assert.equal(MAX_COOKIES_PER_DOMAIN, 180);
  assert.equal(MAX_COOKIES_TOTAL, 3000);
  assert.equal(MAX_COOKIE_BYTES, 4096);

  const store = createCookieStore();
  for (let i = 0; i < 200; i += 1) store.setCookie(`c${i}=1; Path=/`, { url: "https://big.test/" });
  const rows = store.list();
  assert.equal(rows.length, 180, "one domain is capped at 180");
  assert.ok(!rows.some((c) => c.name === "c0"), "the oldest cookie was evicted");
  assert.ok(rows.some((c) => c.name === "c199"), "the newest cookie is kept");

  const big = createCookieStore();
  assert.equal(big.setCookie(`v=${"a".repeat(4096)}; Path=/`, { url: "https://h.test/" }), 0, "a value over 4096 bytes is refused");
  assert.equal(big.setCookie(`v=${"a".repeat(4095)}; Path=/`, { url: "https://h.test/" }), 1, "name+value at the limit is accepted");

  const many = createCookieStore();
  for (let i = 0; i < 3100; i += 1) many.setCookie(`n${i}=1; Path=/`, { url: `https://d${i % 40}.test/` });
  assert.equal(many.list().length, 3000, "the whole jar is capped at 3000 cookies");

  // Stress: 5000 cookies of ~4 KB neither hang nor grow without bound.
  const stress = createCookieStore();
  const started = Date.now();
  const value = "a".repeat(4090);
  for (let i = 0; i < 5000; i += 1) stress.setCookie(`s${i}=${value}; Path=/`, { url: `https://s${i % 50}.test/` });
  assert.ok(stress.list().length <= 3000, `bounded under load (${stress.list().length})`);
  assert.ok(Date.now() - started < 20000, "the stress run finishes promptly");
  stress.clear();
}

// ---------------------------------------------------------------------------
// 16. No dead rows on disk, and writes are coalesced.
// ---------------------------------------------------------------------------
{
  const file = join(workdir, "prune.json");
  const store = createCookieStore({ filePath: file });
  store.setCookie("short=1; Max-Age=1; Path=/", { url: "https://h.test/" });
  store.setCookie("long=1; Max-Age=3600; Path=/", { url: "https://h.test/" });
  assert.equal(store.flush(), true);
  await new Promise((resolve) => setTimeout(resolve, 1100));
  store.setCookie("later=1; Path=/", { url: "https://h.test/" });
  assert.equal(store.flush(), true);
  assert.deepEqual(JSON.parse(readFileSync(file, "utf8")).cookies.map((c) => c.name).sort(), ["later", "long"], "an expired row is pruned before the write");

  const burstFile = join(workdir, "burst.json");
  const burst = createCookieStore({ filePath: burstFile });
  for (let i = 0; i < 5; i += 1) burst.setCookie(`b${i}=1; Path=/`, { url: "https://h.test/" });
  assert.ok(!existsSync(burstFile), "a burst does not write synchronously");
  await new Promise((resolve) => setTimeout(resolve, 250));
  assert.ok(existsSync(burstFile), "the coalesced write lands on disk");
  assert.equal(JSON.parse(readFileSync(burstFile, "utf8")).cookies.length, 5, "one write carries all five cookies");
}

// ---------------------------------------------------------------------------
// 17. Turning persistence off can purge the file; clear() covers the rest.
// ---------------------------------------------------------------------------
{
  const file = join(workdir, "purge", "cookies.json");
  const store = createCookieStore({ filePath: file });
  store.setCookie("gone=1; Path=/", { url: "https://h.test/" });
  assert.equal(store.flush(), true);
  writeFileSync(`${file}.999.1.tmp`, "{}", "utf8"); // a crashed flush left a temp file
  assert.equal(removeCookieStoreFile(file), true, "the jar is deleted");
  assert.ok(!existsSync(file), "no jar file survives");
  assert.ok(!existsSync(`${file}.999.1.tmp`), "no temp file survives either");
  assert.equal(removeCookieStoreFile(""), false, "an empty path is a no-op");
  assert.equal(store.clear(), 1, "clear() still works on a store whose file was removed");
}

// ---------------------------------------------------------------------------
// 18. A deletion is a write: a logout must reach the disk within the debounce
//     window, or a crash right after it would resurrect the session.
// ---------------------------------------------------------------------------
{
  const file = join(workdir, "delete-flush.json");
  const store = createCookieStore({ filePath: file });
  const names = () => JSON.parse(readFileSync(file, "utf8")).cookies.map((c) => c.name);
  const pause = () => new Promise((resolve) => setTimeout(resolve, 300));

  store.setCookie("sid=1; Path=/", { url: "https://h.test/" });
  store.flush();
  assert.deepEqual(names(), ["sid"]);
  store.setCookie("sid=; Max-Age=0; Path=/", { url: "https://h.test/" });
  assert.equal(store.getCookieHeader("https://h.test/"), "", "gone from memory immediately");
  await pause();
  assert.deepEqual(names(), [], "Max-Age=0 reached the file within 300 ms");

  store.setCookie("a=1; Path=/", { url: "https://h.test/" });
  store.flush();
  store.setCookie("a=", { url: "https://h.test/" });
  await pause();
  assert.deepEqual(names(), [], "an empty value reached the file");

  store.setCookie("b=1; Path=/", { url: "https://h.test/" });
  store.flush();
  store.setCookie("b=1; Expires=Thu, 01 Jan 1970 00:00:00 GMT", { url: "https://h.test/" });
  await pause();
  assert.deepEqual(names(), [], "a past Expires reached the file");
}

// ---------------------------------------------------------------------------
// 19. The panel route and the config hand-off: metadata only (no file path, no
//     values), and moving cookieStore purges the jar it replaces.
// ---------------------------------------------------------------------------
{
  const jarA = join(workdir, "route-a", "cookies.json");
  const jarB = join(workdir, "route-b", "cookies.json");
  const makeCtx = () => {
    const routes = [];
    const effect = (fn) => {
      const off = typeof fn === "function" ? fn() : undefined;
      return typeof off === "function" ? off : () => {};
    };
    return {
      routes,
      ctx: {
        effect,
        get: () => undefined,
        logger: { info() {}, warn() {}, error() {} },
        webServer: { register: (route) => { routes.push(route); return () => {}; }, getOrigin: () => "http://127.0.0.1:1" },
      },
    };
  };
  const callRoute = async (route, method, body) => {
    const req = { method, headers: {}, async *[Symbol.asyncIterator]() { if (body !== undefined) yield Buffer.from(JSON.stringify(body)); } };
    let status = 0;
    let payload = "";
    const res = { writeHead(code) { status = code; return this; }, setHeader() {}, end(text) { payload = String(text || ""); } };
    await route.handler(req, res);
    return { status, body: payload ? JSON.parse(payload) : null, raw: payload };
  };

  const first = makeCtx();
  apply(first.ctx, { cookieStore: jarA });
  getCookieStore().setCookie("sid=topsecret; Path=/; HttpOnly", { url: "https://app.example.test/" });
  getCookieStore().flush();
  assert.ok(existsSync(jarA), "the first jar exists");

  const second = makeCtx();
  apply(second.ctx, { cookieStore: jarB });
  assert.ok(!existsSync(jarA), "moving cookieStore purges the old jar file");
  assert.equal(getCookieStore().filePath, jarB, "the new jar is the active one");

  getCookieStore().setCookie("fbid=abc123; Path=/app", { url: "https://app.example.test/app" });
  const route = second.routes.find((item) => item.path === ROUTES.cookies);
  const got = await callRoute(route, "GET");
  assert.equal(got.status, 200);
  assert.equal(got.body.count, 1);
  assert.equal(got.body.filePath, undefined, "the payload has no filePath");
  const row = got.body.cookies[0];
  assert.equal(row.path, undefined, "a row has no bare path key");
  assert.equal(typeof row.cookiePath, "string", "the cookie path is reported as cookiePath");
  assert.equal(Object.hasOwn(row, "value"), false, "no cookie value in the payload");
  assert.ok(!got.raw.includes("topsecret") && !got.raw.includes("abc123"), "no value leaks in the JSON");
  assert.ok(!got.raw.includes(workdir), "no absolute host path leaks in the JSON");

  const cleared = await callRoute(route, "POST", { action: "clear" });
  assert.equal(cleared.status, 200);
  assert.equal(cleared.body.removed, 1, "clear() reports what it removed");
  assert.equal(JSON.parse(readFileSync(jarB, "utf8")).cookies.length, 0, "the clear is persisted");

  const third = makeCtx();
  apply(third.ctx, { cookieStore: jarB, persistentCookies: false });
  assert.ok(!existsSync(jarB), "persistentCookies:false purges the jar it replaces");
  assert.equal(getCookieStore().persistent, false, "and the active store is memory-only");
}

rmSync(workdir, { recursive: true, force: true });

console.log("cookies-smoke: ok");
console.log("  parse: Domain/Path/Expires/Max-Age/Secure/HttpOnly/SameSite + __Host-/__Secure-");
console.log("  domain cookie shared by app.example.test and auth.example.test; host-only stays home");
console.log("  path match: /app hits /app/cart, never /application");
console.log("  persistence: version", COOKIE_FILE_VERSION, "atomic, reloaded; corrupt file tolerated; persistent:false writes nothing");
