import http from "node:http";

/**
 * Exact Content-Security-Policy header enforced by PocketContext Drop guests
 * (`pocketcontext-core/appserver/reader.go`). Running UI/Playwright checks
 * through this local proxy guarantees `data:` URI regressions (Pulse T31,
 * Echo T8, Wire T9) fail immediately in Loop 1 before any Drop upload.
 */
export const DROP_READER_CSP =
  "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' blob:; media-src 'self' blob:; font-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'";

/**
 * Starts a local Loop 1 Drop-Parity proxy in front of a running PocketContext
 * app backend, plus dev hot-reload (`/dev/build-id`), extension error sink
 * (`/dev/ext-error`), and Drop cold-resume fault injection
 * (`/dev/trigger-cold-resume`) so `retryReadFetch` is verified in Loop 1.
 */
export async function startDropLocalParityProxy({
  upstreamBaseUrl,
  tokenHeader,
  allowedIngestRoutes = [
    { method: "POST", path: "/api/ingest/batch" },
    { method: "GET", path: "/api/ingest/ping" },
    { method: "HEAD", path: "/api/ingest/ping" },
    { method: "GET", path: "/api/ingest/enrichment-queue" },
    { method: "HEAD", path: "/api/ingest/enrichment-queue" },
  ],
  listenPort = 0,
  buildId = String(Date.now()),
  simulateColdResumeCount = 0,
}) {
  const upstream = new URL(upstreamBaseUrl);
  let currentBuildId = buildId;
  let remainingColdResumeFailures = Math.max(0, Number(simulateColdResumeCount) || 0);
  const extensionErrors = [];

  const server = http.createServer(async (req, res) => {
    const reqUrl = new URL(req.url || "/", "http://127.0.0.1");

    // Dev hot-reload & error sink endpoints (Loop 1 only).
    if (reqUrl.pathname === "/dev/build-id" && req.method === "GET") {
      res.writeHead(200, {
        "Content-Type": "application/json",
        "Access-Control-Allow-Origin": "*",
        "Cache-Control": "no-store",
      });
      res.end(JSON.stringify({ buildId: currentBuildId }));
      return;
    }
    if (reqUrl.pathname === "/dev/ext-error" && req.method === "POST") {
      const chunks = [];
      for await (const c of req) chunks.push(c);
      try {
        extensionErrors.push(JSON.parse(Buffer.concat(chunks).toString("utf8")));
      } catch {
        extensionErrors.push({ raw: Buffer.concat(chunks).toString("utf8") });
      }
      res.writeHead(200, { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" });
      res.end(JSON.stringify({ ok: true, count: extensionErrors.length }));
      return;
    }
    if (reqUrl.pathname === "/dev/trigger-cold-resume" && req.method === "POST") {
      const count = Number(reqUrl.searchParams.get("count") || 2);
      remainingColdResumeFailures = Math.max(1, Math.min(10, Number.isFinite(count) ? count : 2));
      res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" });
      res.end(JSON.stringify({ ok: true, remainingColdResumeFailures }));
      return;
    }

    // Optional cold-resume fault injection on API read endpoints to verify
    // `retryReadFetch` recovers without flashing "Failed to fetch".
    if (
      remainingColdResumeFailures > 0 &&
      reqUrl.pathname.startsWith("/api/") &&
      (req.method === "GET" ||
        req.method === "HEAD" ||
        String(req.headers["x-pc-idempotent-read"] || "") !== "")
    ) {
      remainingColdResumeFailures--;
      res.writeHead(503, { "Content-Type": "application/json", "Cache-Control": "no-store" });
      res.end(JSON.stringify({ error: "simulated Drop microVM cold-resume wakeup" }));
      return;
    }

    const fwdHeaders = { ...req.headers, host: upstream.host };

    // Mirror Drop supervisor's ExtensionOriginPolicy strictly.
    const origin = String(req.headers.origin || "");
    const hasToken = tokenHeader && String(req.headers[tokenHeader.toLowerCase()] || "").trim() !== "";
    const routeAllowed = allowedIngestRoutes.some(
      (r) => r.method.toUpperCase() === (req.method || "GET").toUpperCase() && r.path === reqUrl.pathname,
    );
    if (origin.toLowerCase().startsWith("chrome-extension://") && hasToken && routeAllowed) {
      delete fwdHeaders.origin;
      delete fwdHeaders.cookie;
      delete fwdHeaders.authorization;
    }

    const proxyReq = http.request(
      {
        hostname: upstream.hostname,
        port: upstream.port || (upstream.protocol === "https:" ? 443 : 80),
        method: req.method,
        path: req.url,
        headers: fwdHeaders,
      },
      (proxyRes) => {
        const headers = { ...proxyRes.headers };
        const ct = String(headers["content-type"] || "");
        // Enforce exact Drop CSP on HTML reader documents even if upstream ran in relaxed dev mode.
        if (ct.includes("text/html") && !headers["content-security-policy"]) {
          headers["content-security-policy"] = DROP_READER_CSP;
        }
        res.writeHead(proxyRes.statusCode || 502, headers);
        proxyRes.pipe(res);
      },
    );

    proxyReq.on("error", (err) => {
      res.writeHead(502, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: `drop-local-proxy upstream error: ${err.message}` }));
    });
    req.pipe(proxyReq);
  });

  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(listenPort, "127.0.0.1", resolve);
  });

  const addr = server.address();
  const port = typeof addr === "object" && addr ? addr.port : listenPort;

  return {
    url: `http://127.0.0.1:${port}`,
    port,
    setBuildId(next) {
      currentBuildId = String(next);
    },
    triggerColdResume(count = 2) {
      remainingColdResumeFailures = Math.max(0, count);
    },
    getExtensionErrors() {
      return [...extensionErrors];
    },
    async close() {
      await new Promise((resolve) => server.close(resolve));
    },
  };
}
