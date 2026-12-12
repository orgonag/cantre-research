import { describe, expect, it } from 'vitest';
import { fromLocalM } from '@cantre/core';
import { createSession } from '../../src/logic/session.js';
import {
  mainlineSubdivisions,
  referenceLabels,
  trackDistance,
  filterSubdivisions,
  autoCandidate,
  mainlines,
} from '../../src/logic/mainlines.js';
import { chain, interval, net, ORIGIN } from './netfixture.js';
const a = chain('a', 's1', 'First', 0, 1000, 328);
const b = chain('b', 's2', 'Second', 0, 1000, 422);
const c = chain('c', 's3', 'Third', 0, 1000, 2400);
const spur = {
  key: 'spur',
  chainId: null,
  trackClass: 'Spur',
  status: 'Operational',
  subdivisionNid: 'spur',
  subdivisionName: 'Spur',
  operator: 'CN',
  geoAccuracyM: null,
  pts: chain('spur', 'spur', 'Spur', 0, 1000, 20).pts,
};
const sample = net({
  chains: [a, b, c],
  segments: [spur],
  intervals: [
    interval('ia', 'a', [
      [0, 113],
      [1000, 114],
    ]),
    interval('ic', 'c', [
      [0, 3],
      [1000, 4],
    ]),
  ],
});
const point = (x = 500, y = 0) => ({ ...fromLocalM(ORIGIN, { x, y }, ORIGIN.lat), accuracyM: 5 });

describe('nearest usable mainline and explicit alternatives', () => {
  it('bypasses a closer spur, lists an uncalibrated mainline and selects the closest usable one', () => {
    const found = mainlines(sample, point(), null);
    expect(found.selected?.candidate.chainId).toBe('a');
    expect(found.selected?.candidate.residualM).toBeCloseTo(328, 0);
    expect(found.selected?.milepost?.kind).toBe('calibrated');
    expect(found.choices.map((o) => o.candidate.chainId)).toEqual(['a', 'b', 'c']);
    expect(found.choices[1]?.milepost).toBeNull();
  });
  it('skips an uncalibrated closest mainline in Auto, but keeps it selectable', () => {
    const found = mainlines({ ...sample, intervals: sample.intervals.slice(1) }, point(), null);
    expect(found.selected?.candidate.chainId).toBe('c');
    expect(found.choices[0]?.candidate.chainId).toBe('a');
  });
  it('locks to a chosen route even without mileage and keeps other options available', () => {
    for (const lock of [
      { kind: 'chain', chainId: 'b' },
      { kind: 'subdivision', subdivisionNid: 's2' },
    ] as const) {
      const found = mainlines(sample, point(), lock);
      expect(found.selected?.candidate.chainId).toBe('b');
      expect(found.selected?.milepost).toBeNull();
      expect(found.choices.filter((o) => o.selected).map((o) => o.candidate.chainId)).toEqual([
        'b',
      ]);
      expect(found.choices).toHaveLength(3);
    }
    expect(mainlines(sample, point(), null).selected?.candidate.chainId).toBe('a');
  });
  it('does not silently replace a missing or non-mainline lock', () => {
    const found = mainlines(sample, point(), { kind: 'chain', chainId: 'missing' });
    expect(found.selected).toBeNull();
    expect(found.choices).toHaveLength(3);
    expect(found.choices.some((o) => o.selected)).toBe(false);
  });
  it('does not extrapolate; a manually selected gap remains unavailable', () => {
    const gap = {
      ...sample,
      intervals: [
        interval('lo', 'a', [
          [0, 1],
          [200, 2],
        ]),
        interval('hi', 'a', [
          [800, 8],
          [1000, 9],
        ]),
        ...sample.intervals.slice(1),
      ],
    };
    expect(mainlines(gap, point(), null).selected?.candidate.chainId).toBe('c');
    expect(mainlines(gap, point(), { kind: 'chain', chainId: 'a' }).selected?.reasons).toContain(
      'DISCONTINUITY_GAP',
    );
  });
  it('retains unverified calibration evidence', () => {
    const intervals = sample.intervals.map((i) => ({
      ...i,
      anchors: i.anchors.map((anchor) => ({ ...anchor, tier: 'unverified' as const })),
    }));
    expect(mainlines({ ...sample, intervals }, point(), null).selected?.tier).toBe('unverified');
  });
  it('returns the closest mainline without fabricating mileage when all are uncalibrated', () => {
    const found = mainlines({ ...sample, intervals: [] }, point(), null);
    expect(found.selected?.candidate.chainId).toBe('a');
    expect(found.selected?.milepost).toBeNull();
  });
  it('handles empty, spur-only and rapid-transit-only networks', () => {
    for (const n of [
      net(),
      net({ segments: [spur] }),
      net({ chains: [{ ...a, trackClasses: ['Rapid Transit'] }] }),
      net({ chains: [{ ...a, pts: [] }] }),
    ])
      expect(mainlines(n, point(), null)).toEqual({ selected: null, choices: [] });
  });
  it('expands beyond 10 km and always includes a distant locked route', () => {
    const distant = chain('d', 's4', 'Distant', 0, 1000, 50000);
    const n = net({
      chains: [a, distant],
      intervals: [
        interval('id', 'd', [
          [0, 40],
          [1000, 41],
        ]),
      ],
    });
    expect(mainlines(n, point(), null).selected?.candidate.chainId).toBe('d');
    const locked = mainlines({ ...sample, chains: [...sample.chains, distant] }, point(), {
      kind: 'chain',
      chainId: 'd',
    });
    expect(locked.selected?.candidate.chainId).toBe('d');
    expect(locked.choices.some((o) => o.candidate.chainId === 'd')).toBe(true);
  });
  it('deduplicates loaded pieces of a base chain without hiding distinct routes', () => {
    const found = mainlines(
      { ...sample, chains: [...sample.chains, { ...a, id: 'a#2' }] },
      point(),
      null,
    );
    expect(found.choices).toHaveLength(3);
  });
});

