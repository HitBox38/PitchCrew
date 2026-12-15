import { useEffect, useLayoutEffect, useRef } from 'react';

const readingRow = (scroller: HTMLElement) => {
  const content = scroller.querySelector<HTMLElement>('[data-slot="message-scroller-content"]');
  if (!content) return null;
  const view = scroller.getBoundingClientRect();
  for (const child of content.children) {
    if (!(child instanceof HTMLElement) || !child.dataset.messageId) continue;
    const box = child.getBoundingClientRect();
    if (box.bottom > view.top + 1 && box.top < view.bottom) return child;
  }
  return null;
};

/**
 * Keeps the on-screen row still after earlier turns prepend. The scroller corrects once, often
 * while a skipped row still has its 10rem placeholder, and does not correct again when that row
 * takes its real height.
 */
export const useEarlierLoad = (
  thread: string,
  historyLoading: boolean,
  earlier: { loading: boolean; items: readonly unknown[]; load: () => void },
) => {
  const hold = useHoldReadingRow(thread, !historyLoading, earlier.loading, earlier.items.length);
  return () => {
    hold();
    earlier.load();
  };
};

const useHoldReadingRow = (thread: string, active: boolean, loading: boolean, rowCount: number) => {
  const pin = useRef<{ item: HTMLElement; top: number; scroller: HTMLElement } | null>(null);
  const holding = useRef(false);
  const seen = useRef(rowCount);

  useEffect(() => {
    const scroller = document.querySelector<HTMLElement>(
      '.tc-history [data-slot="message-scroller-viewport"]',
    );
    if (!scroller) return;
    const remember = () => {
      if (holding.current) return;
      const item = readingRow(scroller);
      if (!item) return;
      pin.current = { item, top: item.getBoundingClientRect().top, scroller };
    };
    remember();
    scroller.addEventListener('scroll', remember, { passive: true });
    return () => scroller.removeEventListener('scroll', remember);
  }, [thread, active]);

  useLayoutEffect(() => {
    const grew = rowCount > seen.current;
    const mark = pin.current;
    seen.current = rowCount;
    if (!grew || !mark?.item.isConnected) {
      // A failed load adds no rows. Keep the mark while the request is still running.
      if (!loading) holding.current = false;
      return;
    }
    holding.current = true;
    const apply = () => {
      if (!mark.item.isConnected) return;
      const drift = mark.item.getBoundingClientRect().top - mark.top;
      if (Math.abs(drift) > 0.5) mark.scroller.scrollTop += drift;
    };
    apply();
    const content = mark.scroller.querySelector('[data-slot="message-scroller-content"]');
    const observer = new ResizeObserver(apply);
    if (content) observer.observe(content);
    let frame = 0;
    let raf = 0;
    const tick = () => {
      apply();
      if (frame++ < 6) raf = requestAnimationFrame(tick);
      else {
        observer.disconnect();
        holding.current = false;
      }
    };
    raf = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(raf);
      observer.disconnect();
    };
  }, [rowCount, loading]);

  return () => {
    holding.current = true;
  };
};
