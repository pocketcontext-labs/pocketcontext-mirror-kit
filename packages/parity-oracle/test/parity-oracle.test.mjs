import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { buildCatalogSnippet } from "../src/catalogSnippet.mjs";
import { DROP_READER_CSP, startDropLocalParityProxy } from "../src/dropLocalProxy.mjs";
import { runMirrorUiOracle } from "../src/parityOracle.mjs";
import { sanitizeDomHtml, sanitizeJsonPayload } from "../src/recon.mjs";
import { scaffoldMirrorRepo } from "../src/scaffold.mjs";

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

    const cleanJson = sanitizeJsonPayload({
      author: "bob@example.org",
      visitorData: "sensitive-token",
      nested: { url: "https://i.ytimg.com/vi/abc/hq.jpg?sqp=signed123" },
    });
    expect(cleanJson.author).toBe("user1@example.test");
    expect(cleanJson.visitorData).toBe("[REDACTED]");
    expect(cleanJson.nested.url).toBe("https://i.ytimg.com/vi/abc/hq.jpg?redacted=1");
  });

  it("catches CSP data: URI violations, horizontal overflow, and stripped prose list markers", async () => {
    const upstream = http.createServer((req, res) => {
      if (req.url === "/favicon.ico") {
        res.writeHead(204);
        res.end();
        return;
      }
      if (req.url === "/api/ping") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ ok: true }));
        return;
      }
      if (req.url === "/good" || req.url === "/good/") {
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
        res.end(
          `<!doctype html><html><head><title>Good Mirror</title></head><body><div class="pc-prose"><ol><li>Step 1</li></ol></div></body></html>`,
        );
        return;
      }
      if (req.url === "/overflow.css") {
        res.writeHead(200, { "Content-Type": "text/css; charset=utf-8" });
        res.end(".wide { width: 2400px; } .pc-prose ol { list-style-type: none; }");
        return;
      }
      if (req.url === "/overflow" || req.url === "/overflow/") {
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
        res.end(
          `<!doctype html><html><head><title>Overflow Mirror</title><link rel="stylesheet" href="/overflow.css"></head><body><div class="wide">wide</div><div class="pc-prose"><ol><li>Lost marker</li></ol></div></body></html>`,
        );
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
      simulateColdResumeCount: 2,
    });

    try {
      // Cold-resume fault injection fails first 2 API reads with 503, then succeeds.
      expect((await fetch(`${proxy.url}/api/ping`)).status).toBe(503);
      expect((await fetch(`${proxy.url}/api/ping`)).status).toBe(503);
      expect((await fetch(`${proxy.url}/api/ping`)).status).toBe(200);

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

      // Overflow + stripped list markers MUST fail Oracle!
      const overflowRes = await runMirrorUiOracle({
        baseUrl: `${proxy.url}/overflow`,
        routes: ["#/"],
        checkBackForward: false,
      });
      expect(overflowRes.ok).toBe(false);
      expect(overflowRes.failures.some((f) => f.includes("horizontal overflow"))).toBe(true);
      expect(overflowRes.failures.some((f) => f.includes("list markers"))).toBe(true);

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

  it("scaffolds a clean mirror repo from product.spec.yaml with synced kit and Stock Apps green tokens", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "pc-scaffold-test-"));
    try {
      const specPath = path.resolve(process.cwd(), "../app-factory/specs/pocketcontext-tape.spec.yaml");
      const res = scaffoldMirrorRepo({ specPath, outDir: tmpDir });
      expect(res.ok).toBe(true);
      expect(res.appId).toBe("tape");
      expect(fs.readFileSync(path.join(tmpDir, "ui/src/assets/brand/favicon.svg"), "utf8")).toContain("#275d45");
      expect(fs.readFileSync(path.join(tmpDir, "ui/src/kit/stockTokens.css"), "utf8")).toContain("#4c9a76");
      expect(fs.existsSync(path.join(tmpDir, "extension/src/kit/spaDwellCapture.ts"))).toBe(true);
      expect(fs.existsSync(path.join(tmpDir, "docs/contract.json"))).toBe(true);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("builds a Drop Dev catalog snippet and prompt with verified SHA-256s", () => {
    const { listing, prompt } = buildCatalogSnippet({
      repo: "pocketcontext-labs/pocketcontext-tape",
      tag: "v0.1.1",
      appId: "tape",
      displayName: "PocketContext Tape",
      tagline: "YouTube watch history & transcripts.",
      releaseJson: {
        assets: [
          {
            name: "pocketcontext-tape-drop-linux-amd64",
            url: "https://github.com/pocketcontext-labs/pocketcontext-tape/releases/download/v0.1.1/pocketcontext-tape-drop-linux-amd64",
            digest: "sha256:aaaa1111",
            size: 70000000,
          },
          {
            name: "pocketcontext-tape-extension-v0.1.1.zip",
            url: "https://github.com/pocketcontext-labs/pocketcontext-tape/releases/download/v0.1.1/pocketcontext-tape-extension-v0.1.1.zip",
            digest: "sha256:bbbb2222",
            size: 28000,
          },
        ],
      },
    });
    expect(listing.binary.sha256).toBe("aaaa1111");
    expect(listing.extension.sha256).toBe("bbbb2222");
    expect(prompt).toContain("PocketContext Tape");
    expect(prompt).toContain("aaaa1111");
  });
});
