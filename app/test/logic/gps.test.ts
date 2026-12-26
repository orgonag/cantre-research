import { describe, expect, it } from 'vitest';
import type { Fix, MatchReason, Result } from '@cantre/core';
import { gpsStateOf, positionTrouble } from '../../src/logic/gps.js';

const NOW = 1_700_000_000_000;
const fix = (over: Partial<Fix> = {}): Fix => ({
  lat: 52.1,
  lon: -106.6,
  accuracyM: 5,
  timestampMs: NOW,
  ...over,
});
const abroad = fix({ lat: 40.7, lon: -74 });

describe('positionTrouble', () => {
  it('blames the clock after three positions in a row from the future', () => {
    const watch = positionTrouble();
    watch.future();
    watch.future();
    expect(watch.trouble).toBeNull();
    watch.future();
    expect(watch.trouble).toBe('clock');
  });

  it('blames the clock after three positions in a row that arrive more than 15 s old', () => {
    const watch = positionTrouble();
    const late = (ageMs: number): void => {
      watch.heard(fix(), null, NOW + ageMs);
    };
    for (let i = 0; i < 4; i += 1) late(15_000);
    expect(watch.trouble).toBeNull();
    late(15_001);
    late(15_001);
    expect(watch.trouble).toBeNull();
    late(15_001);
    expect(watch.trouble).toBe('clock');
  });

  it('counts only an unbroken row, and takes the blame back with the first good position', () => {
    const watch = positionTrouble();
    watch.future();
    watch.future();
    watch.heard(fix(), null, NOW);
    watch.future();
    watch.future();
    expect(watch.trouble).toBeNull();
    watch.future();
    expect(watch.trouble).toBe('clock');
    watch.heard(fix(), null, NOW);
    expect(watch.trouble).toBeNull();
  });

  it('names a position outside Canada at once, until one inside arrives', () => {
    const watch = positionTrouble();
    watch.heard(abroad, 'FIX_IGNORED_INVALID', NOW);
    expect(watch.trouble).toBe('outside');
    watch.heard(fix(), null, NOW);
    expect(watch.trouble).toBeNull();
  });

  it.each([
    ['no numbers', fix({ lat: Number.NaN })],
    ['a bad accuracy inside Canada', fix({ accuracyM: -1 })],
    ['a latitude that does not exist', fix({ lat: 95 })],
  ])('does not call a refused position with %s "outside Canada"', (_what, odd) => {
    const watch = positionTrouble();
    watch.heard(odd, 'FIX_IGNORED_INVALID', NOW);
    expect(watch.trouble).toBeNull();
  });
});

describe('gpsStateOf', () => {
  const result = (status: Result['status'], ...reasons: MatchReason[]) => ({ status, reasons });

  it('is live for every status that has a current position', () => {
    for (const status of ['MATCHED', 'OFF_NETWORK', 'NO_COVERAGE', 'AMBIGUOUS_ROUTE'] as const) {
      expect(gpsStateOf(result(status), null)).toBe('live');
      expect(gpsStateOf(result(status), 'clock')).toBe('live');
    }
  });

  it('tells waiting, lost, failed and blocked apart', () => {
    expect(gpsStateOf(result('NO_FIX', 'NO_FIX_YET'), null)).toBe('waiting');
    expect(gpsStateOf(result('STALE', 'FIX_STALE'), null)).toBe('stale');
    expect(gpsStateOf(result('NO_FIX', 'LOCATION_UNAVAILABLE'), null)).toBe('failed');
    expect(gpsStateOf(result('NO_PERMISSION', 'PERMISSION_DENIED'), null)).toBe('blocked');
  });

  it('gives the reason why positions cannot be used, but a denied permission comes first', () => {
    expect(gpsStateOf(result('NO_FIX', 'NO_FIX_YET'), 'clock')).toBe('clock');
    expect(gpsStateOf(result('STALE', 'FIX_STALE'), 'clock')).toBe('clock');
    expect(gpsStateOf(result('NO_FIX', 'NO_FIX_YET'), 'outside')).toBe('outside');
    expect(gpsStateOf(result('NO_PERMISSION', 'PERMISSION_DENIED'), 'outside')).toBe('blocked');
  });
});
