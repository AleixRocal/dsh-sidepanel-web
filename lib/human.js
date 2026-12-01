/**
 * Human mode for the CDP carrier.
 *
 * The panel drives a Chromium it starts itself. A plain headless start is the
 * loudest possible "I am a robot": the UA string says HeadlessChrome, there are
 * no client hints, navigator.webdriver is true and the language/time zone are
 * whatever the host happens to have. Sites that fingerprint automation
 * (Cloudflare, Google, banks) then refuse the login before the user can even
 * type the password.
 *
 * This module is the single source of truth for that disguise. It is pure — no
 * imports, no I/O, no third-party packages — so the launcher (Chrome command
 * line) and the service (CDP overrides) build every value from the same place
 * and cannot drift apart.
 *
 * Two layers, applied in this order:
 *
 *   1. humanArgs() — the command line: never --enable-automation, an explicit
 *      --lang, --disable-blink-features=AutomationControlled, and no
 *      --headless / --no-startup-window when the user wants a visible window.
 *   2. applyHumanProfile() — per CDP session and before the first navigation:
 *      Network.setUserAgentOverride (userAgent + acceptLanguage + platform +
 *      matching userAgentMetadata), Emulation.setLocaleOverride,
 *      Emulation.setTimezoneOverride and a navigator.webdriver === false patch
 *      for the current document and every new one. The script identifier is
 *      returned so the service can remove the patch before reinstalling it.
 *
 * Everything a page can compare against another value is derived from one input:
 * a custom UA decides its own Chrome version, platform and client hints; an
 * external browser (not launched by the plugin) keeps its own platform and
 * metadata instead of being overwritten with the host's.
 */

/** Fallback major used only when Chrome's own version cannot be read yet. */
export const FALLBACK_VERSION = "142.0.0.0";

/** Locale used when the host locale cannot be read. */
export const FALLBACK_LOCALE = "en-US";

/**
 * Per-platform values that must agree with each other: the UA string, the
 * navigator.platform value, and the client hints a real Chrome on that platform
 * advertises. Mixing platforms is itself a fingerprint.
 */
const PLATFORM_PROFILES = {
  win32: {
    uaPlatform: "Windows NT 10.0; Win64; x64",
    navigatorPlatform: "Win32",
    hintsPlatform: "Windows",
    platformVersion: "15.0.0",
    architecture: "x86",
    bitness: "64",
    mobile: false,
    wow64: false
  },
  darwin: {
    uaPlatform: "Macintosh; Intel Mac OS X 10_15_7",
    navigatorPlatform: "MacIntel",
    hintsPlatform: "macOS",
    platformVersion: "15.1.0",
    architecture: "x86",
    bitness: "64",
    mobile: false,
    wow64: false
  },
  linux: {
    uaPlatform: "X11; Linux x86_64",
    navigatorPlatform: "Linux x86_64",
    hintsPlatform: "Linux",
    platformVersion: "6.5.0",
    architecture: "x86",
    bitness: "64",
    mobile: false,
    wow64: false
  },
  android: {
    uaPlatform: "Linux; Android 14; Pixel 7",
    navigatorPlatform: "Linux armv8l",
    hintsPlatform: "Android",
    platformVersion: "14.0.0",
    architecture: "",
    bitness: "",
    mobile: true,
    wow64: false
  }
};

/**
 * Flags that must never reach a human-mode command line. --enable-automation is
 * the one that makes navigator.webdriver true; the headless pair contradicts a
 * visible window. Anything the caller passes through extraArgs is filtered
 * instead of trusted, so an old config cannot quietly reintroduce them.
 */
const FORBIDDEN_FLAGS = ["--enable-automation"];

/**
 * navigator.webdriver patch, installed in every document.
 *
 * Two deliberate details:
 *   - It is conditional. --disable-blink-features=AutomationControlled already
 *     leaves navigator.webdriver false on a normal Chrome, and touching a clean
 *     navigator would itself be a difference a page can detect.
 *   - It redefines the property only where Chrome defines it (Navigator.prototype)
 *     and with the native shape: an accessor, configurable, enumerable, and no
 *     setter. An own property on the navigator object would be visible to
 *     Object.getOwnPropertyDescriptor(navigator, "webdriver").
 */
export const WEBDRIVER_PATCH = `(() => {
  try {
    if (navigator.webdriver !== true) return true;
    Object.defineProperty(Navigator.prototype, "webdriver", {
      get: function () { return false; },
      configurable: true,
      enumerable: true
    });
  } catch (error) {}
  return true;
})()`;

