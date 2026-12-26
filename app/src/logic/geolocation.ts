import { MATCH_CONFIG } from '@cantre/core';
import type { Fix, MatchEvent } from '@cantre/core';

/**
 * Geolocation adapter: turns the browser's position callbacks into matcher events (spec §6).
 *
 * Privacy: positions go only to `onEvent` (the matcher, in memory). Nothing here stores,
 * logs or sends a position.
 *
 * The app is the only place the clock is read: `nowMs` is injected (the app passes
 * `Date.now`), and `@cantre/core` stays clock-free.
 */

/** The parts of `GeolocationPosition` the adapter reads (structural, so tests need no DOM). */
export type GeoPositionLike = {
  readonly coords: {
    /** Degrees, WGS84. */
    readonly latitude: number;
    readonly longitude: number;
    /** Horizontal accuracy radius in metres, as the device reports it. */
    readonly accuracy: number;
    /** Degrees clockwise from true north, or null when unknown. */
    readonly heading: number | null;
    /** Metres per second, or null when unknown. */
    readonly speed: number | null;
  };
  /** Epoch milliseconds (the device's clock at the time of the fix). */
  readonly timestamp: number;
};

/** The parts of `GeolocationPositionError` the adapter reads. */
export type GeoErrorLike = { readonly code: number; readonly message: string };

/** The parts of `Geolocation` the adapter uses. The real `navigator.geolocation` fits. */
export type GeoLike = {
  watchPosition(
    success: (position: GeoPositionLike) => void,
    error?: ((error: GeoErrorLike) => void) | null,
    options?: PositionOptions,
  ): number;
  clearWatch(id: number): void;
};

/** `GeolocationPositionError.code` values (W3C Geolocation API). */
const PERMISSION_DENIED = 1;
const TIMEOUT = 3;

/**
 * Stops the watch when called (safe to call twice). `droppedFutureFixes` counts the fixes
 * dropped so far because their timestamp was too far ahead of the clock.
 */
export type FixWatch = (() => void) & { readonly droppedFutureFixes: number };

/** Ask for a fresh, high-accuracy position each time; give up on one reading after 10 s. */
const WATCH_OPTIONS: PositionOptions = Object.freeze({
  enableHighAccuracy: true,
  maximumAge: 0,
  timeout: 10_000,
});

/** A heading or speed counts only when the device gave a finite number (0 is a real value). */
const finiteOrNull = (value: number | null): number | null =>
  value !== null && Number.isFinite(value) ? value : null;

/** Map a device position to a matcher fix. Optional fields are left out, never set to 0. */
function toFix(position: GeoPositionLike): Fix {
  const heading = finiteOrNull(position.coords.heading);
  const speed = finiteOrNull(position.coords.speed);
  return {
    lat: position.coords.latitude,
    lon: position.coords.longitude,
    timestampMs: position.timestamp,
    accuracyM: position.coords.accuracy,
    // W3C Geolocation defines heading in [0, 360) degrees and speed in non-negative m/s.
    // A device sentinel (for example -1) must never break a tie between routes.
    ...(heading !== null && heading >= 0 && heading < 360 ? { headingDeg: heading } : {}),
    ...(speed !== null && speed >= 0 ? { speedMps: speed } : {}),
  };
}

/** Nobody answers the browser's question within this time (ms): a faster refusal came unasked. */
const UNASKED_MS = 500;

/** Whether the page's own `navigator.geolocation` has been refused since the app started. */
let pageRefused = false;

/** What asks in place of the page from then on, until it is refused as well (`newFrame`). */
let frame: HTMLIFrameElement | undefined;

/**
 * A new, empty and hidden frame, for its `navigator.geolocation`. Safari's engine keeps a refusal
 * for as long as the refused object lives. It then refuses every request of the page at once, also
 * after the user has allowed the location, and asks again only for a new object. A reload would
 * give one too, but it clears the route lock (D6).
 */
function newFrame(): HTMLIFrameElement {
  const created = document.createElement('iframe');
  created.hidden = true;
  document.body.append(created);
  return created;
}

/** Whether the browser says that the user has allowed the location. Some cannot say. */
async function browserAllows(): Promise<boolean> {
  try {
    return (await navigator.permissions.query({ name: 'geolocation' })).state === 'granted';
  } catch {
    return false;
  }
}

