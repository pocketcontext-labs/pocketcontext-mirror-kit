import { describe, expect, it, vi } from "vitest";
import {
  BlobUrlCache,
  buildHashRoute,
  parseHashRoute,
  retryReadFetch,
  validateHelpRegistry,
} from "../src/index";

describe("@pocketcontext/ui-kit", () => {
  it("converts data:image URIs to blob: URLs and evicts LRU entries", () => {
    const cache = new BlobUrlCache(16);
    const sample = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
    const u1 = cache.resolve(sample);
    const u2 = cache.resolve(sample);
    expect(u1.startsWith("blob:")).toBe(true);
    expect(u2).toBe(u1);
    expect(cache.resolve("javascript:alert(1)")).toBe("");
    expect(cache.resolve("https://external.example/avatar.jpg")).toBe("");
    expect(cache.resolve("/api/files/abc")).toBe("/api/files/abc");
    cache.clear();
    expect(cache.size).toBe(0);
  });

  it("builds and parses deep-linkable hash routes with query params", () => {
    const hash = buildHashRoute(["threads", "thr 123/abc", "members"], { msg: "m42", tab: "archived" });
    expect(hash).toBe("#/threads/thr%20123%2Fabc/members?msg=m42&tab=archived");
    const parsed = parseHashRoute(hash);
    expect(parsed.segments).toEqual(["threads", "thr 123/abc", "members"]);
    expect(parsed.query).toEqual({ msg: "m42", tab: "archived" });
  });

  it("retries transient 502/network failures on read fetches", async () => {
    let calls = 0;
    const mockFetch = vi.fn(async () => {
      calls++;
      if (calls === 1) throw new TypeError("Failed to fetch");
      if (calls === 2) return new Response("bad gateway", { status: 502 });
      return new Response("ok", { status: 200 });
    });
    const res = await retryReadFetch("https://mirror.test/api/read", {
      fetchImpl: mockFetch as unknown as typeof fetch,
      baseDelayMs: 1,
    });
    expect(res.status).toBe(200);
    expect(calls).toBe(3);
  });

  it("validates required Stock App Help topics", () => {
    const missing = validateHelpRegistry(
      {
        appName: "Mail",
        sourceName: "Gmail Web",
        topics: {
          overview: { id: "overview", title: "Overview", summary: "How Mail works" },
        },
      },
      ["overview", "extension"],
    );
    expect(missing).toEqual(["extension"]);
  });
});
