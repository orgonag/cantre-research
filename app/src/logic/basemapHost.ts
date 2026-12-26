/**
 * The only other host this app may ever contact, and only while the basemap is on (decision D2).
 * Kept without imports, because the build reads it too: csp-plugin.ts writes it into the page's
 * security policy.
 */
export const BASEMAP_ORIGIN = 'https://tiles.openfreemap.org';
