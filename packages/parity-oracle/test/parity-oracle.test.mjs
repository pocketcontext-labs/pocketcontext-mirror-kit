import http from "node:http";
import { describe, expect, it } from "vitest";
import { DROP_READER_CSP, startDropLocalParityProxy } from "../src/dropLocalProxy.mjs";
import { runMirrorUiOracle } from "../src/parityOracle.mjs";
import { sanitizeDomHtml } from "../src/recon.mjs";

describe("@pocketcontext/parity-oracle", () => {
  it("sanitizes emails, phones, signed URLs, and scripts while keeping DOM structure", () => {
    const raw = `
      <div class="ChatBadge_pinned__x9a1" data-peer-id="-100123">
        <script>window.secret="abc"</script>
        <span data-testid="sender">alice@acme.com (+39 333 123 4567)</span>
        <img class="emoji" alt="🔥" src="https://cdn.example.com/a.png?token=secret123">
      </div>
    `;
    const clean = sanitizeDomHtml(raw);
    expect(clean).toContain("ChatBadge_pinned__x9a1");
    expect(clean).toContain('data-peer-id="-100123"');
    expect(clean).toContain('alt="🔥"');
    expect(clean).not.toContain("alice@acme.com");
    expect(clean).not.toContain("+39 333");
    expect(clean).not.toContain("token=secret123");
    expect(clean).not.toContain("window.secret");
  });

  it("catches CSP data: URI image violations via Drop-Parity proxy + Playwright Oracle", async () => {
    const upstream = http.createServer((req, res) => {
      if (req.url === "/favicon.ico") {
        res.writeHead(204);
        res.end();
        return;
      }
      if (req.url === "/good" || req.url === "/good/") {
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
        res.end(`<!doctype html><html><head><title>Good Mirror</title></head><body><h1>Good</h1></body></html>`);
        return;
      }
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(`<!doctype html><html><head><title>Bad Mirror</title></head><body>
        <img src="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=" alt="avatar">
      </body></html>`);
    });
    await new Promise((r) => upstream.listen(0, "127.0.0.1", r));
    const uPort = upstream.address().port;

    const proxy = await startDropLocalParityProxy({
      upstreamBaseUrl: `http://127.0.0.1:${uPort}`,
      tokenHeader: "X-Test-Ingest-Token",
    });

    try {
      // Verify Drop CSP header is injected
      const resp = await fetch(`${proxy.url}/good`);
      expect(resp.headers.get("content-security-policy")).toBe(DROP_READER_CSP);

      // Good route passes Oracle
      const goodRes = await runMirrorUiOracle({
        baseUrl: `${proxy.url}/good`,
        routes: ["#/"],
        checkBackForward: false,
      });
      expect(goodRes.ok).toBe(true);

      // Bad route with raw data: URI <img> MUST fail Oracle!
      const badRes = await runMirrorUiOracle({
        baseUrl: `${proxy.url}/bad`,
        routes: ["#/"],
        checkBackForward: false,
      });
      expect(badRes.ok).toBe(false);
      expect(badRes.failures.some((f) => f.includes("CSP") || f.includes("data: URI"))).toBe(true);
    } finally {
      await proxy.close();
      await new Promise((r) => upstream.close(r));
    }
  }, 30_000);
});
