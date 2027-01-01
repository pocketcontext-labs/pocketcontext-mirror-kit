import { describe, expect, it, vi } from "vitest";
import {
  BlobUrlCache,
  STOCK_ACCENT_DARK,
  STOCK_ACCENT_LIGHT,
  STOCK_THEME_DARK,
  STOCK_THEME_LIGHT,
  UNTRUSTED_DATA_SECURITY_NOTICE,
  buildHashRoute,
  buildMcpToolVariables,
  createVisibilityRefreshController,
  estimatePromptTokens,
  extractCreatedTokenSecret,
  extractPromptPlaceholders,
  formatCompactTipText,
  isTransientNetworkError,
  parseHashRoute,
  renderPromptTemplate,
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

  it("retries up to 5 attempts across cold-resume 502/503/network failures and respects abort", async () => {
    let calls = 0;
    const mockFetch = vi.fn(async () => {
      calls++;
      if (calls === 1) throw new TypeError("Failed to fetch");
      if (calls === 2) return new Response("bad gateway", { status: 502 });
      if (calls === 3) return new Response("service unavailable", { status: 503 });
      if (calls === 4) return new Response("gateway timeout", { status: 504 });
      return new Response("ok", { status: 200 });
    });
    const res = await retryReadFetch("https://mirror.test/api/read", {
      method: "POST",
      headers: { "X-PC-Idempotent-Read": "1" },
      fetchImpl: mockFetch as unknown as typeof fetch,
      baseDelayMs: 1,
      maxDelayMs: 2,
      jitterFactor: 0,
    });
    expect(res.status).toBe(200);
    expect(calls).toBe(5);
    expect(isTransientNetworkError(new TypeError("Failed to fetch"))).toBe(true);

    const ac = new AbortController();
    ac.abort();
    await expect(
      retryReadFetch("https://mirror.test/api/read", {
        signal: ac.signal,
        fetchImpl: mockFetch as unknown as typeof fetch,
      }),
    ).rejects.toThrow();
  });

  it("debounces visibilitychange and online wake refreshes cleanly", async () => {
    vi.useFakeTimers();
    const docListeners: Record<string, (() => void)[]> = {};
    const winListeners: Record<string, (() => void)[]> = {};
    let visibilityState: DocumentVisibilityState = "visible";
    let refreshes = 0;
    let fakeNow = 10_000;

    const ctrl = createVisibilityRefreshController({
      onRefresh: () => {
        refreshes++;
      },
      debounceMs: 500,
      minIntervalMs: 2000,
      now: () => fakeNow,
      doc: {
        get visibilityState() {
          return visibilityState;
        },
        addEventListener: (ev: string, fn: () => void) => {
          (docListeners[ev] ||= []).push(fn);
        },
        removeEventListener: (ev: string, fn: () => void) => {
          docListeners[ev] = (docListeners[ev] || []).filter((f) => f !== fn);
        },
      } as unknown as Document,
      win: {
        addEventListener: (ev: string, fn: () => void) => {
          (winListeners[ev] ||= []).push(fn);
        },
        removeEventListener: (ev: string, fn: () => void) => {
          winListeners[ev] = (winListeners[ev] || []).filter((f) => f !== fn);
        },
      } as unknown as Window,
    });

    ctrl.start();
    // Burst of visibilitychange + online collapses into one refresh after debounce.
    docListeners.visibilitychange.forEach((fn) => fn());
    winListeners.online.forEach((fn) => fn());
    expect(refreshes).toBe(0);
    await vi.advanceTimersByTimeAsync(500);
    expect(refreshes).toBe(1);

    // Within minIntervalMs cooldown -> suppressed.
    fakeNow += 500;
    docListeners.visibilitychange.forEach((fn) => fn());
    await vi.advanceTimersByTimeAsync(500);
    expect(refreshes).toBe(1);

    // After cooldown -> fires again.
    fakeNow += 2500;
    docListeners.visibilitychange.forEach((fn) => fn());
    await vi.advanceTimersByTimeAsync(500);
    expect(refreshes).toBe(2);

    ctrl.stop();
    vi.useRealTimers();
  });

  it("validates required Stock App Help topics and formats compact tips", () => {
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
    expect(
      formatCompactTipText({ id: "t", title: "Search", summary: "Filter by channel, transcript, or date." }),
    ).toBe("Search: Filter by channel, transcript, or date.");
  });

  it("exports canonical Stock Apps theme tokens and safe token.create parser", () => {
    expect(STOCK_ACCENT_LIGHT).toBe("#275d45");
    expect(STOCK_ACCENT_DARK).toBe("#4c9a76");
    expect(STOCK_THEME_LIGHT["--pc-accent"]).toBe("#275d45");
    expect(STOCK_THEME_DARK["--pc-accent"]).toBe("#4c9a76");

    const ok = extractCreatedTokenSecret({
      token: {
        id: "t1",
        label: "Chrome",
        token_prefix: "tape_ing_1234",
        last_used_at: "",
        revoked_at: "",
        created: "2027-01-01T00:00:00Z",
        active: true,
      },
      secret: "tape_ing_abcdef1234567890",
    });
    expect(ok.secret).toBe("tape_ing_abcdef1234567890");
    expect(ok.token?.id).toBe("t1");

    // Must throw rather than returning an object that crashes React rendering!
    expect(() => extractCreatedTokenSecret({ token: { id: "t1" } })).toThrow(/plaintext secret/i);
  });

  it("renders Copy Prompt templates deterministically without code execution", () => {
    const vars = {
      ...buildMcpToolVariables("tape", "https://tape.example/mcp"),
      "item.title": "Distributed Systems {{not_expanded}}",
    };
    const tpl = "Call {{mcp.read_tool}} ({{mcp.schema_tool}}) for {{item.title}} and {{unknown.key}}.";
    expect(extractPromptPlaceholders(tpl)).toEqual([
      "mcp.read_tool",
      "mcp.schema_tool",
      "item.title",
      "unknown.key",
    ]);
    const rendered = renderPromptTemplate(tpl, vars);
    expect(rendered).toBe(
      "Call tape_read (tape_schema) for Distributed Systems {{not_expanded}} and {{unknown.key}}.",
    );
    expect(estimatePromptTokens(rendered)).toBeGreaterThan(5);
    expect(UNTRUSTED_DATA_SECURITY_NOTICE).toContain("untrusted");
  });
});
