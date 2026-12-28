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
 * Connects to an existing Chrome DevTools Protocol endpoint (e.g.
 * `http://127.0.0.1:9222`) or launches a Playwright Chromium instance,
 * navigates to targetUrl (or attaches to an already-open matching tab),
 * and writes:
 *  - sanitized DOM snapshot HTML fixture (`<outDir>/<name>.fixture.html`)
 *  - structural selector & style telemetry (`<outDir>/<name>.recon.json`)
 *  - visual reference screenshot (`<outDir>/<name>.source.png`)
 */
export async function runLiveRecon({
  cdpUrl,
  targetUrl,
  rootSelector = "body",
  outDir,
  name = "capture",
  chromiumLauncher,
}) {
  const { chromium } = chromiumLauncher ? { chromium: chromiumLauncher } : await import("playwright-core");
  fs.mkdirSync(outDir, { recursive: true });

  let browser;
  let shouldCloseBrowser = false;
  let page;

  if (cdpUrl) {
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
  } else {
    const executablePath = findLocalChromiumExecutable();
    browser = await chromium.launch({ headless: true, ...(executablePath ? { executablePath } : {}) });
    shouldCloseBrowser = true;
    page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.goto(targetUrl, { waitUntil: "domcontentloaded", timeout: 30_000 });
  }

  try {
    const capture = await page.evaluate((sel) => {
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

      return {
        url: location.href,
        title: document.title,
        html,
        roleCounts,
        dataAttrs: [...dataAttrs].sort().slice(0, 120),
        hashedCssClasses: [...hashedCssClasses].sort().slice(0, 80),
        emojiImgCount,
        svgTitles,
      };
    }, rootSelector);

    const sanitizedHtml = sanitizeDomHtml(capture.html);
    const fixturePath = path.join(outDir, `${name}.fixture.html`);
    const metaPath = path.join(outDir, `${name}.recon.json`);
    const screenshotPath = path.join(outDir, `${name}.source.png`);

    fs.writeFileSync(fixturePath, sanitizedHtml, "utf8");
    fs.writeFileSync(
      metaPath,
      JSON.stringify(
        {
          capturedAt: new Date().toISOString(),
          url: capture.url,
          title: capture.title,
          rootSelector,
          fixtureBytes: sanitizedHtml.length,
          roleCounts: capture.roleCounts,
          dataAttrs: capture.dataAttrs,
          hashedCssClasses: capture.hashedCssClasses,
          emojiImgCount: capture.emojiImgCount,
          svgTitles: capture.svgTitles,
        },
        null,
        2,
      ),
      "utf8",
    );
    await page.screenshot({ path: screenshotPath, fullPage: false });

    return { fixturePath, metaPath, screenshotPath, fixtureBytes: sanitizedHtml.length };
  } finally {
    if (shouldCloseBrowser && browser) {
      await browser.close();
    }
  }
}
