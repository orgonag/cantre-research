import type { RefObject } from 'preact';
import { useLayoutEffect } from 'preact/hooks';

/**
 * Gives the layout in style.css the real height of a part of the page, in pixels, as the variable
 * `name`. Large text and longer languages make the parts higher, so no formula can know it.
 */
export function useHeight(part: RefObject<HTMLElement | null>, name: `--${string}`): void {
  useLayoutEffect(() => {
    const element = part.current;
    if (element === null || typeof ResizeObserver !== 'function') return undefined;
    const { style } = document.documentElement;
    const measure = (): void => {
      style.setProperty(name, `${String(element.offsetHeight)}px`);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => {
      observer.disconnect();
      style.removeProperty(name);
    };
  }, []);
}
