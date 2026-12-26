import { beforeEach, describe, expect, it } from 'vitest';
import { setLang } from '../../src/i18n/index.js';
import { findBySubdivision, hasMileage, parseMilepost, pinText } from '../../src/logic/find.js';
import {
  missingMileage,
  parseSearch,
  searchCatalogue,
  searchMatches,
} from '../../src/logic/search.js';
import { chain, interval, net, ORIGIN } from './netfixture.js';

beforeEach(() => {
  setLang('en');
});

describe('search input', () => {
  it('accepts names, companies, optional MP, zero, decimal comma and French PM', () => {
    expect(parseSearch('River Valley')).toEqual({ kind: 'name', name: 'River Valley', mp: null });
    for (const text of ['Alpha 11.5', 'Alpha  MP 11,5', ' Alpha pm11.5 ']) {
      expect(parseSearch(text)).toEqual({ kind: 'name', name: 'Alpha', mp: 11.5 });
    }
    for (const word of ['mile', 'Miles', 'milepost', 'mille', 'milles', 'point milliaire']) {
      expect(parseSearch(`Alpha ${word} 11.5`), word).toMatchObject({ name: 'Alpha', mp: 11.5 });
    }
    expect(parseSearch('CN Valley 0')).toEqual({ kind: 'name', name: 'CN Valley', mp: 0 });
    expect(parseMilepost('9'.repeat(400))).toBeNull();
  });
  it('recognises a milepost without a name, a number that nearly every line has', () => {
    for (const text of [
      'MP 12.5',
      'mp12.5',
      'M.P. 12',
      'PM 12,5',
      'Mile 12',
      'point milliaire 12,5',
    ])
      expect(parseSearch(text), text).toEqual({ kind: 'mpOnly' });
    expect(parseSearch('MP')).toMatchObject({ kind: 'name', name: 'MP' });
    expect(parseSearch('Mile End 12')).toMatchObject({ kind: 'name', name: 'Mile End', mp: 12 });
  });
  it('accepts pasted coordinates, with a decimal point or French decimal commas', () => {
    for (const text of [
      '51.5, -102.3',
      '51.5,-102.3',
      '51.5 -102.3',
      '51,5 −102,3',
      '51,5; -102,3',
    ]) {
      expect(parseSearch(text)).toEqual({ kind: 'coordinates', at: { lat: 51.5, lon: -102.3 } });
    }
  });
  it('rejects swapped, incomplete, positive-west and outside-envelope points', () => {
    for (const text of ['-102.3, 51.5', '51.5,', '51.5, 102.3', '0, 0', '50 -100 20']) {
      expect(parseSearch(text).kind).toBe('invalid');
    }
  });
  it('recognises degrees and minutes, so that the app can say which format it takes', () => {
    for (const text of ['52°07′12″N 106°40′W', '52.13° N, 106.67° W', 'N52 07.2 W106 40.1']) {
      expect(parseSearch(text).kind, text).toBe('invalid');
    }
    expect(parseSearch('N52').kind).toBe('name');
  });
});

const crossing = interval('x', 'north', [
  [0, 10],
  [1000, 11],
]);
const opposite = interval('y', 'south', [
  [0, 11.5],
  [1000, 10],
]);
const network = net({
  chains: [
    chain('north', 'north-id', 'Rivière Est', 0, 3000),
    chain('south', 'north-id', 'Rivière Est', 0, 1000, 8),
    chain('other', 'east-id', 'Rivière Est', 0, 500),
  ],
  segments: [
    {
      key: 'spur',
      chainId: null,
      trackClass: 'Spur',
      status: 'Operational',
      subdivisionNid: 'spur-id',
      subdivisionName: 'Willow',
      operator: 'Canadian Pacific',
      geoAccuracyM: null,
      pts: [ORIGIN, ORIGIN],
    },
  ],
  intervals: [
    crossing,
    { ...opposite, anchors: opposite.anchors.map((a) => ({ ...a, tier: 'unverified' as const })) },
    interval('z', 'north', [
      [2000, 12.5],
      [3000, 13],
    ]),
  ],
});