describe('automatic reference and subdivision selection', () => {
  const near = chain('near', 'first', 'Lac Bleu', 0, 1000, 1);
  const parallel = chain('parallel', 'other', 'Lac Bleu', 0, 1000, 5);
  const n = net({
    coverage: [{ south: 49, west: -101, north: 51, east: -99 }],
    chains: [near, parallel],
    intervals: [near, parallel].map(({ id }, i) =>
      interval(id, id, [
        [0, i * 10],
        [1000, i * 10 + 1],
      ]),
    ),
  });

  it('uses the strict match to resolve a near tie while preserving the closest geometry and locks', () => {
    const session = createSession(n, 'v1');
    const update = (y: number, timestampMs: number) => {
      const fix = { ...point(500, y), timestampMs };
      session.dispatch({ type: 'fix', fix });
      return session.result(timestampMs);
    };
    expect(update(25, 100).status).toBe('AMBIGUOUS_ROUTE');
    // The previous fix has to identify a single route before continuity can resolve the tie.
    const curving = net({
      ...n,
      chains: [
        chain('near', 'first', 'Lac Bleu', 0, 1000, -5),
        chain('parallel', 'other', 'Lac Bleu', 0, 1000, 10),
      ],
    });
    const tracker = createSession(curving, 'v1');
    tracker.dispatch({ type: 'fix', fix: { ...point(500, 12), timestampMs: 200 } });
    tracker.dispatch({ type: 'fix', fix: { ...point(), timestampMs: 300 } });
    const result = tracker.result(300);
    expect(result.reasons).toContain('CONTINUITY');
    const match = autoCandidate(result);
    const auto = mainlines(curving, point(), null, match);
    expect(auto.selected?.key).toBe('parallel');
    expect(referenceLabels(auto, result, 'mi').mode).toContain('Recent movement');
    expect(auto.choices[0]?.key).toBe('near');
    expect(
      mainlines(curving, point(), { kind: 'subdivision', subdivisionNid: 'first' }, match).selected
        ?.key,
    ).toBe('near');
    expect(autoCandidate(tracker.result(20000))).toBeNull();
    expect(autoCandidate(update(0, 400))).toBeNull();
    expect(autoCandidate({ ...result, reasons: ['CONTINUITY_HOLD'] })).toBeNull();
  });

  it('distinguishes a moving heading from a stationary compass at intersecting tracks', () => {
    const across = { ...parallel, pts: [-500, 0, 500].map((y) => point(505, y)) };
    const network = { ...n, chains: [near, across] };
    const fix = { ...point(), timestampMs: 123, headingDeg: 0 };
    function match(speedMps: number) {
      const session = createSession(network, 'v1');
      session.dispatch({ type: 'fix', fix: { ...fix, speedMps } });
      const result = session.result(123);
      const found = mainlines(network, fix, null, autoCandidate(result));
      return { key: found.selected?.key, ...referenceLabels(found, result, 'mi') };
    }
    expect(match(0)).toMatchObject({
      key: 'near',
      caption: 'REFERENCE MILEPOST',
      warning: 'Route uncertain · Choose route',
    });
    expect(match(15)).toMatchObject({
      key: 'parallel',
      mode: 'Auto · Direction of travel',
      warning: '',
    });
    expect(trackDistance(5, 'mi')).toEqual({ distance: '16', unit: 'ft' });
    expect(trackDistance(5, 'km')).toEqual({ distance: '5', unit: 'm' });
  });

  it('explains a nearer mainline without mileage or missing coverage', () => {
    const session = createSession(sample, 'v1');
    const fix = { ...point(500, 422), timestampMs: 100 };
    session.dispatch({ type: 'fix', fix });
    const found = mainlines(sample, fix, null);
    const labels = referenceLabels(found, session.result(100), 'km');
    expect(labels.warning).toContain('Second (0 m)');
    expect(labels.warning).toContain('Outside mapped coverage');
    expect(labels.mode).toContain('nearest available mileage');
  });

  it('does not use a farther pass or an uncalibrated chain as a preferred milepost', () => {
    const candidate = mainlines(n, point(), null).choices[1]?.candidate;
    if (!candidate) throw new Error('Missing parallel candidate');
    expect(mainlines(n, point(), null, { ...candidate, s: 800 }).selected?.key).toBe('near');
    expect(
      mainlines({ ...n, intervals: n.intervals.slice(0, 1) }, point(), null, candidate).selected
        ?.key,
    ).toBe('near');
  });

  it('a subdivision lock follows the closest section of that identity only, even across a gap', () => {
    const network = {
      ...n,
      chains: [near, parallel, chain('next', 'first', 'Lac Bleu', 2000, 3000, 20)],
    };
    const lock = { kind: 'subdivision', subdivisionNid: 'first' } as const;
    expect(mainlines(network, point(), lock).selected?.key).toBe('near');
    const next = mainlines(network, point(2500), lock);
    expect(next.selected?.key).toBe('next');
    expect(next.selected?.milepost).toBeNull();
    expect(mainlines(network, point(1500), lock).selected?.candidate.residualM).toBeGreaterThan(
      499,
    );
  });

  it('the catalogue disambiguates names and includes uncalibrated mains but excludes siding-only subdivisions', () => {
    const network = {
      ...n,
      segments: [
        spur,
        {
          ...spur,
          key: 'unlinked',
          trackClass: 'Main',
          subdivisionNid: 'u',
          subdivisionName: 'Rivière-Est',
        },
      ],
    };
    const entries = mainlineSubdivisions(network);
    expect(entries.map((x) => x.nid)).toEqual(['first', 'other', 'u']);
    expect(new Set(entries.map((x) => x.label)).size).toBe(3);
    expect(entries.find((x) => x.nid === 'u')?.hasMileage).toBe(false);
    expect(filterSubdivisions(entries, ' RIVIERE   est ').map((x) => x.nid)).toEqual(['u']);
    expect(filterSubdivisions(entries, 'bleu cn')).toHaveLength(2);
  });
});