/** Normalize a platform argument (process.platform, "windows", "mac"…) to a key. */
function platformKey(platform) {
  const raw = String(platform || "").trim().toLowerCase();
  const host = process.platform;
  const fallback = host === "win32" ? "win32" : host === "darwin" ? "darwin" : "linux";
  if (!raw) return fallback;
  if (raw === "win32" || raw === "windows" || raw === "win") return "win32";
  if (raw === "darwin" || raw === "mac" || raw === "macos" || raw === "macintel") return "darwin";
  if (raw === "android") return "android";
  if (raw === "linux" || raw === "x11") return "linux";
  return fallback;
}

/** Chrome version strings can be "142", "142.0.7339.80" or "Chrome/142.0.7339.80". */
function versionParts(version) {
  const match = String(version || "").match(/(\d+)(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?/);
  if (!match) return null;
  const [, major, build = "0", patch = "0", revision = "0"] = match;
  return { major: String(Number(major)), full: `${Number(major)}.${Number(build)}.${Number(patch)}.${Number(revision)}` };
}

/**
 * Split a Chrome version into the major the UA advertises and the four-part
 * version (major.build.patch.revision, missing parts zero-filled) that
 * fullVersion / fullVersionList require.
 */
function resolveVersion(version) {
  return versionParts(version) || versionParts(FALLBACK_VERSION);
}

/** Locale tags we accept from settings; anything malformed falls back. */
export function normalizeLocale(locale, fallback = FALLBACK_LOCALE) {
  const raw = String(locale || "").trim().replace(/_/g, "-");
  if (!raw) return fallback;
  if (!/^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*$/.test(raw)) return fallback;
  const [language, ...rest] = raw.split("-");
  return [language.toLowerCase(), ...rest.map((part) => (part.length === 2 ? part.toUpperCase() : part))].join("-");
}

/** The host's own UI language, normalized ("es-ES", "en-US"…). */
export function hostLocale() {
  try {
    return normalizeLocale(Intl.DateTimeFormat().resolvedOptions().locale);
  } catch {
    return FALLBACK_LOCALE;
  }
}

/**
 * Default locale: the host's, not a hard-coded "en-US". A browser whose
 * navigator.language disagrees with the machine's language is itself a signal,
 * and the panel copy already promises "empty = follow the system language".
 */
export const DEFAULT_LOCALE = hostLocale();

/**
 * Accept-Language that matches the locale a human on that machine would send:
 * "ca-ES" → "ca-ES,ca", "en-US" → "en-US,en". No explicit q-values on purpose —
 * Chrome appends ";q=0.9" to every entry that arrives without one, so sending
 * them ourselves would put "ca-ES,ca;q=0.9;q=0.9" on the wire.
 */
export function acceptLanguageFor(locale = DEFAULT_LOCALE) {
  const tag = normalizeLocale(locale);
  const base = tag.split("-")[0];
  return base && tag !== base ? `${tag},${base}` : tag;
}

/**
 * Drop the automation marker from any UA string. `--headless=new` reports
 * "HeadlessChrome" in navigator.userAgent; a page that sees it has already
 * decided you are a bot, no matter what the rest of the fingerprint says.
 */
export function sanitizeUserAgent(userAgent) {
  const value = typeof userAgent === "string" ? userAgent.trim() : "";
  if (!value) return "";
  return value
    .replace(/HeadlessChrome\//g, "Chrome/")
    .replace(/;\s*HeadlessChrome/g, "")
    .replace(/HeadlessChrome/g, "Chrome");
}

/**
 * What a UA string says about itself. Used to keep a custom UA coherent: its
 * Chrome version and its platform drive the client hints, and a UA that is not
 * a Chrome UA (iPad/iPhone Safari) gets no hints at all instead of Chrome's.
 */
export function userAgentFacts(userAgent) {
  const value = sanitizeUserAgent(userAgent);
  const chrome = value.match(/Chrome\/([\d.]+)/);
  const android = value.match(/Android\s+([\d.]+)/);
  const model = value.match(/Android\s+[\d.]+;\s*([^;)]+?)\)/);
  const platform = /Windows NT/.test(value)
    ? "win32"
    : /Android/.test(value)
      ? "android"
      : /Macintosh|iPhone|iPad|iPod/.test(value)
        ? "darwin"
        : /X11|Linux/.test(value)
          ? "linux"
          : "";
  return {
    chrome: !!chrome,
    version: chrome ? chrome[1] : "",
    platform,
    mobile: /Mobile|iPhone|iPod|Android/.test(value),
    model: model ? model[1].trim() : "",
    androidVersion: android ? android[1] : ""
  };
}

