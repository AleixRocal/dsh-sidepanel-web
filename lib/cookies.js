/**
 * RFC 6265 cookie jar for the native carrier.
 *
 * The proxy is same-origin with DSH, so the browser's cookie store is useless
 * for a proxied site: a login on `app.example.test` has to be replayed by us,
 * and an SSO flow that hops to `auth.example.test` must carry the same cookie.
 * A per-origin `Map<name, value>` cannot express that (no domain, no path, no
 * expiry, nothing after a restart), so this module implements the parts of
 * RFC 6265 that make a real login work:
 *
 *  - parsing per §5.2: Domain, Path, Expires, Max-Age, Secure, HttpOnly,
 *    SameSite, and the `__Host-` / `__Secure-` prefix rules of §4.1.3;
 *  - storage keyed by (domain, path, name), so a domain cookie set on
 *    `example.test` reaches `app.example.test` and `auth.example.test`, while
 *    a host-only cookie never leaves its host;
 *  - matching per §5.1.3 (domain), §5.1.4 (path, segment boundary included) and
 *    the secure-transport rule, where loopback over http counts as secure --
 *    which is what browsers do for `localhost`, and what dev servers need;
 *  - expiry: Max-Age wins over Expires, and a past date (or an empty value, the
 *    usual "forget this cookie" idiom) removes the cookie;
 *  - optional persistence: a versioned JSON file written atomically
 *    (temp file + rename), reloaded on start, tolerant of a corrupt file, and
 *    skipped entirely when `persistent: false`. Session cookies are written
 *    too: a login usually is one, and losing it on restart is the bug this
 *    module exists to fix.
 *
 * Domain attributes are checked against a compact, embedded public-suffix list
 * (the multilabel entries real login flows meet: co.uk, com.br, com.au, co.jp,
 * github.io, ...) plus a single-label rule, so `Domain=co.uk` from
 * `evil.co.uk` or `Domain=com` from `shop.example.com` is refused. The list
 * is a subset, not the full PSL: an unknown suffix is accepted, which is the
 * documented limit of a zero-dependency module.
 *
 * Capacity and file hygiene follow the limits browsers use: at most 180 cookies
 * per domain and 3000 in total (oldest lastAccess evicted first), 4096 bytes of
 * name+value per cookie, an expiry clamped to 400 days (RFC 6265bis §5.5), and a
 * jar file written 0600 inside a 0700 directory. Expired rows are pruned on
 * load, before every write and before the header is computed, so a dead row is
 * never written back. Writes are coalesced (one flush per 50 ms) except for the
 * synchronous `flush()` the host calls on shutdown.
 *
 * Dependencies: node:fs and node:path only. No call here throws at the host: a
 * broken, oversized or hand-edited jar file must never take the plugin down.
 */
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";

/** Version of the on-disk jar format; any other version is handled like a corrupt file. */
export const COOKIE_FILE_VERSION = 1;

/** The jar holds live sessions: private to the user, file and directory alike. */
export const FILE_MODE = 0o600;
export const DIR_MODE = 0o700;

/** Capacity limits, the ones a browser applies, so one target cannot fill the jar. */
export const MAX_COOKIES_PER_DOMAIN = 180;
export const MAX_COOKIES_TOTAL = 3000;
export const MAX_COOKIE_BYTES = 4096;

/** RFC 6265bis §5.5: an expiry further out than 400 days is capped there. */
export const MAX_COOKIE_LIFETIME_MS = 400 * 24 * 60 * 60 * 1000;
/** The largest date ECMAScript can represent; anything beyond is not an expiry. */
const MAX_EXPIRY_MS = 8.64e15;

/** A burst of Set-Cookie headers costs one write per window, not one per cookie. */
export const FLUSH_DEBOUNCE_MS = 50;

/**
 * Compact public-suffix subset: the multilabel entries that show up in real
 * login flows. Not the full PSL (that would be a dependency), so an unknown
 * suffix is accepted -- the documented limit of this module.
 */
