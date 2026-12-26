import { beforeEach, describe, expect, it } from 'vitest';
import type { NetworkSegment } from '@cantre/core';
import { setLang } from '../../src/i18n/index.js';
import { lineName, noMilepostText, outOfService } from '../../src/logic/tracks.js';
import { ORIGIN, net } from './netfixture.js';

beforeEach(() => {
  setLang('en');
});

const segment = (key: string, status: string): NetworkSegment => ({
  key,
  chainId: null,
  trackClass: 'Main',
  status,
  subdivisionNid: 's',
  subdivisionName: 'Old Main',
  operator: 'CN',
  geoAccuracyM: null,
  pts: [ORIGIN, ORIGIN],
});
const network = net({
  segments: [
    segment('open', 'Operational'),
    segment('closed', 'Discontinued'),
    segment('new', 'Under Construction'),
    segment('unsure', 'Unknown'),
  ],
});
const on = (segmentKey: string | null) => ({ segmentKey });

describe('lineName', () => {
  it('names a line that the source leaves without a name, in the language of the app', () => {
    for (const raw of ['None', 'Unknown', 'unknown', '-1', '', '  ']) {
      expect(lineName(raw), raw).toBe('Unnamed line');
    }
    expect(lineName('Sutherland')).toBe('Sutherland');
    setLang('fr');
    expect(lineName('None')).toBe('Ligne sans nom');
  });
});

describe('outOfService', () => {
  it('says that the source calls a track discontinued or under construction', () => {
    expect(outOfService(network, on('closed'))).toBe('discontinued');
    expect(outOfService(network, on('new'))).toBe('under construction');
    expect(outOfService(network, on('open'))).toBeNull();
    expect(outOfService(network, on('unsure'))).toBeNull();
    expect(outOfService(network, on(null))).toBeNull();
  });
});

describe('noMilepostText', () => {
  it('gives the reason of the core', () => {
    expect(
      noMilepostText(network, on(null), { milepost: null, reasons: ['DISCONTINUITY_GAP'] }),
    ).toBe('The milepost numbering has a gap here, so no value is calculated across it.');
  });

  it('says so past the first or last reference point, where the core gives no reason', () => {
    for (const reason of ['BEFORE_FIRST_ANCHOR', 'AFTER_LAST_ANCHOR'] as const) {
      expect(
        noMilepostText(network, on(null), {
          milepost: { kind: 'uncalibrated', reason },
          reasons: [],
        }),
      ).toBe('Past the last reference point on this line, so it has no milepost here.');
    }
  });

  it('does not call a discontinued line "not part of a connected route"', () => {
    const reading = { milepost: null, reasons: ['UNCHAINED_TRACK'] } as const;
    expect(noMilepostText(network, on('closed'), reading)).toBe(
      'Discontinued in the source data, so it has no milepost.',
    );
    expect(noMilepostText(network, on('new'), reading)).toBe(
      'Under construction in the source data, so it has no milepost.',
    );
    expect(noMilepostText(network, on('open'), reading)).toBe(
      'This track is not part of a connected route, so it has no milepost of its own.',
    );
  });

  it('is null when there is a milepost', () => {
    const lower = { id: 'a', s: 0, mp: 1, source: 'markerpost', tier: 'posted' } as const;
    const milepost = {
      kind: 'calibrated',
      mp: 1,
      lower,
      upper: { ...lower, id: 'b', s: 10 },
      intervalLengthM: 10,
    } as const;
    expect(noMilepostText(network, on(null), { milepost, reasons: [] })).toBeNull();
  });
});
