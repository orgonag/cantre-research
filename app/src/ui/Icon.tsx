/** Small inline strokes keep the core controls available without fonts or extra requests. */
const paths = {
  search: 'M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0Zm-2 5 6 6',
  map: 'M2 5l7-3 6 3 7-3v17l-7 3-6-3-7 3ZM9 2v17M15 5v17',
  layers: 'M2 7l10-5 10 5-10 5Zm0 5 10 5 10-5M2 17l10 5 10-5',
  locate:
    'M19.5 12a7.5 7.5 0 1 1-15 0 7.5 7.5 0 0 1 15 0ZM12 1v4m0 14v4M1 12h4m14 0h4M14 12a2 2 0 1 1-4 0 2 2 0 1 1 4 0Z',
  menu: 'M3 5h18M3 12h18M3 19h18',
  down: 'M6 9l6 6 6-6',
  lock: 'M5 11h14v10H5ZM8 11V7a4 4 0 0 1 8 0v4',
  close: 'M6 6l12 12M6 18 18 6',
  sun: 'M17 12a5 5 0 1 1-10 0 5 5 0 1 1 10 0ZM12 1v2m0 18v2M1 12h2m18 0h2M4 4l1.5 1.5m13 13L20 20M4 20l1.5-1.5m13-13L20 4',
};
export function Icon({ name }: { name: keyof typeof paths }) {
  return (
    <svg
      width="21"
      height="21"
      viewBox="0 0 24 24"
      aria-hidden="true"
      fill="none"
      stroke="currentColor"
      stroke-width="1.9"
      stroke-linecap="round"
      stroke-linejoin="round"
    >
      <path d={paths[name]} />
    </svg>
  );
}
