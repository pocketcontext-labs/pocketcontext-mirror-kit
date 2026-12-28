// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest";
import {
  EXTENSION_VERSION_HEADER,
  SerializedBatchQueue,
  buildIngestHeaders,
  derivePopupControls,
  extractCleanTextWithEmoji,
  getExtensionVersion,
  parseLocaleNumericDate,
  safeRuntimeMessage,
  shouldSkipUnchangedThread,
  startDevHotReloadPolling,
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
});
