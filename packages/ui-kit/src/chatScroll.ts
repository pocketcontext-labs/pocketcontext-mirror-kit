/**
 * Bottom-anchored chat/thread scroll controller.
 *
 * Solves the recurring Echo/Wire bug where switching chats or loading inline
 * `blob:` media thumbnails shifts scrollHeight after the initial render,
 * leaving the user stranded at the top instead of the newest message.
 */
export function pinContainerToBottom(el: HTMLElement | null): void {
  if (!el) return;
  el.scrollTop = el.scrollHeight;
}

export function isNearBottom(el: HTMLElement | null, thresholdPx = 48): boolean {
  if (!el) return true;
  return el.scrollHeight - (el.scrollTop + el.clientHeight) <= thresholdPx;
}

export function attachBottomAnchor(
  container: HTMLElement,
  opts?: { settleMs?: number; targetMessageId?: string },
): () => void {
  const settleMs = opts?.settleMs ?? 800;
  const startedAt = Date.now();
  let userScrolledUp = false;

  const anchor = () => {
    if (opts?.targetMessageId) {
      const target = container.querySelector<HTMLElement>(
        `[data-message-id="${CSS.escape(opts.targetMessageId)}"]`,
      );
      if (target) {
        target.scrollIntoView({ block: "center" });
        return;
      }
    }
    if (!userScrolledUp) {
      pinContainerToBottom(container);
    }
  };

  const onScroll = () => {
    if (Date.now() - startedAt > 120 && !isNearBottom(container, 80)) {
      userScrolledUp = true;
    }
  };
  container.addEventListener("scroll", onScroll, { passive: true });
  anchor();

  let ro: ResizeObserver | null = null;
  if (typeof ResizeObserver !== "undefined") {
    ro = new ResizeObserver(() => {
      if (Date.now() - startedAt <= settleMs) {
        anchor();
      }
    });
    ro.observe(container);
  }

  return () => {
    container.removeEventListener("scroll", onScroll);
    ro?.disconnect();
  };
}