/**
 * User agent for a Chrome version on a platform. Only the major version is
 * visible in the UA (Chrome freezes the rest to 0.0.0), so the string stays
 * plausible even when the exact build is unknown.
 */
export function uaFor(version, platform = process.platform) {
  const { major } = resolveVersion(version);
  const profile = PLATFORM_PROFILES[platformKey(platform)];
  return `Mozilla/5.0 (${profile.uaPlatform}) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${major}.0.0.0 Safari/537.36`;
}

/**
 * userAgentMetadata (the client hints in sec-ch-ua). Shape follows the CDP
 * UserAgentMetadata type: brands and fullVersionList carry the same GREASE
 * entries a real Chrome sends, and platform/architecture must match the UA
 * string or the page notices the mismatch.
 */
export function clientHintsFor({ version = FALLBACK_VERSION, platform = process.platform } = {}) {
  const profile = PLATFORM_PROFILES[platformKey(platform)];
  const { major, full } = resolveVersion(version);
  return {
    brands: [
      { brand: "Chromium", version: major },
      { brand: "Google Chrome", version: major },
      { brand: "Not?A_Brand", version: "99" }
    ],
    fullVersionList: [
      { brand: "Chromium", version: full },
      { brand: "Google Chrome", version: full },
      { brand: "Not?A_Brand", version: "99.0.0.0" }
    ],
    fullVersion: full,
    platform: profile.hintsPlatform,
    platformVersion: profile.platformVersion,
    architecture: profile.architecture,
    model: "",
    mobile: profile.mobile,
    bitness: profile.bitness,
    wow64: profile.wow64
  };
}

/**
 * Client hints that belong to a given UA string, so a device preset or a custom
 * UA never keeps desktop hints:
 *   - a Chrome UA gets hints derived from its own version/platform (Android
 *     included, with the model and Android version from the string);
 *   - a non-Chrome UA (iPad/iPhone Safari) gets them cleared, because a real
 *     Safari sends no sec-ch-ua and an empty sec-ch-ua is the closest a
 *     Chromium-driven page can come to that.
 */
export function userAgentMetadata(userAgent) {
  const facts = userAgentFacts(userAgent);
  if (!facts.chrome) {
    return {
      brands: [],
      fullVersionList: [],
      fullVersion: "",
      platform: "",
      platformVersion: "",
      architecture: "",
      model: "",
      mobile: facts.mobile,
      bitness: "",
      wow64: false
    };
  }
  const hints = clientHintsFor({ version: facts.version, platform: facts.platform || process.platform });
  const out = { ...hints, mobile: facts.mobile };
  if (facts.model) out.model = facts.model;
  if (facts.androidVersion) out.platformVersion = facts.androidVersion;
  if (facts.platform === "android") {
    out.architecture = "";
    out.bitness = "";
  }
  return out;
}

/** The host's own zone is the least surprising default for a human browser. */
function hostTimezone() {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
}

/** Emulation.setTimezoneOverride rejects unknown ids, so validate before sending. */
function validTimezone(timezone) {
  const raw = String(timezone || "").trim();
  if (!raw) return "";
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: raw });
    return raw;
  } catch {
    return "";
  }
}

/**
 * CLI preset: the complete flag list a human-looking Chrome is started with.
 *
 * `headless: false` is what the panel's «open a visible window» action uses: it
 * keeps the very same --user-data-dir so cookies and logins survive the switch,
 * and it drops --headless / --no-startup-window so a real window appears and the
 * user can solve a captcha or a 2FA prompt by hand.
 */
export function humanArgs({ headless = true, locale = DEFAULT_LOCALE, profileDir = "", extraArgs = [] } = {}) {
  const lang = normalizeLocale(locale);
  const args = [
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-backgrounding-occluded-windows",
    "--disable-renderer-backgrounding",
    "--remote-allow-origins=*",
    "--window-size=1280,900",
    `--lang=${lang}`,
    "--disable-blink-features=AutomationControlled"
  ];
  if (headless) args.push("--headless=new", "--no-startup-window");
  if (profileDir) args.push(`--user-data-dir=${profileDir}`);
  args.push("--remote-debugging-port=0");
  for (const entry of Array.isArray(extraArgs) ? extraArgs : []) {
    const arg = String(entry || "").trim();
    if (!arg) continue;
    const automation = FORBIDDEN_FLAGS.some((flag) => arg === flag || arg.startsWith(`${flag}=`));
    const contradictsVisible = !headless && (arg === "--headless" || arg.startsWith("--headless=") || arg === "--no-startup-window");
    if (automation || contradictsVisible) continue;
    args.push(arg);
  }
  return args;
}

