import { useLayoutEffect, useState } from 'react';

/** Below this width the board keeps normal page scrolling (phones, narrow tablets). */
export const FILL_VIEWPORT_MIN_WIDTH = 900;
/** Never squeeze the board below this height; a very short window scrolls the page instead. */
const MIN_HEIGHT = 480;

/**
 * Fits an element to the space between its top edge and the bottom of the window,
 * so the page itself does not scroll and the element's children scroll on their own (M).
 * Returns a callback ref to attach and the height to apply, or null for normal flow.
 */
export function useFillViewport<T extends HTMLElement>(): [(el: T | null) => void, number | null] {
  const [el, setEl] = useState<T | null>(null);
  const [height, setHeight] = useState<number | null>(null);

  useLayoutEffect(() => {
    if (!el) return;
    const measure = () => {
      if (window.innerWidth < FILL_VIEWPORT_MIN_WIDTH) {
        setHeight(null);
        return;
      }
      const top = el.getBoundingClientRect().top + window.scrollY;
      setHeight(Math.max(MIN_HEIGHT, Math.floor(window.innerHeight - top)));
    };
    measure();
    window.addEventListener('resize', measure);
    // Whatever sits above the board (top bar, tabs, banners) can change height.
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null;
    observer?.observe(document.body);
    return () => {
      window.removeEventListener('resize', measure);
      observer?.disconnect();
    };
  }, [el]);

  return [setEl, height];
}
