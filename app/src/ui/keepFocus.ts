/** Never a text field: on a phone it would open the keyboard. */
const TARGETS = 'button:not(:disabled), a[href], summary';

/**
 * A button that disappears, or that is switched off, takes the keyboard focus with it: the browser
 * drops the focus to the page, a screen reader loses its place, and the next Tab starts at the top.
 * This puts the focus on the nearest control that is left, looking outwards from where the button
 * was. In a sheet it stops at the sheet, whose heading then gets the focus.
 *
 * It leaves the focus alone when the user has moved it, or has clicked beside the controls.
 */
export function keepFocus(page: HTMLElement): void {
  /** Where the focus is: the control and everything around it, from the inside out. */
  let path: Element[] = [];
  const inUse = (el: Element | undefined): boolean =>
    el !== undefined && el.isConnected && !el.matches(':disabled');

  page.addEventListener('focusin', ({ target }) => {
    path = [];
    for (let el = target instanceof Element ? target : null; el; el = el.parentElement) {
      path.push(el);
    }
  });
  page.addEventListener('focusout', () => {
    // Chromium also sends this for a control that is being removed. Look when that is done.
    queueMicrotask(() => {
      if (inUse(path[0]) && document.activeElement !== path[0]) path = [];
    });
  });
  new MutationObserver(() => {
    const [control] = path;
    const active = document.activeElement;
    // A control that was switched off keeps the focus until the next frame.
    const elsewhere = active !== null && active !== document.body && active !== control;
    if (control === undefined || inUse(control) || elsewhere) return;
    for (const around of path) {
      if (!around.isConnected) continue;
      const targets = around.matches('.hud-sheet') ? '#sheet-title' : TARGETS;
      for (const next of around.querySelectorAll<HTMLElement>(targets)) {
        next.focus();
        if (document.activeElement === next) return; // a hidden one does not take it
      }
    }
  }).observe(page, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ['disabled'],
  });
}
