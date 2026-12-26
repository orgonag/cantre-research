import { useLayoutEffect, useRef } from 'preact/hooks';

/**
 * A question in the place of the button that asked it. The question itself gets the focus: a
 * screen reader reads it out, and a second press on Enter cannot answer it unread. When it is
 * answered, `keepFocus` puts the focus on what stands there then.
 *
 * `autoFocus` is for a sheet that opens with the question in it: `focus()` does nothing before
 * the sheet is on the screen.
 */
export function Confirm(props: {
  readonly id: string;
  readonly question: string;
  readonly yes: string;
  readonly no: string;
  readonly onYes: () => void;
  readonly onNo: () => void;
}) {
  const { id, question, yes, no, onYes, onNo } = props;
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    box.current?.focus();
  }, []);
  return (
    <div class="notice" role="alertdialog" aria-labelledby={id} tabIndex={-1} autoFocus ref={box}>
      <p id={id}>{question}</p>
      <button type="button" onClick={onYes}>
        {yes}
      </button>{' '}
      <button type="button" onClick={onNo}>
        {no}
      </button>
    </div>
  );
}
