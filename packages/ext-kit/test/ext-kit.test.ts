// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest";
import {
  EXTENSION_VERSION_HEADER,
  SerializedBatchQueue,
  SpaDwellCaptureController,
  TabCaptureStateStore,
  buildBackendUrl,
  buildIngestHeaders,
  createPageBridgeClient,
  derivePopupControls,
  extractCleanTextWithEmoji,
  getExtensionVersion,
  normalizeBackendUrl,
  openBackendTab,
  parseLocaleNumericDate,
  safeRuntimeMessage,
  shouldSkipUnchangedThread,
  startDevHotReloadPolling,
  updateTabCaptureBadge,
} from "../src/index";

describe("@pocketcontext/ext-kit", () => {
  it("drains queue completely to 0 under concurrent syncNow calls", async () => {
    let store: string[] = [];
    const sent: string[] = [];
    const q = new SerializedBatchQueue<string>(
      {
        async load() {
          return [...store];
        },
        async save(items) {
          store = [...items];
        },
      },
      async (batch) => {
        await new Promise((r) => setTimeout(r, 5));
        sent.push(batch);
        return { ok: true, statusCode: 200 };
      },
    );

    await q.enqueue("b1");
    await q.enqueue("b2");
    await q.enqueue("b3");

    // Overlapping drainAll calls must share the lock and reach remaining=0 without double-sending.
    const [r1, r2] = await Promise.all([q.drainAll(), q.drainAll()]);
    expect(r1.ok).toBe(true);
    expect(r1.remaining).toBe(0);
    expect(r2.remaining).toBe(0);
    expect(sent).toEqual(["b1", "b2", "b3"]);
    expect(await q.size()).toBe(0);
  });

  it("swallows MV3 message port closed errors safely", async () => {
    const res = await safeRuntimeMessage(
      {
        async sendMessage() {
          throw new Error("The message port closed before a response was received.");
        },
      },
      { type: "PING" },
      { ok: false },
    );
    expect(res).toEqual({ ok: false });
  });

  it("handles midnight rollover skip without skipping previously-empty Forum/threads", () => {
    const now = Date.parse("2026-12-28T00:15:00Z");
    const emptyTracked = {
      fingerprint: "f1",
      previewHash: "h1",
      timeLabel: "23:55",
      messageCount: 0,
      syncedAtMs: now - 30 * 60_000,
    };
    expect(
      shouldSkipUnchangedThread(
        { key: "c1", previewHash: "h1", timeLabel: "Yesterday" },
        emptyTracked,
        { skipUnchanged: true, nowMs: now },
      ),
    ).toEqual({ skip: false, reason: "previously-empty" });

    const populated = { ...emptyTracked, messageCount: 12 };
    expect(
      shouldSkipUnchangedThread(
        { key: "c1", previewHash: "h1", timeLabel: "Yesterday" },
        populated,
        { skipUnchanged: true, nowMs: now },
      ),
    ).toEqual({ skip: true, reason: "unchanged-midnight-rollover" });
  });

  it("strips SVG icon titles and preserves <img class='emoji' alt> in DOM extraction", () => {
    const div = document.createElement("div");
    div.innerHTML = `
      <span data-icon="tail-out"><svg><title>tail-out</title></svg></span>
      <span>Video call · </span>
      <span><svg><title>wds-ic-call-video-made-filled</title></svg>19 minutes</span>
      <img class="emoji" alt="🔥" src="blank.gif">
    `;
    const text = extractCleanTextWithEmoji(div);
    expect(text).toContain("Video call");
    expect(text).toContain("19 minutes");
    expect(text).toContain("🔥");
    expect(text).not.toContain("tail-out");
    expect(text).not.toContain("wds-ic-");
  });

  it("guards against MDY/DMY future-date inversion", () => {
    const now = new Date(2026, 6, 15); // July 15, 2026
    // "07/12/2026" with MDY -> Jul 12, 2026 (past). With DMY -> Dec 7, 2026 (future!).
    const parsed = parseLocaleNumericDate("07/12/2026", "AUTO", now);
    expect(parsed?.getMonth()).toBe(6); // July (0-indexed)
    expect(parsed?.getDate()).toBe(12);
  });

  it("derives standardized popup controls with Sync now disabled at 0", () => {
    expect(
      derivePopupControls({
        active: true,
        autopilotRunning: false,
        skipUnchanged: true,
        queuedCount: 0,
        syncingNow: false,
        lastError: "",
      }),
    ).toEqual({
      primaryAutopilotLabel: "Start",
      syncButtonLabel: "Synced",
      syncButtonDisabled: true,
      showErrorBanner: false,
    });
  });

  it("triggers extension reload only when buildId changes", async () => {
    vi.useFakeTimers();
    const reload = vi.fn();
    let seq = 0;
    const fetchMock = vi.fn(async () => {
      seq++;
      const id = seq === 1 ? "b1" : "b2";
      return new Response(JSON.stringify({ buildId: id }), { status: 200 });
    });

    const stop = startDevHotReloadPolling(
      { bridgeUrl: "http://127.0.0.1:18999", pollIntervalMs: 500 },
      { fetchImpl: fetchMock as unknown as typeof fetch, reloadExtension: reload },
    );

    await vi.advanceTimersByTimeAsync(10);
    expect(reload).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(600);
    expect(reload).toHaveBeenCalledTimes(1);

    stop();
    vi.useRealTimers();
  });

  it("attaches X-Extension-Version from chrome.runtime.getManifest to ingest headers", () => {
    const fakeChrome = {
      runtime: {
        getManifest: () => ({ version: "0.8.0" }),
      },
    };
    expect(getExtensionVersion(fakeChrome)).toBe("0.8.0");
    expect(
      buildIngestHeaders("X-Pulse-Ingest-Token", "pulse_ing_abc", { "Content-Type": "application/json" }, fakeChrome),
    ).toEqual({
      "Content-Type": "application/json",
      "X-Pulse-Ingest-Token": "pulse_ing_abc",
      [EXTENSION_VERSION_HEADER]: "0.8.0",
    });
  });

  it("handles passive SPA dwell capture, cancellation on navigate away, and hydration retries", async () => {
    vi.useFakeTimers();
    const captured: string[] = [];
    let attempts = 0;
    const ctrl = new SpaDwellCaptureController({
      maxHydrationRetries: 2,
      retryDelayMs: 500,
      isVisible: () => true,
      async onCapture(target, attempt) {
        attempts = attempt;
        if (target.key === "v2" && attempt === 1) return "retry";
        captured.push(target.key);
        return "captured";
      },
    });

    // Quick bounce away before dwell completes -> must NOT capture.
    ctrl.onRouteChange({ key: "v1", kind: "short", dwellMs: 5000 });
    await vi.advanceTimersByTimeAsync(1000);
    ctrl.onRouteChange({ key: "v2", kind: "watch", dwellMs: 2000 });
    await vi.advanceTimersByTimeAsync(2000);
    expect(captured).toEqual([]); // attempt 1 returned "retry"
    await vi.advanceTimersByTimeAsync(500);
    expect(captured).toEqual(["v2"]);
    expect(attempts).toBe(2);
    expect(ctrl.hasCaptured("v2")).toBe(true);

    ctrl.dispose();
    vi.useRealTimers();
  });

  it("tracks per-tab capture state and updates Stock Apps green ✓ badge", async () => {
    const store = new TabCaptureStateStore(10);
    store.set({
      tabId: 42,
      status: "captured",
      entityKey: "vid123",
      title: "Demo Video",
      mirrorDeepLink: "#/videos/abc",
    });
    expect(store.get(42)?.entityKey).toBe("vid123");

    const calls: string[] = [];
    await updateTabCaptureBadge(
      {
        setBadgeText: ({ tabId, text }) => {
          calls.push(`text:${tabId}:${text}`);
        },
        setBadgeBackgroundColor: ({ tabId, color }) => {
          calls.push(`bg:${tabId}:${color}`);
        },
        setBadgeTextColor: ({ tabId, color }) => {
          calls.push(`fg:${tabId}:${color}`);
        },
      },
      42,
      "captured",
    );
    expect(calls).toEqual(["text:42:✓", "bg:42:#275d45", "fg:42:#ffffff"]);
  });

  it("round-trips namespaced MAIN/ISOLATED pageBridge messages safely", async () => {
    const listeners: ((ev: MessageEvent) => void)[] = [];
    const fakeWin = {
      addEventListener: (_: string, fn: (ev: MessageEvent) => void) => listeners.push(fn),
      removeEventListener: (_: string, fn: (ev: MessageEvent) => void) => {
        const idx = listeners.indexOf(fn);
        if (idx >= 0) listeners.splice(idx, 1);
      },
      postMessage: (msg: { source: string; requestId: string; kind: string; action: string }) => {
        if (msg.kind === "request" && msg.action === "get_transcript") {
          for (const fn of [...listeners]) {
            fn({
              source: fakeWin,
              data: {
                source: msg.source,
                requestId: msg.requestId,
                kind: "response",
                action: msg.action,
                payload: { segments: 42 },
              },
            } as unknown as MessageEvent);
          }
        }
      },
    };
    const client = createPageBridgeClient({
      namespace: "pc-test-bridge",
      timeoutMs: 500,
      win: fakeWin as unknown as Window,
    });
    const res = await client.request<undefined, { segments: number }>("get_transcript");
    expect(res).toEqual({ segments: 42 });
  });

  it("validates and normalizes backend URLs while rejecting unsafe schemes", () => {
    expect(normalizeBackendUrl("https://echo.pocketcontext.store/")).toBe(
      "https://echo.pocketcontext.store",
    );
    expect(normalizeBackendUrl("http://127.0.0.1:8110/")).toBe("http://127.0.0.1:8110");
    expect(normalizeBackendUrl("127.0.0.1:8112")).toBe("http://127.0.0.1:8112");
    expect(normalizeBackendUrl("wire.pocketcontext.store")).toBe("https://wire.pocketcontext.store");
    expect(normalizeBackendUrl("javascript:alert(1)")).toBe("");
    expect(normalizeBackendUrl("chrome://extensions")).toBe("");
    expect(normalizeBackendUrl("file:///etc/passwd")).toBe("");
    expect(normalizeBackendUrl("data:text/html,hi")).toBe("");
    expect(normalizeBackendUrl("")).toBe("");

    expect(buildBackendUrl("https://tape.pocketcontext.store/")).toBe(
      "https://tape.pocketcontext.store/",
    );
    expect(buildBackendUrl("https://tape.pocketcontext.store", "#/videos/abc")).toBe(
      "https://tape.pocketcontext.store/#/videos/abc",
    );
    expect(buildBackendUrl("javascript:alert(1)", "#/videos/abc")).toBe("");
  });

  it("focuses an existing same-origin tab (respecting localhost ports) before creating a new tab", async () => {
    const updatedTabs: Array<{ id: number; props: Record<string, unknown> }> = [];
    const focusedWindows: number[] = [];
    const createdTabs: Array<Record<string, unknown>> = [];

    const tabsApi = {
      async query(q: { currentWindow?: boolean }) {
        if (q.currentWindow) {
          return [
            { id: 10, url: "http://127.0.0.1:8108/#/feed", windowId: 1 },
            { id: 11, url: "http://127.0.0.1:8110/#/chats", windowId: 1 },
          ];
        }
        return [
          { id: 10, url: "http://127.0.0.1:8108/#/feed", windowId: 1 },
          { id: 11, url: "http://127.0.0.1:8110/#/chats", windowId: 1 },
          { id: 22, url: "https://mail.pocketcontext.store/#/inbox", windowId: 2 },
        ];
      },
      async update(id: number, props: Record<string, unknown>) {
        updatedTabs.push({ id, props });
      },
      async create(props: Record<string, unknown>) {
        createdTabs.push(props);
      },
    };
    const windowsApi = {
      async update(id: number) {
        focusedWindows.push(id);
      },
    };

    // Exact port match in current window -> focuses tab 11 (8110), NOT tab 10 (8108).
    const r1 = await openBackendTab("http://127.0.0.1:8110", { tabsApi, windowsApi });
    expect(r1).toEqual({ ok: true, url: "http://127.0.0.1:8110/", action: "focused", tabId: 11 });
    expect(updatedTabs).toEqual([{ id: 11, props: { active: true } }]);
    expect(focusedWindows).toEqual([1]);

    // Match in another window -> focuses tab 22 and window 2.
    const r2 = await openBackendTab("https://mail.pocketcontext.store/", { tabsApi, windowsApi });
    expect(r2).toEqual({
      ok: true,
      url: "https://mail.pocketcontext.store/",
      action: "focused",
      tabId: 22,
    });
    expect(focusedWindows).toEqual([1, 2]);

    // forceNewTab -> creates a new tab even though tab 11 exists.
    const r3 = await openBackendTab("http://127.0.0.1:8110", {
      tabsApi,
      windowsApi,
      forceNewTab: true,
    });
    expect(r3).toEqual({ ok: true, url: "http://127.0.0.1:8110/", action: "created" });

    // No existing tab for 8112 -> creates new tab.
    const r4 = await openBackendTab("http://127.0.0.1:8112", { tabsApi, windowsApi });
    expect(r4).toEqual({ ok: true, url: "http://127.0.0.1:8112/", action: "created" });

    // Deep-link path defaults to creating a new tab so it does not clobber existing browsing.
    const r5 = await openBackendTab("http://127.0.0.1:8110", {
      path: "#/chats/123",
      tabsApi,
      windowsApi,
    });
    expect(r5).toEqual({ ok: true, url: "http://127.0.0.1:8110/#/chats/123", action: "created" });
    expect(createdTabs).toHaveLength(3);

    // Unsafe URL -> rejected.
    const r6 = await openBackendTab("javascript:alert(1)", { tabsApi, windowsApi });
    expect(r6).toEqual({ ok: false, url: "", action: "invalid" });
  });
});
