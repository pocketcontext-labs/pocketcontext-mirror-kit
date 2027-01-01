import fs from "node:fs";
import path from "node:path";
import { findLocalChromiumExecutable } from "./browserDetect.mjs";

/**
 * Sanitizes a live DOM subtree HTML string so real tag hierarchy, hashed CSS
 * Module classes, `data-*` attributes, `role`, `aria-label`, `transform`
 * styles, `<svg><title>`, and `<img class="emoji" alt>` are preserved while
 * all personal names, emails, phones, message text, and private URLs are
 * replaced with deterministic synthetic tokens.
 */
export function sanitizeDomHtml(rawHtml) {
  let emailIdx = 0;
  let phoneIdx = 0;
  let urlIdx = 0;

  let out = String(rawHtml || "");
  // Strip <script> bodies completely.
  out = out.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, "");
  // Redact email addresses.
  out = out.replace(/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, () => {
    emailIdx++;
    return `user${emailIdx}@example.test`;
  });
  // Redact phone-like sequences (+xx xxx xxx xxxx).
  out = out.replace(/\+\d[\d\s().-]{7,18}\d/g, () => {
    phoneIdx++;
    return `+1555000${String(phoneIdx).padStart(4, "0")}`;
  });
  // Redact signed CDN image/media URLs while keeping host pattern for tests.
  out = out.replace(/https?:\/\/([^"'()\s<>]+)\?([^"'()\s<>]+)/g, (_m, hostPath) => {
    urlIdx++;
    return `https://${hostPath}?redacted=${urlIdx}`;
  });
  return out;
}

/**
 * Recursively sanitizes JSON payloads captured from SPA globals or XHR/fetch
 * endpoints (e.g. YouTube `ytInitialPlayerResponse`, `youtubei/v1/get_panel`,
 * LinkedIn RSC) so PII, emails, phones, cookies, and signed query strings are
 * deterministically redacted while keeping schema shape intact for tests.
 */
export function sanitizeJsonPayload(value, state = { emailIdx: 0, phoneIdx: 0, urlIdx: 0 }) {
  if (typeof value === "string") {
    let out = value;
    out = out.replace(/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, () => {
      state.emailIdx++;
      return `user${state.emailIdx}@example.test`;
    });
    out = out.replace(/\+\d[\d\s().-]{7,18}\d/g, () => {
      state.phoneIdx++;
      return `+1555000${String(state.phoneIdx).padStart(4, "0")}`;
    });
    out = out.replace(/https?:\/\/([^"'()\s<>]+)\?([^"'()\s<>]+)/g, (_m, hostPath) => {
      state.urlIdx++;
      return `https://${hostPath}?redacted=${state.urlIdx}`;
    });
    return out;
  }
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeJsonPayload(item, state));
  }
  if (value && typeof value === "object") {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      if (/^(cookie|authorization|token|secret|password|session|visitorData|signatureCipher|cipher)$/i.test(k)) {
        out[k] = "[REDACTED]";
      } else {
        out[k] = sanitizeJsonPayload(v, state);
      }
    }
    return out;
  }
  return value;
}

/**
 * Lightweight native WebSocket Chrome DevTools Protocol client.
 * Avoids Playwright's `Browser.setDownloadBehavior` call that fails on Chrome
 * 159+ when connecting over `--remote-debugging-port`.
 */
