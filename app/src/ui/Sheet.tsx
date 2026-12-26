import { useLayoutEffect, useRef } from 'preact/hooks';
import type { ComponentChildren } from 'preact';
import { t } from '../i18n/index.js';

/** Native modal keeps the map inert, traps focus and supports Escape. Restore the
 * opener only on close; switching the contents must not restart the GPS/map. */
export function Sheet(props: {
  title: string;
  onClose: () => void;
  children: ComponentChildren;
  opener?: HTMLElement | null;
  /** Asset inspection leaves the map interactive; other sheets remain modal. */
  modal?: boolean;
}) {
  const dialog = useRef<HTMLElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const close = useRef(props.onClose);
  close.current = props.onClose;
  // Set focus and install Escape before the panel can be painted/interacted with.
  // A passive effect leaves a visible non-modal panel briefly unable to dismiss.
  useLayoutEffect(() => {
    const opener = props.opener ?? document.activeElement;
    const el = dialog.current;
    if (el instanceof HTMLDialogElement) el.showModal();
    else el?.querySelector<HTMLButtonElement>('button')?.focus();
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      // The browser closes a modal sheet itself, except in Safari from a search field: there
      // Escape empties the field, and does nothing more when it is empty.
      const field = event.target;
      const search = field instanceof HTMLInputElement && field.type === 'search';
      if (props.modal !== false && !(search && field.value === '')) return;
      event.preventDefault();
      close.current();
    };
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('keydown', escape);
      if (el instanceof HTMLDialogElement) el.close();
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus();
      // A choice made in the sheet can remove the warning that opened it.
      else
        (
          document.querySelector<HTMLElement>('.hud-route:not(:disabled)') ??
          document.querySelector<HTMLElement>('.menu-button')
        )?.focus();
    };
  }, [props.modal]);
  // The menu becomes another screen in the same sheet: go to its heading, unless the screen has
  // put the focus somewhere itself. A tap in Safari leaves the focus on the sheet as a whole.
  useLayoutEffect(() => {
    const focus = document.activeElement;
    if (focus === dialog.current || dialog.current?.contains(focus) === false)
      heading.current?.focus();
  }, [props.title]);
  const Panel = props.modal === false ? 'section' : 'dialog';
  return (
    <Panel
      role="dialog"
      ref={(element: HTMLElement | null) => {
        dialog.current = element;
      }}
      class={`hud-sheet ${props.modal === false ? 'asset-panel' : ''}`}
      aria-modal={props.modal === false ? 'false' : 'true'}
      aria-labelledby="sheet-title"
      onCancel={(e) => {
        e.preventDefault();
        close.current();
      }}
    >
      <div class="sheet-header">
        <h2 id="sheet-title" tabIndex={-1} ref={heading}>
          {props.title}
        </h2>
        <button type="button" onClick={props.onClose} aria-label={t('hud.close')}>
          ×
        </button>
      </div>
      <div class="sheet-body">{props.children}</div>
    </Panel>
  );
}