/**
 * Everything the CDP layer needs, already resolved and internally consistent:
 * one locale, one time zone, one UA, and client hints that describe the same
 * build and platform as that UA.
 *
 * Options:
 *   - userAgent: a custom UA from the panel. A Chrome UA decides its own version
 *     and platform (so the hints follow it); a UA that is not a Chrome UA is
 *     rejected — the generated one is used and `uaRejected` says why.
 *   - keepPlatform: the browser was NOT launched by the plugin (external CDP
 *     endpoint). Its real platform, client hints and UA are already correct, so
 *     the UA comes from `realUserAgent` (Browser.getVersion), never from
 *     process.platform: a Windows Chrome driven from a Linux DSH must not end up
 *     with navigator.userAgent saying Linux while navigator.platform and
 *     sec-ch-ua-platform say Windows. A clean UA is left completely alone
 *     (userAgentOverride === ""), a HeadlessChrome one is only renamed.
 *   - realUserAgent: the browser's own UA, straight from Browser.getVersion.
 *   - headless: carried along for reporting only.
 */
export function humanProfileFor({
  version = FALLBACK_VERSION,
  platform = process.platform,
  locale = DEFAULT_LOCALE,
  timezone = "",
  userAgent = "",
  headless = true,
  keepPlatform = false,
  realUserAgent = ""
} = {}) {
  const custom = sanitizeUserAgent(userAgent);
  const facts = custom ? userAgentFacts(custom) : null;
  const accepted = !!facts && facts.chrome;
  const uaRejected = !!custom && !accepted;
  const basePlatform = accepted && facts.platform ? facts.platform : platformKey(platform);
  const baseVersion = resolveVersion(accepted && facts.version ? facts.version : version);
  // An empty setting means "follow the host": normalizeLocale would answer
  // FALLBACK_LOCALE for an explicit empty string, which is not what the panel
  // promises (and a wrong default language is itself a signal).
  const tag = normalizeLocale(locale || DEFAULT_LOCALE);
  const common = {
    locale: tag,
    acceptLanguage: acceptLanguageFor(tag),
    timezone: validTimezone(timezone) || hostTimezone(),
    keepPlatform: !!keepPlatform,
    uaRejected,
    headless: !!headless
  };

  if (keepPlatform) {
    // External browser: the only honest source for the UA is the browser itself.
    // Inventing one from process.platform is worse than doing nothing — a Windows
    // Chrome driven from a Linux DSH would answer "Linux" in navigator.userAgent
    // while navigator.platform and sec-ch-ua-platform answer "Windows".
    const raw = String(realUserAgent || "");
    const real = sanitizeUserAgent(raw);
    const realFacts = real ? userAgentFacts(real) : null;
    const realPlatform = realFacts && realFacts.platform ? realFacts.platform : basePlatform;
    const realVersion = realFacts && realFacts.chrome ? resolveVersion(realFacts.version) : baseVersion;
    return {
      ...common,
      platform: realPlatform,
      version: realVersion.full,
      navigatorPlatform: PLATFORM_PROFILES[realPlatform].navigatorPlatform,
      userAgent: real || uaFor(baseVersion.full, basePlatform),
      // "" means "leave the browser's own UA alone": it carries no automation
      // marker, so overriding it could only make the fingerprint worse.
      userAgentOverride: /HeadlessChrome/.test(raw) ? real : "",
      userAgentMetadata: null
    };
  }

  const generated = uaFor(baseVersion.full, basePlatform);
  return {
    ...common,
    platform: basePlatform,
    version: baseVersion.full,
    navigatorPlatform: PLATFORM_PROFILES[basePlatform].navigatorPlatform,
    userAgent: accepted ? custom : generated,
    userAgentOverride: accepted ? custom : generated,
    userAgentMetadata: accepted ? userAgentMetadata(custom) : clientHintsFor({ version: baseVersion.full, platform: basePlatform })
  };
}

