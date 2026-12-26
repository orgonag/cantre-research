import { useEffect, useRef, useState } from 'preact/hooks';
import { announce, justSaid } from '../logic/spoken.js';
import type { Said, Spoken } from '../logic/spoken.js';

/**
 * The ARIA live region (spec §7). The rule for when to speak lives in `announce()`; this component
 * only keeps what was last said and when. `nowMs` comes from the app's clock tick, so it reads no
 * clock itself. `aria-live="polite"` so it never interrupts the user; `aria-atomic` so the whole
 * sentence is read. `spoken` is null while there is nothing to say. The text can also be found by
 * browsing the page, so nothing old may stay in it: it goes after 10 s. The counter itself has the
 * present words.
 */
export function LiveRegion(props: { readonly spoken: Spoken | null; readonly nowMs: number }) {
  const { spoken, nowMs } = props;
  const last = useRef<Said>({ atMs: nowMs, state: null, mp: null });
  const [message, setMessage] = useState('');

  useEffect(() => {
    if (spoken === null) {
      last.current = { atMs: nowMs, state: null, mp: null };
      setMessage('');
      return;
    }
    const text = announce(spoken, last.current, nowMs);
    if (text !== null) {
      last.current = { atMs: nowMs, state: spoken.state, mp: spoken.mp };
      setMessage(text);
    } else if (!justSaid(last.current, nowMs)) setMessage('');
  }, [spoken?.text, spoken?.state, nowMs]);

  return (
    <div class="visually-hidden spoken" role="status" aria-live="polite" aria-atomic="true">
      {message}
    </div>
  );
}
