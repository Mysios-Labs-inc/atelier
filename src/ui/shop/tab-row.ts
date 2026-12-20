// Rows of tabs that scroll sideways when they don't fit (the phone's screens, a sidebar dragged narrow, a ticket's
// tabs), and the one question the ticket's older pages ask of the window: is there room for their side columns.
import { useCallback, useEffect, useRef, useSyncExternalStore } from "react";

const OPEN_TAB = '[aria-current="page"], [aria-selected="true"]';

/** Marks the ends that have more to scroll to, for the fades in shop.css. */
function markEnds(row: HTMLElement): void {
  row.dataset.moreStart = String(row.scrollLeft > 1);
  row.dataset.moreEnd = String(row.scrollLeft + row.clientWidth < row.scrollWidth - 1);
}

/** Scrolls the row itself, never the page or a frame around it, so its open tab sits in the middle: always (`center`),
 *  or only when the tab is partly out of sight. */
function showOpenTab(row: HTMLElement, center: boolean): void {
  const tab = row.querySelector<HTMLElement>(OPEN_TAB);
  // The open tab may sit outside the row (the Counter, pinned before it): the row's fades still need marking.
  if (!tab) return markEnds(row);
  const left = tab.getBoundingClientRect().left - row.getBoundingClientRect().left;
  if (center || left < 0 || left + tab.offsetWidth > row.clientWidth) row.scrollLeft += left - (row.clientWidth - tab.offsetWidth) / 2;
  markEnds(row);
}

/**
 * A ref for a row of tabs (`[aria-current="page"]` or `[aria-selected="true"]` marks the open one). The row brings the
 * open tab into view when `open` changes and when the row is resized, fades an end that has more (also after its tabs
 * change: a tab added, a count that grew, another language), and takes a mouse wheel's vertical turns as sideways ones
 * while it can still move that way, since its scrollbar is hidden. At either end the wheel scrolls the page as usual.
 */
export function useTabRow(open: unknown): (row: HTMLElement | null) => (() => void) | undefined {
  const current = useRef<HTMLElement | null>(null);
  const attach = useCallback((row: HTMLElement | null) => {
    current.current = row;
    if (!row) return undefined;
    const scrolled = () => markEnds(row);
    const wheel = (event: WheelEvent) => {
      // A sideways swipe scrolls the row by itself, and a pinch (ctrlKey) zooms.
      if (event.ctrlKey || Math.abs(event.deltaX) >= Math.abs(event.deltaY)) return;
      const room = row.scrollWidth - row.clientWidth;
      // Firefox counts a mouse wheel's turns in lines, and some setups in pages.
      const step = event.deltaY * (event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16 : event.deltaMode === WheelEvent.DOM_DELTA_PAGE ? row.clientWidth : 1);
      if (room <= 0 || (step < 0 && row.scrollLeft <= 0) || (step > 0 && row.scrollLeft >= room - 1)) return;
      event.preventDefault();
      row.scrollLeft += step;
    };
    const resized = new ResizeObserver(() => showOpenTab(row, false));
    resized.observe(row);
    // The row keeps its width while its tabs change, so its size alone would leave the fades stale. Only the fades:
    // counts change on every poll, and the row stays where the master scrolled it.
    const changed = new MutationObserver(() => markEnds(row));
    changed.observe(row, { childList: true, subtree: true, characterData: true });
    row.addEventListener("scroll", scrolled, { passive: true });
    row.addEventListener("wheel", wheel, { passive: false });
    showOpenTab(row, true);
    return () => {
      current.current = null;
      resized.disconnect();
      changed.disconnect();
      row.removeEventListener("scroll", scrolled);
      row.removeEventListener("wheel", wheel);
    };
  }, []);
  useEffect(() => {
    if (current.current) showOpenTab(current.current, true);
  }, [open]);
  return attach;
}

/** Whether the window matches a media query now, following it as the window or the phone turns. */
export function useMedia(query: string): boolean {
  const subscribe = useCallback(
    (changed: () => void) => {
      const list = matchMedia(query);
      list.addEventListener("change", changed);
      return () => list.removeEventListener("change", changed);
    },
    [query],
  );
  return useSyncExternalStore(subscribe, () => matchMedia(query).matches);
}
