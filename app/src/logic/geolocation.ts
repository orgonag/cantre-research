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

/**
 * Start watching the device position and feed the matcher.
 * Pass undefined for the browser device, null for an unavailable device. A retry
 * inherits the session's permission until the new watch actually gets a position.
 *
 * - A position becomes `{ type: 'fix', fix }`.
 * - `PERMISSION_DENIED` becomes `permission: denied`; the first position after a denial is
 *   preceded by `permission: granted`, because the matcher ignores fixes while denied.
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

  const success = (position: GeoPositionLike): void => {
    if (stopped) return;
    if (position.timestamp - nowMs() > MATCH_CONFIG.futureFixToleranceMs) {
      dropped += 1;
      onDropped?.(dropped);
      return;
    }
    if (denied) {
      denied = false;
      onEvent({ type: 'permission', state: 'granted' });
    }
    onEvent({ type: 'fix', fix: toFix(position) });
  };
  const failure = ({ code }: GeoErrorLike): void => {
    if (stopped) return;
    if (code === PERMISSION_DENIED) {
      denied = true;
      onEvent({ type: 'permission', state: 'denied' });
      return;
    }
    onEvent({ type: 'locationError', code: code === TIMEOUT ? 'TIMEOUT' : 'UNAVAILABLE' });
  };

  // Either reading the site API or registering the watch can fail synchronously.
  // Keep the map and manual lookup available even when location is blocked.
  let device: GeoLike | null | undefined;
  let watchId: number | undefined;
  try {
    device = geo === undefined ? navigator.geolocation : geo;
    if (device) watchId = device.watchPosition(success, failure, WATCH_OPTIONS);
    else onEvent({ type: 'locationError', code: 'UNAVAILABLE' });
  } catch (error) {
    if (error instanceof Error && ['SecurityError', 'NotAllowedError'].includes(error.name)) {
      onEvent({ type: 'permission', state: 'denied' });
    } else {
      onEvent({ type: 'locationError', code: 'UNAVAILABLE' });
    }
  }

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