describe('names written in another way', () => {
  const rows = searchCatalogue(
    net({
      chains: [
        chain('a', 'a', 'St-Laurent', 0, 500),
        chain('b', 'b', 'Fort St. John', 0, 500),
        chain('c', 'c', 'Sainte-Rose', 0, 500),
        { ...chain('d', 'd', 'Kingston', 0, 500), operators: ['GO'] },
      ],
    }),
  );
  const names = (text: string) => searchMatches(rows, text).map((row) => row.option.name);

  it('takes Saint for St and Sainte for Ste, from the first letters on, and the reverse', () => {
    for (const text of ['Saint-Laurent', 'saint laur', 'St-Laurent', 'st. laurent']) {
      expect(names(text), text).toEqual(['St-Laurent']);
    }
    expect(names('sai')).toEqual(['Fort St. John', 'Sainte-Rose', 'St-Laurent']);
    expect(names('Fort Saint John')).toEqual(['Fort St. John']);
    expect(names('Ste Rose')).toEqual(['Sainte-Rose']);
  });

  it('knows the two large railways by their French names, in either language', () => {
    for (const lang of ['en', 'fr'] as const) {
      setLang(lang);
      expect(names('Canadien National')).toHaveLength(3);
      expect(names('Canadien Pacifique')).toHaveLength(0);
    }
  });

  it('finds a line without a name by the words that stand for it', () => {
    const unnamed = searchCatalogue(net({ chains: [chain('n', 'None', 'None', 0, 500)] }));
    expect(searchMatches(unnamed, 'unnamed')).toHaveLength(1);
    expect(unnamed[0]?.option.label).toBe('Unnamed line (CN)');
  });
});

describe('map catalogue independent of the GPS picker', () => {
  it('preserves distinct identities, includes uncalibrated spurs and searches operator aliases', () => {
    const rows = searchCatalogue(network);
    const both = searchMatches(rows, '  est CN riviere  ');
    expect(both).toHaveLength(2);
    expect(both.every((row) => row.duplicate)).toBe(true);
    expect(new Set(both.map((row) => row.option.label)).size).toBe(2);
    expect(searchMatches(rows, 'CPR')[0]?.option.name).toBe('Willow');
    expect(searchMatches(rows, 'Canadian Pacific')[0]?.option.name).toBe('Willow');
    expect(searchMatches(rows, 'unknown')).toHaveLength(0);
    expect(hasMileage(network, 'spur-id')).toBe(false);
    expect(hasMileage(network, 'north-id')).toBe(true);
    expect(hasMileage(network, 'east-id')).toBe(false);
    expect(hasMileage(net(), 'north-id')).toBe(false);
  });
  it('unions overlapping MP ranges for display only and explains gaps, bounds and missing mileage', () => {
    const ranges =
      searchCatalogue(network).find((row) => row.option.nid === 'north-id')?.ranges ?? [];
    expect(ranges).toEqual([
      { from: 10, to: 11.5 },
      { from: 12.5, to: 13 },
    ]);
    const reversed = { ...network, intervals: [...network.intervals].reverse() };
    expect(searchCatalogue(reversed).find((row) => row.option.nid === 'north-id')?.ranges).toEqual(
      ranges,
    );
    expect(missingMileage(ranges, 12)).toContain('between MP 11.50 and MP 12.50');
    expect(missingMileage(ranges, 9)).toContain('No calibrated range');
    expect(missingMileage([], 12)).toContain('no milepost data');
    expect(findBySubdivision(network, 'north-id', 12).kind).toBe('none');
    setLang('fr');
    expect(missingMileage(ranges, 12)).toContain('11,50');
  });
  it('keeps both positions and their own bracket tiers, including decreasing MP', () => {
    const found = findBySubdivision(network, 'north-id', 10.375);
    if (found.kind !== 'pins' || !found.pins[0]) throw new Error('expected pins');
    expect(found.pins.map((p) => p.tier)).toEqual(['posted', 'unverified']);
    expect(pinText(found.pins[0], 10.375)).toContain('MP 10.375');
  });
  it('uses the original interval when a mileage reset shares an endpoint', () => {
    const n = net({
      ...network,
      intervals: [
        crossing,
        {
          ...opposite,
          chainId: 'north',
          anchors: opposite.anchors.map((a) => ({
            ...a,
            s: a.s + 1000,
            mp: a.mp + 20,
            tier: 'tc' as const,
          })),
        },
      ],
    });
    const before = findBySubdivision(n, 'north-id', 11);
    const after = findBySubdivision(n, 'north-id', 31.5);
    expect(before).toMatchObject({ kind: 'pins', pins: [{ tier: 'posted' }] });
    expect(after).toMatchObject({ kind: 'pins', pins: [{ tier: 'tc' }] });
  });
});
