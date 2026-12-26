import { stallGuard } from '@cantre/data-client';
import stylesUrl from 'maplibre-gl/dist/maplibre-gl.css?url';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';
import libraryUrl from 'maplibre-gl/dist/maplibre-gl.mjs?url';
import { thrownIn } from '../logic/errorCode.js';
import type { Thrown } from '../logic/errorCode.js';

export type MapLibrary = typeof import('maplibre-gl');

/** Whether the library made this error, not the app's code that it had called. */
export const fromMapLibrary = (event: Thrown): boolean =>
  thrownIn(new URL(libraryUrl, location.href).href, import.meta.url, event);

/**
 * Reads the three files to their end, so that the browser has them in its cache. Fails when one
 * of them does not arrive, or when none has sent anything for 30 s. Either way nothing is left
 * open that the next try would have to wait for.
 */
async function download(): Promise<void> {
  const guard = stallGuard();
  try {
    await Promise.all(
      [libraryUrl, stylesUrl, workerUrl].map(async (url) => {
        const file = await fetch(url, { signal: guard.signal });
        if (!file.ok || !file.body) throw new Error('a map file could not be loaded');
        const reader = file.body.getReader();
        do guard.progress();
        while (!(await reader.read()).done);
      }),
    );
  } finally {
    guard.end();
  }
}

/** How often the library could not be started. */
let failures = 0;

async function start(): Promise<MapLibrary> {
  // Safari does not ask again for a module that once failed, as long as the page is open, so
  // another try needs another address. The part after "#" is not sent: for the server, the
  // browser's cache and the service worker it stays the same file.
  const address = failures === 0 ? libraryUrl : `${libraryUrl}#${String(failures)}`;
  try {
    return (await import(/* @vite-ignore */ address)) as MapLibrary;
  } catch (error) {
    failures += 1;
    throw error;
  }
}

/** Adds the style sheet to the page and waits until it applies. */
function addStyles(): Promise<void> {
  return new Promise((resolve, reject) => {
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = stylesUrl;
    link.onload = () => {
      resolve();
    };
    link.onerror = () => {
      link.remove();
      reject(new Error('the map styles could not be loaded'));
    };
    document.head.append(link);
  });
}

/**
 * MapLibre GL with its style sheet and its worker. Fails when a part is missing, and can then be
 * called again.
 *
 * Every file is asked for with `fetch` first, because the browser says too little by itself: a
 * module or a style sheet can stay without an answer for minutes, and the library starts its
 * worker on its own and only writes to the console when that file is missing.
 *
 * The three files are used as the package publishes them. The library needs no other file, except
 * that it expects the worker beside it under its original name. The built files have a hash in
 * their names, so it is given the worker's address.
 */
export async function loadMapLibrary(): Promise<MapLibrary> {
  await download();
  const [maplibre] = await Promise.all([start(), addStyles()]);
  maplibre.setWorkerUrl(workerUrl);
  return maplibre;
}