const PUBLIC_SUFFIXES = new Set([
  "co.uk", "org.uk", "ac.uk", "gov.uk", "me.uk", "net.uk", "ltd.uk", "plc.uk",
  "com.au", "net.au", "org.au", "edu.au", "gov.au", "id.au",
  "co.nz", "net.nz", "org.nz", "co.za", "org.za", "co.ke", "co.il",
  "com.br", "net.br", "org.br", "com.mx", "com.ar", "com.co", "com.pe", "com.ve",
  "com.cn", "net.cn", "org.cn", "com.hk", "com.tw", "com.sg", "com.my", "com.ph",
  "co.jp", "or.jp", "ne.jp", "co.kr", "or.kr", "co.in", "net.in", "org.in",
  "com.tr", "com.ua", "com.pl", "com.es", "com.pt", "com.it", "com.fr", "com.de",
  "github.io", "gitlab.io", "herokuapp.com", "netlify.app", "vercel.app",
  "pages.dev", "workers.dev", "azurewebsites.net", "cloudfront.net", "web.app",
  "s3.amazonaws.com", "appspot.com", "firebaseapp.com", "run.app", "fly.dev",
]);

/**
 * True when a Domain attribute names a public suffix, i.e. a value no site may
 * scope a cookie to. Multilabel entries come from the subset above; a
 * single-label value is a suffix unless it is the response host itself.
 * @param {string} domain
 * @param {string} host
 * @returns {boolean}
 */
function isPublicSuffix(domain, host) {
  if (!domain) return true;
  if (PUBLIC_SUFFIXES.has(domain)) return true;
  return !domain.includes(".") && domain !== host;
}

/**
 * ISO string for a stored timestamp, or null when it is not a representable
 * date: `list()` and `flush()` must never throw on a bad row.
 * @param {number|null} ms
 * @returns {string|null}
 */
function isoOrNull(ms) {
  if (typeof ms !== "number" || !Number.isFinite(ms) || Math.abs(ms) > MAX_EXPIRY_MS) return null;
  return new Date(ms).toISOString();
}

/**
 * Canonical host form: lowercase, no IPv6 brackets, no DNS root dot (§5.1.2).
 * @param {string} host
 * @returns {string}
 */
function canonicalHost(host) {
  return String(host || "").trim().toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");
}

/**
 * Loopback names: the only http hosts that may carry a Secure cookie. Same
 * carve-out browsers make for `localhost` (and the one a dev server needs).
 * @param {string} host
 * @returns {boolean}
 */
function isLoopback(host) {
  if (!host) return false;
  if (host === "localhost" || host.endsWith(".localhost")) return true;
  if (host === "::1") return true;
  return /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(host);
}

/**
 * IP literals only domain-match themselves (§5.1.3), so `Domain=example.test`
 * can never capture a host that merely ends with those bytes.
 * @param {string} host
 * @returns {boolean}
 */
function isIpHost(host) {
  return /^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.includes(":");
}

/**
 * RFC 6265 §5.1.3 domain-match.
 * @param {string} host
 * @param {string} domain
 * @returns {boolean}
 */
function domainMatches(host, domain) {
  if (!host || !domain) return false;
  if (host === domain) return true;
  if (isIpHost(host)) return false;
  return host.endsWith(`.${domain}`);
}

/**
 * RFC 6265 §5.1.4 default-path of a request-uri.
 * @param {string} pathname
 * @returns {string}
 */
function defaultPath(pathname) {
  const path = String(pathname || "");
  if (!path.startsWith("/")) return "/";
  const last = path.lastIndexOf("/");
  return last <= 0 ? "/" : path.slice(0, last);
}

/**
 * RFC 6265 §5.1.4 path-match, including the segment boundary: `/app` matches
 * `/app` and `/app/cart` but never `/application`.
 * @param {string} requestPath
 * @param {string} cookiePath
 * @returns {boolean}
 */
function pathMatches(requestPath, cookiePath) {
  const request = requestPath || "/";
  const cookie = cookiePath || "/";
  if (request === cookie) return true;
  if (!request.startsWith(cookie)) return false;
  if (cookie.endsWith("/")) return true;
  return request.charAt(cookie.length) === "/";
}

