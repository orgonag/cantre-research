import type { Plugin } from 'vite';
import { BASEMAP_ORIGIN } from './src/logic/basemapHost.js';

/**
 * The page's security policy. It lets the page run, show and contact only what CANTRE needs, so
 * an injected script, or a library that starts to report somewhere, is stopped by the browser:
 * - scripts, styles and workers only from this site, and none written into the page;
 * - pictures from this site, and the `data:` and `blob:` pictures the map library makes itself;
 * - connections only to this site and the basemap host. The browser refuses any other address.
 *
 * It is a `<meta>` tag because GitHub Pages cannot send the header. A meta policy cannot forbid
 * framing (`frame-ancestors`), and it does not cover what the map's worker asks for by itself. So
 * the map's requests are also checked one by one (`allowedMapUrl` in src/logic/mapdata.ts).
 */
export const CONTENT_SECURITY_POLICY = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data: blob:",
  `connect-src 'self' ${BASEMAP_ORIGIN}`,
  "worker-src 'self'",
  "manifest-src 'self'",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ');

/**
 * Vite plugin: puts the policy first in the built page's head, before anything it governs. Only
 * in a build, because the development server needs scripts written into the page.
 */
export function cspPlugin(): Plugin {
  return {
    name: 'cantre-content-security-policy',
    apply: 'build',
    transformIndexHtml: () => [
      {
        tag: 'meta',
        attrs: { 'http-equiv': 'Content-Security-Policy', content: CONTENT_SECURITY_POLICY },
        injectTo: 'head-prepend',
      },
    ],
  };
}
