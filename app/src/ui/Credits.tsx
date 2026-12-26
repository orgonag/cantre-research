import { attributionOf } from '../logic/mapdata.js';

/** The data credits as links (`attributionOf` says which, and why). */
export function Credits(props: { readonly basemap: boolean }) {
  return (
    <>
      {attributionOf(props.basemap).map((credit, i) => (
        <span key={credit.href}>
          {i > 0 && ' | '}
          <a
            href={credit.href}
            target="_blank"
            rel="noopener noreferrer"
            referrerpolicy="no-referrer"
          >
            {credit.text}
          </a>
        </span>
      ))}
    </>
  );
}
