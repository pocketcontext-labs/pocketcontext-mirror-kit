import fs from "node:fs";
import path from "node:path";
import { findLocalChromiumExecutable } from "./browserDetect.mjs";

/**
 * Automated Playwright UI + CSP + Layout + Browser-History + Visual Parity Oracle.
 *
 * Visits a list of mirror routes (through `dropLocalProxy` or directly) and
 * asserts the invariants discovered across Pulse, Wire, Echo, Mail, and Tape:
 *   1. Zero `console.error` / `pageerror` exceptions.
 *   2. Zero `securitypolicyviolation` events (catches `data:` blocked by Drop CSP).
 *   3. Zero HTTP >= 400 asset/API responses (optional allowlist for fault tests).
 *   4. Zero broken `<img>` elements (`complete && naturalWidth === 0`).
 *   5. Zero leaked raw SVG icon strings (`wds-ic-`, `tail-out ·`) in visible text.
 *   6. Zero document-level horizontal overflow (`scrollWidth > innerWidth + 2`)
 *      and zero Tailwind v4 stripped list markers (`listStyleType === "none"`)
 *      inside `.pc-prose` / `[data-prose]` containers.
 *   7. Optional hash Back/Forward navigation verification.
 *   8. Optional bottom-anchored scroll verification on chat/thread containers.
 *   9. Optional interactive smoke checks (e.g. clicking Generate Ingest Token).
 *  10. Captures desktop screenshots to `outDir` for automated visual self-critique.
 */