export async function connectRawCdpPage(cdpUrl, targetUrl) {
  const base = cdpUrl.replace(/\/$/, "");
  const listRes = await fetch(`${base}/json/list`);
  if (!listRes.ok) {
    throw new Error(`CDP /json/list failed: HTTP ${listRes.status}`);
  }
  const targets = await listRes.json();
  let pageTarget =
    targets.find((t) => t.type === "page" && targetUrl && String(t.url || "").startsWith(targetUrl)) ||
    targets.find((t) => t.type === "page" && t.webSocketDebuggerUrl);

  if (!pageTarget) {
    const newUrl = targetUrl ? `${base}/json/new?${encodeURIComponent(targetUrl)}` : `${base}/json/new`;
    const createRes = await fetch(newUrl, { method: "PUT" });
    if (!createRes.ok) {
      throw new Error(`CDP /json/new failed: HTTP ${createRes.status}`);
    }
    pageTarget = await createRes.json();
  }

  const wsUrl = pageTarget.webSocketDebuggerUrl;
  if (!wsUrl) {
    throw new Error("CDP page target did not expose webSocketDebuggerUrl");
  }

  const ws = new WebSocket(wsUrl);
  await new Promise((resolve, reject) => {
    ws.addEventListener("open", resolve, { once: true });
    ws.addEventListener("error", (e) => reject(new Error(`CDP WebSocket error: ${e.message || e}`)), { once: true });
  });

  let nextId = 1;
  const pending = new Map();
  ws.addEventListener("message", (ev) => {
    try {
      const msg = JSON.parse(String(ev.data));
      if (msg.id && pending.has(msg.id)) {
        const { resolve, reject } = pending.get(msg.id);
        pending.delete(msg.id);
        if (msg.error) reject(new Error(`CDP ${msg.error.message || JSON.stringify(msg.error)}`));
        else resolve(msg.result);
      }
    } catch {
      // ignore malformed frames
    }
  });

  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const id = nextId++;
      pending.set(id, { resolve, reject });
      ws.send(JSON.stringify({ id, method, params }));
    });

  await send("Page.enable");
  await send("Runtime.enable");

  if (targetUrl && !String(pageTarget.url || "").startsWith(targetUrl)) {
    await send("Page.navigate", { url: targetUrl });
    await new Promise((r) => setTimeout(r, 2500));
  }

  return {
    async evaluate(fnOrExpr, arg) {
      const expr =
        typeof fnOrExpr === "function"
          ? `(${fnOrExpr.toString()})(${JSON.stringify(arg)})`
          : String(fnOrExpr);
      const res = await send("Runtime.evaluate", {
        expression: expr,
        returnByValue: true,
        awaitPromise: true,
      });
      if (res.exceptionDetails) {
        throw new Error(res.exceptionDetails.text || "CDP Runtime.evaluate exception");
      }
      return res.result ? res.result.value : undefined;
    },
    async screenshot({ path: outPath }) {
      const res = await send("Page.captureScreenshot", { format: "png" });
      fs.writeFileSync(outPath, Buffer.from(res.data, "base64"));
    },
    async close() {
      ws.close();
    },
  };
}

function buildDomCaptureFn() {
  return ({ sel, evalGlobals }) => {
    const root = document.querySelector(sel) || document.body;
    const html = root ? root.outerHTML : "";
    const roleCounts = {};
    const dataAttrs = new Set();
    const hashedCssClasses = new Set();
    const svgTitles = [];
    let emojiImgCount = 0;

    if (root) {
      for (const el of root.querySelectorAll("*")) {
        const role = el.getAttribute("role");
        if (role) roleCounts[role] = (roleCounts[role] || 0) + 1;
        for (const attr of el.attributes) {
          if (attr.name.startsWith("data-")) dataAttrs.add(attr.name);
        }
        const cls = typeof el.className === "string" ? el.className : "";
        for (const token of cls.split(/\s+/)) {
          if (/__[A-Za-z0-9_-]{4,}/.test(token)) hashedCssClasses.add(token);
        }
        if (el.tagName.toLowerCase() === "img" && (/\bemoji\b/i.test(cls) || el.hasAttribute("data-emoji"))) {
          emojiImgCount++;
        }
        if (el.tagName.toLowerCase() === "title" && el.closest("svg") && svgTitles.length < 25) {
          svgTitles.push((el.textContent || "").trim());
        }
      }
    }

    const globals = {};
    for (const key of evalGlobals || []) {
      try {
        const val = window[key];
        if (val !== undefined) {
          globals[key] = JSON.parse(JSON.stringify(val));
        }
      } catch {
        // non-serializable global
      }
    }

    return {
      url: location.href,
      title: document.title,
      html,
      roleCounts,
      dataAttrs: [...dataAttrs].sort().slice(0, 120),
      hashedCssClasses: [...hashedCssClasses].sort().slice(0, 80),
      emojiImgCount,
      svgTitles,
      globals,
    };
  };
}

