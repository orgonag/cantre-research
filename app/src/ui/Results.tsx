import type { ComponentChildren } from 'preact';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { t } from '../i18n/index.js';

const PAGE = 20;
const PAUSE_MS = 1000;

/**
 * The first 20 rows of a list, each with a button, and one more button for the next 20. That
 * button moves down or goes away, so the focus goes to the first new row. Give it the query as
 * its `key`, so that new results start at the top again.
 */
export function ResultList<Row>(props: {
  readonly class: string;
  readonly rows: readonly Row[];
  /** An `li` with a `key`. */
  readonly children: (row: Row) => ComponentChildren;
}) {
  const [limit, setLimit] = useState(PAGE);
  const list = useRef<HTMLUListElement>(null);
  useLayoutEffect(() => {
    if (limit > PAGE)
      list.current?.children[limit - PAGE]?.querySelector<HTMLElement>('button')?.focus();
  }, [limit]);
  return (
    <>
      <ul class={props.class} ref={list}>
        {props.rows.slice(0, limit).map(props.children)}
      </ul>
      {props.rows.length > limit && (
        <button
          type="button"
          onClick={() => {
            setLimit(limit + PAGE);
          }}
        >
          {t('mainline.more')}
        </button>
      )}
    </>
  );
}

/** Tells a screen reader what a search found, once the typing pauses. Sighted users see it. */
export function SpokenResult(props: { readonly text: string }) {
  const { text } = props;
  const [said, setSaid] = useState('');
  useEffect(() => {
    const timer = setTimeout(() => {
      setSaid(text);
    }, PAUSE_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [text]);
  return (
    <p class="visually-hidden" role="status">
      {said}
    </p>
  );
}