export async function runMirrorUiOracle({
  baseUrl,
  routes = ["#/"],
  authBootstrap,
  interactiveChecks,
  outDir,
  checkBackForward = true,
  checkHorizontalOverflow = true,
  checkProseListMarkers = true,
  scrollBottomSelector = null,
  viewport = { width: 1440, height: 900 },
  chromiumLauncher,
}) {
  const { chromium } = chromiumLauncher ? { chromium: chromiumLauncher } : await import("playwright-core");
  if (outDir) fs.mkdirSync(outDir, { recursive: true });

  const executablePath = findLocalChromiumExecutable();
  const browser = await chromium.launch({ headless: true, ...(executablePath ? { executablePath } : {}) });
  const context = await browser.newContext({ viewport });
  const page = await context.newPage();

  const consoleErrors = [];
  const pageErrors = [];
  const cspViolations = [];
  const failedResponses = [];

  page.on("console", (msg) => {
    if (msg.type() === "error") consoleErrors.push(msg.text());
  });
  page.on("pageerror", (err) => {
    pageErrors.push(String(err));
  });
  page.on("response", (res) => {
    if (res.status() >= 400) {
      failedResponses.push({ status: res.status(), url: res.url() });
    }
  });

  await page.addInitScript(() => {
    window.__pcCspViolations = [];
    document.addEventListener("securitypolicyviolation", (e) => {
      window.__pcCspViolations.push({
        directive: e.violatedDirective,
        effectiveDirective: e.effectiveDirective,
        blockedURI: e.blockedURI,
      });
    });
  });

  const routeResults = [];
  const interactiveFailures = [];
  try {
    // Visit root first and run optional auth bootstrap (e.g. localStorage token or login form).
    await page.goto(baseUrl, { waitUntil: "networkidle", timeout: 30_000 });
    if (typeof authBootstrap === "function") {
      await authBootstrap(page);
    }

    for (let i = 0; i < routes.length; i++) {
      const route = routes[i];
      const fullUrl = route.startsWith("http") ? route : `${baseUrl.replace(/\/$/, "")}/${route.replace(/^\//, "")}`;
      await page.goto(fullUrl, { waitUntil: "networkidle", timeout: 30_000 });
      await page.waitForTimeout(300);

      const metrics = await page.evaluate((scrollSel) => {
        const imgs = [...document.querySelectorAll("img")];
        const brokenImgs = imgs
          .filter((img) => img.getAttribute("src") && (!img.complete || img.naturalWidth === 0))
          .map((img) => ({ src: (img.getAttribute("src") || "").slice(0, 80), alt: img.alt || "" }));
        const dataUriImgs = imgs
          .filter((img) => (img.getAttribute("src") || "").startsWith("data:"))
          .map((img) => (img.getAttribute("src") || "").slice(0, 60));

        const bodyText = document.body ? document.body.innerText || "" : "";
        const svgLeakMatches = bodyText.match(/\b(wds-ic-[\w-]+|tail-out\s*·|tail-in\s*·)\b/gi) || [];

        const docOverflowPx = Math.max(0, document.documentElement.scrollWidth - window.innerWidth);
        const strippedProseLists = [];
        for (const list of document.querySelectorAll(".pc-prose ol, .pc-prose ul, [data-prose] ol, [data-prose] ul")) {
          const style = getComputedStyle(list);
          if (style.listStyleType === "none" && list.querySelectorAll("li").length > 0) {
            strippedProseLists.push(list.tagName.toLowerCase());
          }
        }

        let scrollAtBottom = null;
        if (scrollSel) {
          const el = document.querySelector(scrollSel);
          if (el && el.scrollHeight > el.clientHeight + 20) {
            scrollAtBottom = el.scrollHeight - (el.scrollTop + el.clientHeight) <= 64;
          }
        }

        const violations = Array.isArray(window.__pcCspViolations) ? [...window.__pcCspViolations] : [];
        return {
          hash: location.hash,
          title: document.title,
          imgCount: imgs.length,
          brokenImgs,
          dataUriImgs,
          svgLeakMatches,
          docOverflowPx,
          strippedProseLists,
          scrollAtBottom,
          violations,
          textLength: bodyText.trim().length,
        };
      }, scrollBottomSelector);

      for (const v of metrics.violations) {
        cspViolations.push({ route, ...v });
      }

      let screenshotPath = null;
      if (outDir) {
        const safeName = route.replace(/[^a-zA-Z0-9_-]+/g, "_").replace(/^_+|_+$/g, "") || "home";
        screenshotPath = path.join(outDir, `${String(i + 1).padStart(2, "0")}_${safeName}.png`);
        await page.screenshot({ path: screenshotPath, fullPage: false });
      }

      routeResults.push({
        route,
        ...metrics,
        screenshotPath,
      });
    }

    if (typeof interactiveChecks === "function") {
      const checkErrors = await interactiveChecks(page, { baseUrl });
      if (Array.isArray(checkErrors)) {
        interactiveFailures.push(...checkErrors);
      }
    }

    let backForwardOk = true;
    if (checkBackForward && routes.length >= 2) {
      const beforeBack = await page.evaluate(() => location.hash);
      await page.goBack({ waitUntil: "domcontentloaded" });
      await page.waitForTimeout(150);
      const afterBack = await page.evaluate(() => location.hash);
      await page.goForward({ waitUntil: "domcontentloaded" });
      await page.waitForTimeout(150);
      const afterForward = await page.evaluate(() => location.hash);
      backForwardOk = afterBack !== beforeBack && afterForward === beforeBack;
    }

    const failures = [];
    if (consoleErrors.length > 0) failures.push(`console.error (${consoleErrors.length}): ${consoleErrors[0]}`);
    if (pageErrors.length > 0) failures.push(`pageerror (${pageErrors.length}): ${pageErrors[0]}`);
    if (cspViolations.length > 0) failures.push(`CSP violations (${cspViolations.length}): ${JSON.stringify(cspViolations[0])}`);
    if (failedResponses.length > 0) failures.push(`HTTP >=400 (${failedResponses.length}): ${failedResponses[0].status} ${failedResponses[0].url}`);
    for (const r of routeResults) {
      if (r.brokenImgs.length > 0) failures.push(`${r.route}: ${r.brokenImgs.length} broken <img> (naturalWidth=0)`);
      if (r.dataUriImgs.length > 0) failures.push(`${r.route}: ${r.dataUriImgs.length} raw data: URI <img> (blocked by Drop CSP)`);
      if (r.svgLeakMatches.length > 0) failures.push(`${r.route}: leaked SVG icon text: ${r.svgLeakMatches.join(", ")}`);
      if (checkHorizontalOverflow && r.docOverflowPx > 2) {
        failures.push(`${r.route}: horizontal overflow detected (${r.docOverflowPx}px wider than viewport)`);
      }
      if (checkProseListMarkers && r.strippedProseLists.length > 0) {
        failures.push(`${r.route}: Tailwind Preflight stripped list markers inside prose (${r.strippedProseLists.join(", ")})`);
      }
      if (r.scrollAtBottom === false) failures.push(`${r.route}: scroll container not anchored at bottom`);
    }
    failures.push(...interactiveFailures);
    if (!backForwardOk) failures.push("browser Back/Forward did not restore hash route");

    return {
      ok: failures.length === 0,
      failures,
      consoleErrors,
      pageErrors,
      cspViolations,
      failedResponses,
      backForwardOk,
      routes: routeResults,
    };
  } finally {
    await browser.close();
  }
}