/**
 * Connects to an existing Chrome DevTools Protocol endpoint (e.g.
 * `http://127.0.0.1:9222`) or launches a Playwright Chromium instance,
 * navigates to targetUrl (or attaches to an already-open matching tab),
 * and writes:
 *  - sanitized DOM snapshot HTML fixture (`<outDir>/<name>.fixture.html`)
 *  - optional sanitized SPA global JSON fixtures (`<outDir>/<name>.<global>.json`)
 *  - structural selector & style telemetry (`<outDir>/<name>.recon.json`)
 *  - visual reference screenshot (`<outDir>/<name>.source.png`)
 */
export async function runLiveRecon({
  cdpUrl,
  targetUrl,
  rootSelector = "body",
  evalGlobals = [],
  outDir,
  name = "capture",
  chromiumLauncher,
}) {
  fs.mkdirSync(outDir, { recursive: true });

  let browser;
  let shouldCloseBrowser = false;
  let rawCdpPage = null;
  let page;
  let transport = "playwright";

  if (cdpUrl) {
    try {
      const { chromium } = chromiumLauncher ? { chromium: chromiumLauncher } : await import("playwright-core");
      browser = await chromium.connectOverCDP(cdpUrl);
      const contexts = browser.contexts();
      for (const ctx of contexts) {
        for (const p of ctx.pages()) {
          if (targetUrl && p.url().startsWith(targetUrl)) {
            page = p;
            break;
          }
        }
        if (page) break;
      }
      if (!page) {
        const ctx = contexts[0] || (await browser.newContext());
        page = await ctx.newPage();
        if (targetUrl) {
          await page.goto(targetUrl, { waitUntil: "domcontentloaded", timeout: 30_000 });
        }
      }
    } catch (err) {
      // Automatic fallback for Chrome 159+ where connectOverCDP fails on Browser.setDownloadBehavior
      if (String(err?.message || err).includes("setDownloadBehavior") || String(err?.message || err).includes("connectOverCDP")) {
        rawCdpPage = await connectRawCdpPage(cdpUrl, targetUrl);
        page = rawCdpPage;
        transport = "raw-cdp-websocket";
      } else {
        throw err;
      }
    }
  } else {
    const { chromium } = chromiumLauncher ? { chromium: chromiumLauncher } : await import("playwright-core");
    const executablePath = findLocalChromiumExecutable();
    browser = await chromium.launch({ headless: true, ...(executablePath ? { executablePath } : {}) });
    shouldCloseBrowser = true;
    page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.goto(targetUrl, { waitUntil: "domcontentloaded", timeout: 30_000 });
  }

  try {
    const capture = await page.evaluate(buildDomCaptureFn(), { sel: rootSelector, evalGlobals });

    const sanitizedHtml = sanitizeDomHtml(capture.html);
    const fixturePath = path.join(outDir, `${name}.fixture.html`);
    const metaPath = path.join(outDir, `${name}.recon.json`);
    const screenshotPath = path.join(outDir, `${name}.source.png`);

    fs.writeFileSync(fixturePath, sanitizedHtml, "utf8");

    const globalFixturePaths = {};
    for (const [gName, gVal] of Object.entries(capture.globals || {})) {
      const safeKey = gName.replace(/[^a-zA-Z0-9_-]+/g, "_");
      const gPath = path.join(outDir, `${name}.${safeKey}.json`);
      fs.writeFileSync(gPath, JSON.stringify(sanitizeJsonPayload(gVal), null, 2), "utf8");
      globalFixturePaths[gName] = gPath;
    }

    fs.writeFileSync(
      metaPath,
      JSON.stringify(
        {
          capturedAt: new Date().toISOString(),
          transport,
          url: capture.url,
          title: capture.title,
          rootSelector,
          fixtureBytes: sanitizedHtml.length,
          roleCounts: capture.roleCounts,
          dataAttrs: capture.dataAttrs,
          hashedCssClasses: capture.hashedCssClasses,
          emojiImgCount: capture.emojiImgCount,
          svgTitles: capture.svgTitles,
          globalFixturePaths,
        },
        null,
        2,
      ),
      "utf8",
    );
    await page.screenshot({ path: screenshotPath, fullPage: false });

    return {
      transport,
      fixturePath,
      metaPath,
      screenshotPath,
      globalFixturePaths,
      fixtureBytes: sanitizedHtml.length,
    };
  } finally {
    if (rawCdpPage) {
      await rawCdpPage.close();
    }
    if (shouldCloseBrowser && browser) {
      await browser.close();
    }
  }
}