/** A profile object (rather than raw options) as returned by humanProfileFor. */
function isResolvedProfile(opts) {
  return !!(
    opts &&
    typeof opts === "object" &&
    typeof opts.locale === "string" &&
    typeof opts.acceptLanguage === "string" &&
    "userAgentMetadata" in opts
  );
}

/**
 * Install the human profile on one CDP session. Must run before the session's
 * first navigation, otherwise the first request already carries the headless UA
 * and the site has made up its mind.
 *
 * `opts` is either a resolved profile (from humanProfileFor) or the raw options
 * the profile is built from. `opts.removeScriptIds` (identifiers previously
 * returned by this function) are removed first, so reinstalling never stacks
 * two webdriver patches on the same session.
 *
 * Returns { ok, profile, applied, failed, scriptIds, removed }: ok reflects the
 * UA override, the part that cannot be missing; locale, time zone, script and
 * the experimental automation override are best effort because older Chromium
 * builds do not expose them.
 */
export async function applyHumanProfile(cdp, sessionId, opts = {}) {
  const profile = isResolvedProfile(opts) ? opts : humanProfileFor(opts || {});
  const sid = sessionId || undefined;
  const applied = [];
  const failed = [];
  const skipped = [];
  const scriptIds = [];
  const removed = [];
  const step = async (method, params) => {
    try {
      await cdp.send(method, params, sid);
      applied.push(method);
      return true;
    } catch (error) {
      failed.push({ method, error: String((error && error.message) || error || "failed") });
      return false;
    }
  };
  const stale = Array.isArray(opts.removeScriptIds) ? opts.removeScriptIds : [];
  for (const identifier of stale) {
    try {
      await cdp.send("Page.removeScriptToEvaluateOnNewDocument", { identifier }, sid);
      removed.push(identifier);
    } catch (error) {
      failed.push({ method: "Page.removeScriptToEvaluateOnNewDocument", error: String((error && error.message) || error || "failed") });
    }
  }
  // The network override is the one that makes the page's own UA honest.
  // userAgentOverride === "" asks to leave the browser's own UA untouched (an
  // external browser whose UA is already clean): overriding it there would only
  // contradict the platform and client hints that browser really exposes.
  const uaOverride = typeof profile.userAgentOverride === "string" ? profile.userAgentOverride : profile.userAgent;
  const uaParams = { userAgent: uaOverride, acceptLanguage: profile.acceptLanguage };
  if (!profile.keepPlatform) {
    uaParams.platform = profile.navigatorPlatform;
    uaParams.userAgentMetadata = profile.userAgentMetadata;
  }
  let ok = true;
  if (!uaOverride) {
    skipped.push("Network.setUserAgentOverride");
  } else {
    try {
      await cdp.send("Network.setUserAgentOverride", uaParams, sid);
      applied.push("Network.setUserAgentOverride");
    } catch (error) {
      ok = false;
      failed.push({ method: "Network.setUserAgentOverride", error: String((error && error.message) || error || "failed") });
    }
  }
  await step("Emulation.setLocaleOverride", { locale: profile.locale });
  await step("Emulation.setTimezoneOverride", { timezoneId: profile.timezone });
  await step("Page.enable", {});
  try {
    const res = await cdp.send("Page.addScriptToEvaluateOnNewDocument", { source: WEBDRIVER_PATCH }, sid);
    applied.push("Page.addScriptToEvaluateOnNewDocument");
    if (res && res.identifier) scriptIds.push(res.identifier);
  } catch (error) {
    failed.push({ method: "Page.addScriptToEvaluateOnNewDocument", error: String((error && error.message) || error || "failed") });
  }
  // Chrome 129+ knows this one; before that the flag above does the job.
  await step("Emulation.setAutomationOverride", { enabled: false });
  // And for the document that is already loaded (about:blank on a new target).
  await step("Runtime.evaluate", { expression: WEBDRIVER_PATCH, returnByValue: true, awaitPromise: true });
  return { ok, profile, applied, failed, skipped, scriptIds, removed };
}

/** Remove previously installed webdriver patches (human mode turned off). */
export async function removeHumanScripts(cdp, sessionId, scriptIds) {
  const removed = [];
  for (const identifier of Array.isArray(scriptIds) ? scriptIds : []) {
    try {
      await cdp.send("Page.removeScriptToEvaluateOnNewDocument", { identifier }, sessionId || undefined);
      removed.push(identifier);
    } catch {}
  }
  return removed;
}
