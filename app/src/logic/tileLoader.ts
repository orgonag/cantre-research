import { stallGuard } from '@cantre/data-client';
import { retryDelayMs } from './offline.js';

/** A tile as the map library takes it, or the status when the host does not have it. */
export type TileAnswer =
  | {
      readonly data: ArrayBuffer;
      readonly cacheControl: string | null;
      readonly expires: string | null;
    }
  | { readonly status: number; readonly statusText: string };

export type TileLoader = {
  /** Loads the tile at `url`. It goes on until the tile is here or `signal` says that the map does
   * not need it any more. */
  readonly load: (
    url: string,
    headers: Readonly<Record<string, string>> | undefined,
    signal: AbortSignal,
  ) => Promise<TileAnswer>;
  /** The connection or the user is back: ask for every missing tile at once, and then with the
   * short waits again. */
  readonly again: () => void;
  /** The basemap goes: ask for nothing more. */
  readonly stop: () => void;
};

type Waiting = { readonly go: () => void; readonly soon: () => void };

/** How a load ends that nobody waits for any more. The library knows it by this name. It sends the
 * error to its worker, which not every browser can do with the `DOMException` of the request. */
const givenUp = (): Error => Object.assign(new Error('AbortError'), { name: 'AbortError' });

/** Reads a tile to its end. `progress` is called for each part. */
async function readAll(answer: Response, progress: () => void): Promise<ArrayBuffer> {
  const parts: Uint8Array<ArrayBuffer>[] = [];
  const reader = answer.body?.getReader();
  for (let part = await reader?.read(); part?.value; part = await reader?.read()) {
    progress();
    parts.push(part.value);
  }
  return new Blob(parts).arrayBuffer();
}

/**
 * Loads the basemap's tiles. The map library asks for a tile once. When it does not come, as in a
 * dead spot, that part of the map stays without roads for as long as it is in view. So the app
 * loads the tiles itself, and asks for a missing one again on the waits of {@link retryDelayMs}.
 * For the library such a tile is still on its way, so it goes on showing the coarser one that
 * stands in.
 */
export function tileLoader(
  request: (url: string, init: RequestInit) => Promise<Response> = (url, init) => fetch(url, init),
): TileLoader {
  /** Ends one call of `load` each. */
  const loads = new Set<() => void>();
  /** The tiles that did not come and are not being asked for at the moment. */
  const waiting = new Set<Waiting>();
  /** How often something has said that the connection may work again: a tile that came, or a return
   * of the connection or of the user. After it a tile that fails begins with the short waits. */
  let signs = 0;

  /** One attempt. Null when the tile may still come: the connection failed or broke off, nothing
   * came for 30 s, or the host is overloaded or broken. Also when `signal` ended it. */
  const attempt = async (
    url: string,
    headers: Readonly<Record<string, string>> | undefined,
    signal: AbortSignal,
  ): Promise<TileAnswer | null> => {
    if (signal.aborted) return null;
    const guard = stallGuard(signal);
    try {
      const answer = await request(url, { ...(headers && { headers }), signal: guard.signal });
      if (answer.status === 429 || answer.status >= 500) return null;
      if (!answer.ok) return { status: answer.status, statusText: answer.statusText };
      guard.progress();
      return {
        data: await readAll(answer, guard.progress),
        cacheControl: answer.headers.get('Cache-Control'),
        expires: answer.headers.get('Expires'),
      };
    } catch {
      return null;
    } finally {
      guard.end();
    }
  };

  const pause = (failures: number, signal: AbortSignal): Promise<void> =>
    new Promise((resolve) => {
      const go = (): void => {
        clearTimeout(timer);
        signal.removeEventListener('abort', go);
        waiting.delete(tile);
        resolve();
      };
      let timer = setTimeout(go, retryDelayMs(failures));
      let isSoon = failures === 1;
      const soon = (): void => {
        if (isSoon) return;
        isSoon = true;
        clearTimeout(timer);
        timer = setTimeout(go, retryDelayMs(1));
      };
      const tile: Waiting = { go, soon };
      waiting.add(tile);
      signal.addEventListener('abort', go);
      if (signal.aborted) go();
    });

  return {
    load: async (url, headers, signal) => {
      const controller = new AbortController();
      const end = (): void => {
        controller.abort();
      };
      if (signal.aborted) end();
      signal.addEventListener('abort', end);
      loads.add(end);
      try {
        let failures = 0;
        let seen = signs;
        for (;;) {
          const answer = await attempt(url, headers, controller.signal);
          if (controller.signal.aborted) throw givenUp();
          if (answer !== null) {
            // The connection works, so the others need not wait for minutes any more.
            signs += 1;
            for (const tile of waiting) tile.soon();
            return answer;
          }
          failures = seen === signs ? failures + 1 : 1;
          seen = signs;
          await pause(failures, controller.signal);
        }
      } finally {
        signal.removeEventListener('abort', end);
        loads.delete(end);
      }
    },
    again: () => {
      signs += 1;
      for (const tile of waiting) tile.go();
    },
    stop: () => {
      for (const end of loads) end();
    },
  };
}