/**
 * Canonical storage key: the same name on another domain or path is another
 * cookie. Null bytes cannot appear in a name, domain or path.
 * @param {string} name
 * @param {string} domain
 * @param {string} path
 * @returns {string}
 */
function cookieKey(name, domain, path) {
  return `${domain}\u0000${path}\u0000${name}`;
}

/**
 * Normalise a SameSite attribute; anything unknown is dropped.
 * @param {unknown} value
 * @returns {"strict"|"lax"|"none"|undefined}
 */
function normalizeSameSite(value) {
  const v = String(value || "").trim().toLowerCase();
  return v === "strict" || v === "lax" || v === "none" ? v : undefined;
}

/**
 * Parse one Set-Cookie line (RFC 6265 §5.2): name, value and lowercased
 * attributes. Attribute duplication keeps the last value; unknown attributes
 * are preserved (Priority, Partitioned, ...) instead of being rejected.
 * @param {string} raw
 * @returns {{ name: string, value: string, attrs: Record<string, string> } | null}
 */
export function parseSetCookie(raw) {
  const text = String(raw || "");
  const end = text.indexOf(";");
  const pair = (end === -1 ? text : text.slice(0, end)).trim();
  const eq = pair.indexOf("=");
  if (eq <= 0) return null;
  const name = pair.slice(0, eq).trim();
  if (!name) return null;
  const attrs = {};
  for (const part of (end === -1 ? "" : text.slice(end + 1)).split(";")) {
    const i = part.indexOf("=");
    const key = (i === -1 ? part : part.slice(0, i)).trim().toLowerCase();
    if (!key) continue;
    attrs[key] = i === -1 ? "" : part.slice(i + 1).trim();
  }
  return { name, value: pair.slice(eq + 1).trim(), attrs };
}

/**
 * Public view of one cookie. `list()` and the JSON file use the same shape, so
 * a reader of either sees flags, domain, path and expiry the same way.
 * @param {object} cookie
 * @returns {object}
 */
function publicCookie(cookie) {
  return {
    name: cookie.name,
    value: cookie.value,
    domain: cookie.domain,
    path: cookie.path,
    hostOnly: cookie.hostOnly === true,
    secure: cookie.secure === true,
    httpOnly: cookie.httpOnly === true,
    sameSite: cookie.sameSite || null,
    expires: isoOrNull(cookie.expires),
    session: cookie.expires === null,
    creation: isoOrNull(cookie.creation),
    lastAccess: isoOrNull(cookie.lastAccess),
  };
}

/**
 * Accept a number or an ISO/HTTP date and return epoch milliseconds.
 * @param {unknown} value
 * @param {number} fallback
 * @returns {number}
 */
function timestamp(value, fallback) {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string") {
    const at = Date.parse(value);
    if (!Number.isNaN(at)) return at;
  }
  return fallback;
}

/**
 * Rebuild one stored row from the JSON file, or null when the row is unusable.
 * A jar someone hand-edited must degrade to "ignore that row", never throw.
 * @param {unknown} row
 * @returns {object|null}
 */
function storedCookie(row) {
  if (!row || typeof row !== "object") return null;
  const name = typeof row.name === "string" ? row.name.trim() : "";
  const domain = canonicalHost(row.domain);
  const path = typeof row.path === "string" && row.path.startsWith("/") ? row.path : "/";
  if (!name || !domain) return null;
  const now = Date.now();
  let expires = null;
  if (typeof row.expires === "number" && Number.isFinite(row.expires)) expires = row.expires;
  else if (typeof row.expires === "string") {
    const at = Date.parse(row.expires);
    if (!Number.isNaN(at)) expires = at;
  }
  // A hand-edited (or older) jar may hold an expiry nobody should trust: cap it
  // at the same 400-day horizon the parser uses instead of exploding later.
  if (expires !== null) expires = Math.min(expires, now + MAX_COOKIE_LIFETIME_MS);
  return {
    name,
    value: typeof row.value === "string" ? row.value : "",
    domain,
    path,
    hostOnly: row.hostOnly === true,
    secure: row.secure === true,
    httpOnly: row.httpOnly === true,
    sameSite: normalizeSameSite(row.sameSite),
    expires,
    creation: timestamp(row.creation, now),
    lastAccess: timestamp(row.lastAccess, now),
  };
}