/**
 * Start watching the device position and feed the matcher.
 * Pass undefined for the browser device, null for an unavailable device. A retry
 * inherits the session's permission until the new watch shows that the location is allowed.
 * When the browser refuses a retry without asking the user, a frame asks instead (`newFrame`).
 *
 * - A position becomes `{ type: 'fix', fix }`.
 * - `PERMISSION_DENIED` becomes `permission: denied`. `permission: granted` follows at the first
 *   sign that the location is allowed again, because the matcher ignores fixes while denied, and
 *   the counter would go on asking the user to allow it. A browser looks for a position only when
 *   it may. So any position is such a sign, also one with a wrong time, and so is any other error,
 *   except a timeout that came before the user has answered.
 * - A timeout becomes `locationError: TIMEOUT`; every other error `locationError: UNAVAILABLE`.
 * - A fix whose timestamp is more than `MATCH_CONFIG.futureFixToleranceMs` (ms) ahead of
 *   `nowMs()` is dropped before the matcher sees it, and counted (`droppedFutureFixes`);
 *   `onDropped` receives the running count. A fix exactly at the tolerance is kept.
 */
export function watchFixes(
  geo: GeoLike | null | undefined,
  nowMs: () => number,
  onEvent: (event: MatchEvent) => void,
  onDropped?: (total: number) => void,
  initialPermission: 'granted' | 'denied' = 'granted',
): FixWatch {
  let dropped = 0;
  let denied = initialPermission === 'denied';
  let stopped = false;

  const allowed = (): void => {
    if (!denied) return;
    denied = false;
    onEvent({ type: 'permission', state: 'granted' });
  };
  const success = (position: GeoPositionLike): void => {
    if (stopped) return;
    allowed();
    if (position.timestamp - nowMs() > MATCH_CONFIG.futureFixToleranceMs) {
      dropped += 1;
      onDropped?.(dropped);
      return;
    }
    onEvent({ type: 'fix', fix: toFix(position) });
  };
  let device: GeoLike | null | undefined;
  let watchId: number | undefined;
  let askedMs = 0;
  let throughFrame = false;
  const failure = ({ code }: GeoErrorLike): void => {
    if (stopped) return;
    if (code !== PERMISSION_DENIED) {
      const report = (): void => {
        onEvent({ type: 'locationError', code: code === TIMEOUT ? 'TIMEOUT' : 'UNAVAILABLE' });
      };
      // Safari's engine starts the 10 s when the user has allowed the location. Chromium, which
      // needs no frame, starts them at once, so its question can still be open after them.
      if (throughFrame || code !== TIMEOUT) allowed();
      else if (denied)
        void browserAllows().then((yes) => {
          if (!yes || !denied || stopped) return;
          allowed();
          report();
        });
      report();
      return;
    }
    if (throughFrame) {
      frame?.remove();
      frame = undefined;
    } else if (geo === undefined) {
      if (pageRefused && nowMs() - askedMs < UNASKED_MS) {
        throughFrame = true;
        const { contentWindow } = (frame ??= newFrame());
        watch(() => contentWindow?.navigator.geolocation);
        return;
      }
      pageRefused = true;
    }
    denied = true;
    onEvent({ type: 'permission', state: 'denied' });
  };

  // Either reading the site API or registering the watch can fail synchronously.
  // Keep the map and manual lookup available even when location is blocked.
  const watch = (read: () => GeoLike | null | undefined): void => {
    try {
      device = read();
      askedMs = nowMs();
      if (device) watchId = device.watchPosition(success, failure, WATCH_OPTIONS);
      else onEvent({ type: 'locationError', code: 'UNAVAILABLE' });
    } catch (error) {
      // By its name alone: an error from a frame is no instance of this page's own Error.
      const name = (error as Partial<Error> | undefined)?.name ?? '';
      if (['SecurityError', 'NotAllowedError'].includes(name)) {
        onEvent({ type: 'permission', state: 'denied' });
      } else {
        onEvent({ type: 'locationError', code: 'UNAVAILABLE' });
      }
    }
  };
  watch(() => (geo === undefined ? navigator.geolocation : geo));

  const stop = (): void => {
    if (!stopped) {
      stopped = true;
      // A browser can still deliver an already queued callback after clearWatch.
      if (watchId !== undefined) device?.clearWatch(watchId);
    }
  };
  Object.defineProperty(stop, 'droppedFutureFixes', { get: () => dropped });
  return stop as FixWatch;
}
