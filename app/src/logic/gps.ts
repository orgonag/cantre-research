import { CANADA_ENVELOPE, MATCH_CONFIG } from '@cantre/core';
import type { Fix, MatchReason, Result } from '@cantre/core';

/**
 * What the counter says about the GPS. The matcher only reports that there is no position, or an
 * old one. Two causes do not pass by waiting, so they are named: a device clock that is wrong,
 * and a position outside Canada.
 */

/** So many positions in a row must disagree with the clock before it is blamed: a single one can
 * be early or late by itself, for example just after the phone was unlocked. */
const ODD_IN_A_ROW = 3;

export type PositionTrouble = 'clock' | 'outside';

/** `live`: a current position. All others: why there is none. */
export type GpsState = 'live' | 'waiting' | 'stale' | 'blocked' | 'failed' | PositionTrouble;

/** Degrees. A real place on the globe that the matcher refuses, because v1 covers Canada only. */
function isAbroad({ lat, lon }: Fix): boolean {
  const { minLat, maxLat, minLon, maxLon } = CANADA_ENVELOPE;
  const onGlobe = Math.abs(lat) <= 90 && Math.abs(lon) <= 180; // false for NaN too
  return onGlobe && (lat < minLat || lat > maxLat || lon < minLon || lon > maxLon);
}

/**
 * Watches the positions as they arrive for a cause that waiting does not cure. It keeps a count
 * and a verdict, never a position.
 *
 * The matcher takes no position whose time is more than 1 s in the future (ruling R20) and calls
 * one older than 15 s historical. A phone gets the time of a position from the satellites, so a
 * clock that is a few seconds slow, or 15 s fast, makes every position unusable.
 */
export function positionTrouble(): {
  /** A position was dropped because its time is in the future. */
  readonly future: () => void;
  /** A position reached the matcher; `refused` is its reason for not using it, or null. */
  readonly heard: (fix: Fix, refused: MatchReason | null, nowMs: number) => void;
  readonly trouble: PositionTrouble | null;
} {
  let odd = 0;
  let trouble: PositionTrouble | null = null;
  const oddTime = (): void => {
    odd += 1;
    if (odd >= ODD_IN_A_ROW) trouble = 'clock';
  };
  return {
    future: oddTime,
    heard: (fix, refused, nowMs) => {
      if (refused === 'FIX_IGNORED_INVALID' && isAbroad(fix)) trouble = 'outside';
      else if (nowMs - fix.timestampMs > MATCH_CONFIG.staleAfterMs) oddTime();
      else if (refused === null) {
        odd = 0;
        trouble = null;
      }
    },
    get trouble() {
      return trouble;
    },
  };
}

export function gpsStateOf(
  { status, reasons }: Pick<Result, 'status' | 'reasons'>,
  trouble: PositionTrouble | null,
): GpsState {
  if (status === 'NO_PERMISSION') return 'blocked';
  if (status !== 'STALE' && status !== 'NO_FIX') return 'live';
  if (trouble !== null) return trouble;
  if (status === 'STALE') return 'stale';
  return reasons.includes('LOCATION_UNAVAILABLE') ? 'failed' : 'waiting';
}