/**
 * Create a cookie jar.
 *
 * @param {object} [options]
 * @param {string} [options.filePath] JSON file used when persistence is on; ignored otherwise.
 * @param {boolean} [options.persistent] Keep the jar in `filePath` and reload it on start.
 *   Defaults to true when a `filePath` is given, false otherwise -- an ephemeral
 *   store (tests, `persistentCookies: false`) never touches the disk.
 * @param {{ perDomain?: number, total?: number, bytes?: number }} [options.limits]
 *   Shrink the capacity limits (tests and small hosts); the defaults are the
 *   browser's: 180 per domain, 3000 total, 4096 bytes per name+value.
 * @returns {{
 *   setCookie: (raw: string|string[], context?: { url?: string }) => number,
 *   getCookieHeader: (url: string) => string,
 *   list: () => object[],
 *   clear: () => number,
 *   flush: () => boolean,
 *   persistent: boolean,
 *   filePath: string,
 *   limits: { perDomain: number, total: number, bytes: number }
 * }}
 * @throws {TypeError} when persistence is requested without a file path.
 */
export function createCookieStore(options = {}) {
  const filePath = typeof options.filePath === "string" ? options.filePath.trim() : "";
  const persistent = options.persistent === undefined ? filePath !== "" : options.persistent === true;
  if (persistent && !filePath) throw new TypeError("createCookieStore: persistent cookies need a filePath");

  /** @type {Map<string, object>} */
  const jar = new Map();
  let dirty = false;
  let tmpSeq = 0;
  /** @type {ReturnType<typeof setTimeout>|null} */
  let flushTimer = null;
  // Tests and small hosts can shrink the caps; the defaults are the browser's.
  const limits = {
    perDomain: Math.max(1, Number(options.limits?.perDomain) || MAX_COOKIES_PER_DOMAIN),
    total: Math.max(1, Number(options.limits?.total) || MAX_COOKIES_TOTAL),
    bytes: Math.max(1, Number(options.limits?.bytes) || MAX_COOKIE_BYTES),
  };

  /**
   * Domain index. A request only looks at the cookies of its own host and its
   * parent domains instead of scanning the whole jar (up to 3000 rows) on every
   * proxied request.
   * @type {Map<string, Set<string>>}
   */
  const byDomain = new Map();
  /** Store a cookie and index it by domain. */
  const put = (key, cookie) => {
    const previous = jar.get(key);
    if (previous && previous.domain !== cookie.domain) drop(previous);
    jar.set(key, cookie);
    let keys = byDomain.get(cookie.domain);
    if (!keys) byDomain.set(cookie.domain, (keys = new Set()));
    keys.add(key);
  };
  /** Remove one cookie (key or cookie object) and its index entry. */
  const drop = (keyOrCookie) => {
    const key = typeof keyOrCookie === "string" ? keyOrCookie : cookieKey(keyOrCookie.name, keyOrCookie.domain, keyOrCookie.path);
    const cookie = jar.get(key);
    if (!cookie) return false;
    jar.delete(key);
    const keys = byDomain.get(cookie.domain);
    if (keys) {
      keys.delete(key);
      if (!keys.size) byDomain.delete(cookie.domain);
    }
    return true;
  };

  /** Drop everything the clock has already expired, so nothing dead is written. */
  const pruneExpired = () => {
    const now = Date.now();
    for (const [key, cookie] of jar) {
      if (cookie.expires !== null && cookie.expires <= now) drop(key);
    }
  };

  /**
   * Coalesce writes: one login response can carry a dozen Set-Cookie lines and
   * every redirect hop its own. The timer is unref'd so it never keeps the host
   * process alive; `flush()` always writes synchronously.
   * @param {number} [delayMs]
   */
  const scheduleFlush = (delayMs = FLUSH_DEBOUNCE_MS) => {
    if (!persistent || flushTimer !== null) return;
    flushTimer = setTimeout(() => {
      flushTimer = null;
      flush();
    }, delayMs);
    if (typeof flushTimer.unref === "function") flushTimer.unref();
  };

  /**
   * Keep one target (or a hostile one) from filling the jar: the oldest
   * lastAccess goes first, per domain and then globally.
   * @param {string} domain
   */
  const enforceLimits = (domain) => {
    const oldest = (only) => {
      let key = null;
      let seen = null;
      for (const [candidate, cookie] of jar) {
        if (only && !only(cookie)) continue;
        if (!seen || cookie.lastAccess < seen.lastAccess) {
          key = candidate;
          seen = cookie;
        }
      }
      return key;
    };
    let removed = 0;
    let inDomain = 0;
    for (const cookie of jar.values()) if (cookie.domain === domain) inDomain += 1;
    while (inDomain > limits.perDomain) {
      const key = oldest((cookie) => cookie.domain === domain);
      if (!key) break;
      drop(key);
      removed += 1;
      inDomain -= 1;
    }
    while (jar.size > limits.total) {
      const key = oldest(null);
      if (!key) break;
      drop(key);
      removed += 1;
    }
    // An evicted cookie must not come back from the file on the next start.
    if (removed > 0) {
      dirty = true;
      scheduleFlush();
    }
  };

  /** Load the jar from disk; a missing, corrupt or foreign file reads as empty. */
  const load = () => {
    if (!persistent) return;
    let raw;
    try {
      if (!existsSync(filePath)) return;
      raw = JSON.parse(readFileSync(filePath, "utf8"));
    } catch {
      return;
    }
    if (!raw || raw.version !== COOKIE_FILE_VERSION || !Array.isArray(raw.cookies)) return;
    const now = Date.now();
    for (const row of raw.cookies) {
      const cookie = storedCookie(row);
      if (!cookie) continue;
      // Expired while the host was down: it is not a session any more.
      if (cookie.expires !== null && cookie.expires <= now) continue;
      put(cookieKey(cookie.name, cookie.domain, cookie.path), cookie);
    }
    // A hand-edited jar must not be able to blow memory: trim to the global cap.
    if (jar.size > limits.total) {
      const sorted = [...jar.values()].sort((a, b) => a.lastAccess - b.lastAccess);
      for (const cookie of sorted.slice(0, sorted.length - limits.total)) {
        drop(cookie);
      }
    }
  };

  /**
   * Apply one Set-Cookie line that a response to `url` returned.
   * @param {string} line
   * @param {URL} url
   * @returns {boolean} true when the jar changed
   */
  const applyOne = (line, url) => {
    const parsed = parseSetCookie(line);
    if (!parsed) return false;
    const { name, value, attrs } = parsed;
    const host = canonicalHost(url.hostname);
    if (!host) return false;

    // A Secure cookie may only be *set* over a secure transport, loopback
    // included -- the same rule browsers apply, and the reason a plain-http page
    // cannot pin a Secure cookie on the target.
    if ("secure" in attrs && url.protocol !== "https:" && !isLoopback(host)) return false;

    // One cookie cannot carry more than 4096 bytes of name+value.
    if (Buffer.byteLength(name, "utf8") + Buffer.byteLength(value, "utf8") > limits.bytes) return false;

    // Prefix rules (§4.1.3) come first: such a cookie is either exactly right
    // or dropped, so a downgraded copy can never be stored.
    if (name.startsWith("__Host-") && (!("secure" in attrs) || attrs.path !== "/" || "domain" in attrs)) return false;
    if (name.startsWith("__Secure-") && !("secure" in attrs)) return false;

    let domain = host;
    let hostOnly = true;
    if ("domain" in attrs) {
      const attrDomain = canonicalHost(String(attrs.domain).replace(/^\./, ""));
      if (!attrDomain) return false;
      // A Domain that does not domain-match the response host is not ours.
      if (attrDomain !== host && !domainMatches(host, attrDomain)) return false;
      // ... and neither is a public suffix (co.uk, github.io, a bare "com"): a
      // site may only scope a cookie to a domain it actually belongs to.
      if (isPublicSuffix(attrDomain, host)) return false;
      domain = attrDomain;
      hostOnly = false;
    }
    const rawPath = typeof attrs.path === "string" ? attrs.path : "";
    const path = rawPath.startsWith("/") ? rawPath : defaultPath(url.pathname);

    const now = Date.now();
    let expires = null;
    // Max-Age wins over Expires whenever both are present (§5.3 step 3).
    const maxAge = typeof attrs["max-age"] === "string" ? attrs["max-age"].trim() : "";
    if (/^-?\d+$/.test(maxAge)) {
      const seconds = Number(maxAge);
      // A hostile Max-Age (999999999999999999999) must degrade to "400 days",
      // not to a date that throws on the way to disk.
      if (Number.isFinite(seconds)) expires = seconds <= 0 ? 0 : now + Math.min(seconds * 1000, MAX_COOKIE_LIFETIME_MS);
    } else if (attrs.expires) {
      const at = Date.parse(attrs.expires);
      if (!Number.isNaN(at)) expires = Math.min(at, now + MAX_COOKIE_LIFETIME_MS);
    }

    const key = cookieKey(name, domain, path);
    // An empty value or a past expiry is how a server says "forget this cookie".
    if (value === "" || (expires !== null && expires <= now)) {
      const had = drop(key);
      if (had) {
        dirty = true;
        // A logout must reach the disk promptly: a crash right after it would
        // otherwise resurrect the session from a jar file that still lists it.
        scheduleFlush();
      }
      return had;
    }
    const previous = jar.get(key);
    put(key, {
      name,
      value,
      domain,
      path,
      hostOnly,
      secure: "secure" in attrs,
      httpOnly: "httponly" in attrs,
      sameSite: normalizeSameSite(attrs.samesite),
      expires,
      // Re-setting a cookie keeps its creation order: it still sorts by how
      // long the browser has known it, which is what RFC 6265 §5.4 asks for.
      creation: previous ? previous.creation : now,
      lastAccess: now,
    });
    dirty = true;
    enforceLimits(domain);
    scheduleFlush();
    return true;
  };

  /**
   * Apply the Set-Cookie value(s) of a response to `url`.
   * @param {string|string[]} raw
   * @param {{ url?: string }} [context] URL of the response that sent the header;
   *   its host and path are the defaults for Domain and Path.
   * @returns {number} how many lines changed the jar (stored, refreshed or deleted)
   */
  const setCookie = (raw, context = {}) => {
    let url;
    try {
      url = new URL(String(context.url || ""));
    } catch {
      return 0;
    }
    let applied = 0;
    for (const line of [].concat(raw)) if (applyOne(line, url)) applied += 1;
    return applied;
  };

  /**
   * Cookie header for one request URL: every cookie that matches that host,
   * path and transport, longest path first, then oldest first (§5.4).
   * @param {string} url
   * @returns {string} empty when nothing matches
   */
  const getCookieHeader = (url) => {
    let target;
    try {
      target = new URL(String(url || ""));
    } catch {
      return "";
    }
    const host = canonicalHost(target.hostname);
    if (!host) return "";
    const requestPath = target.pathname || "/";
    const secureRequest = target.protocol === "https:" || isLoopback(host);
    const now = Date.now();
    const picked = [];
    // Visit only the host itself and its parent domains: a jar with thousands of
    // cookies for other sites no longer costs a full scan per request.
    const seen = new Set();
    for (let candidate = host; candidate; ) {
      const keys = byDomain.get(candidate);
      if (keys) {
        for (const key of keys) {
          if (seen.has(key)) continue;
          seen.add(key);
          const cookie = jar.get(key);
          if (!cookie) continue;
          // Expired rows are pruned here without marking the jar dirty: they are
          // also swept before every write and skipped on load, so a read never
          // schedules a write.
          if (cookie.expires !== null && cookie.expires <= now) {
            drop(key);
            continue;
          }
          if (!(cookie.hostOnly ? host === cookie.domain : domainMatches(host, cookie.domain))) continue;
          if (!pathMatches(requestPath, cookie.path)) continue;
          if (cookie.secure && !secureRequest) continue;
          cookie.lastAccess = now;
          picked.push(cookie);
        }
      }
      const dot = candidate.indexOf(".");
      if (dot < 0) break;
      candidate = candidate.slice(dot + 1);
    }
    if (!picked.length) return "";
    picked.sort((a, b) => b.path.length - a.path.length || a.creation - b.creation);
    return picked.map((cookie) => `${cookie.name}=${cookie.value}`).join("; ");
  };

  /**
   * Snapshot of the live cookies, expired ones excluded. HttpOnly is reported
   * as a flag: the proxy still sends such a cookie upstream (that is the whole
   * point of HttpOnly -- the target's server gets it, page JS does not).
   * @returns {object[]}
   */
  const list = () => {
    const now = Date.now();
    return [...jar.values()]
      .filter((cookie) => cookie.expires === null || cookie.expires > now)
      .sort((a, b) => a.domain.localeCompare(b.domain) || a.path.localeCompare(b.path) || a.name.localeCompare(b.name))
      .map(publicCookie);
  };

  /**
   * Drop every cookie. The deletion reaches the disk on the next flush().
   * @returns {number} how many cookies were removed
   */
  const clear = () => {
    const removed = jar.size;
    jar.clear();
    byDomain.clear();
    if (removed) {
      dirty = true;
      scheduleFlush();
    }
    return removed;
  };

  /**
   * Write the jar to `filePath` when something changed. The file is versioned
   * and replaced atomically (temp file + rename), so a crash mid-write cannot
   * leave half a jar behind. A failure returns false instead of throwing: a
   * read-only home directory must not break the page the user is browsing.
   * @returns {boolean} true when the file was written
   */
  const flush = () => {
    if (flushTimer !== null) {
      clearTimeout(flushTimer);
      flushTimer = null;
    }
    if (!persistent || !dirty) return false;
    tmpSeq += 1;
    const tmp = `${filePath}.${process.pid}.${tmpSeq}.tmp`;
    const dir = dirname(filePath);
    try {
      // Nothing dead goes back to disk, whoever wrote the row.
      pruneExpired();
      // 0700 on the way in and 0600 on the file: the jar holds live sessions,
      // so it must not be world-readable on a shared machine.
      const fresh = !existsSync(dir);
      mkdirSync(dir, { recursive: true, mode: DIR_MODE });
      if (fresh) {
        try { chmodSync(dir, DIR_MODE); } catch {}
      }
      const rows = [...jar.values()].map(publicCookie);
      const body = JSON.stringify({ version: COOKIE_FILE_VERSION, savedAt: new Date().toISOString(), cookies: rows }, null, 2);
      writeFileSync(tmp, `${body}\n`, { encoding: "utf8", mode: FILE_MODE });
      try { chmodSync(tmp, FILE_MODE); } catch {}
      renameSync(tmp, filePath);
      // rename keeps the temp file's mode, but an umask (or a jar that already
      // existed with a wider mode) must not win: re-assert 0600 on the target.
      try { chmodSync(filePath, FILE_MODE); } catch {}
      dirty = false;
      return true;
    } catch {
      try {
        rmSync(tmp, { force: true });
      } catch {}
      return false;
    }
  };

  load();
  return { setCookie, getCookieHeader, list, clear, flush, persistent, filePath, limits };
}

/**
 * Delete a jar file, plus any temp file a crashed flush left behind. Used when
 * persistence is turned off: the sessions it held must not stay on disk where
 * nothing manages them any more.
 * @param {string} filePath
 * @returns {boolean} true when no jar file remains
 */
export function removeCookieStoreFile(filePath) {
  const target = typeof filePath === "string" ? filePath.trim() : "";
  if (!target) return false;
  const dir = dirname(target);
  const base = basename(target);
  try {
    rmSync(target, { force: true });
  } catch {
    return false;
  }
  try {
    for (const name of readdirSync(dir)) {
      if (name === base || !name.startsWith(`${base}.`) || !name.endsWith(".tmp")) continue;
      rmSync(join(dir, name), { force: true });
    }
  } catch {}
  return !existsSync(target);
}
