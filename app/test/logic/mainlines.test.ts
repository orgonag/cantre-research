import { beforeEach, describe, expect, it } from 'vitest';
import { cumulativeLengthsM, fromLocalM } from '@cantre/core';
import type { LatLon, Lock, NetworkChain, NetworkView } from '@cantre/core';
import { geodesicDirect } from '../../../packages/core/test/helpers/geodesic.js';
import { setLang } from '../../src/i18n/index.js';
import { createSession } from '../../src/logic/session.js';
import {
  mainlineSubdivisions,
  referenceLabels,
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

beforeEach(() => {
  setLang('en');
});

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
  it('finds a locked subdivision however far it is, in a chain or in a track outside of any', () => {
    const lock = { kind: 'subdivision', subdivisionNid: 's4' } as const;
    const pts = chain('x', 'x', 'x', 0, 1000, 60_000).pts;
    const far = { ...spur, key: 'far', trackClass: 'Main', subdivisionNid: 's4', pts };
    const outside = { ...sample, segments: [spur, far] };
    expect(mainlines(outside, point(), lock).selected?.candidate.segmentKey).toBe('far');
    const nearer = chain('d', 's4', 'Distant', 0, 1000, 50_000);
    const both = { ...outside, chains: [...sample.chains, nearer] };
    expect(mainlines(both, point(), lock).selected?.candidate.chainId).toBe('d');
  });
  it('offers the eight nearest lines, and the selected one besides', () => {
    const lines = Array.from({ length: 12 }, (_, i) =>
      chain(`l${String(i)}`, `n${String(i)}`, 'Line', 0, 1000, 10 * (i + 1)),
    );
    const miles = interval('i', 'l11', [
      [0, 1],
      [1000, 2],
    ]);
    const { selected, choices } = mainlines(
      net({ chains: lines, intervals: [miles] }),
      point(),
      null,
    );
    expect(selected?.key).toBe('l11');
    expect(choices.map((o) => o.key)).toEqual([...lines.slice(0, 8).map((l) => l.id), 'l11']);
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
    expect(referenceLabels(curving, auto, result, 'mi').mode).toContain('Recent movement');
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
      return { key: found.selected?.key, ...referenceLabels(network, found, result, 'mi') };
    }
    expect(match(0)).toMatchObject({
      key: 'near',
      caption: 'Reference milepost',
      warning: 'Route uncertain · Choose route',
    });
    expect(match(15)).toMatchObject({
      key: 'parallel',
      caption: 'Automatic mainline milepost',
      mode: 'Auto · Direction of travel',
      warning: '',
    });
  });

  it('gives no name to a milepost that is not there', () => {
    expect(referenceLabels(sample, null, undefined, 'km').caption).toBe('');
  });

  it('explains a nearer mainline without mileage or missing coverage', () => {
    const session = createSession(sample, 'v1');
    const fix = { ...point(500, 422), timestampMs: 100 };
    session.dispatch({ type: 'fix', fix });
    const found = mainlines(sample, fix, null);
    const labels = referenceLabels(sample, found, session.result(100), 'km');
    // A no-break space keeps the number and its unit on one line.
    expect(labels.warning).toContain('Closer line, no milepost here · Second (0\u00a0m)');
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
    expect(filterSubdivisions(entries, 'canadien national')).toHaveLength(3);
  });
});

describe('what the counter says about the line it does not show', () => {
  /** The labels after fixes along `path`, one second apart. */
  function labels(
    network: NetworkView,
    path: readonly (readonly [x: number, y: number])[],
    motion: { headingDeg?: number; speedMps?: number } = {},
    lock: Lock | null = null,
  ) {
    const session = createSession(network, 'v1');
    if (lock) session.lock(lock);
    path.forEach(([x, y], i) => {
      session.dispatch({ type: 'fix', fix: { ...point(x, y), timestampMs: i * 1000, ...motion } });
    });
    const last = path.at(-1) ?? [0, 0];
    const result = session.result((path.length - 1) * 1000);
    const found = mainlines(network, point(...last), result.lock, autoCandidate(result));
    return { result, found, ...referenceLabels(network, found, result, 'km') };
  }
  const coverage = [{ south: 49, west: -101, north: 51, east: -99 }];
  const other = chain('other', 's2', 'Second', 0, 1000, 600);
  const otherMiles = interval('io', 'other', [
    [0, 40],
    [1000, 41],
  ]);

  it('says how the line was chosen and what the number is', () => {
    const first = chain('first', 's1', 'First', 0, 1000);
    const miles = interval('if', 'first', [
      [0, 1],
      [1000, 2],
    ]);
    const network = net({ coverage, chains: [first, other], intervals: [miles, otherMiles] });
    const said = (y: number, lock: Lock | null = null) => {
      const { mode, caption, warnings } = labels(network, [[500, y]], {}, lock);
      return [mode, caption, ...warnings];
    };
    expect(said(0)).toEqual(['Auto · nearest mainline', 'Nearest mainline milepost']);
    expect(said(300)).toEqual([
      'Auto · nearest mainline',
      'Reference milepost',
      'No close track match · Reference only',
    ]);
    expect(said(0, { kind: 'chain', chainId: 'first' })).toEqual([
      'Route locked',
      'Selected mainline milepost',
    ]);
    expect(said(0, { kind: 'subdivision', subdivisionNid: 's2' })).toEqual([
      'Subdivision locked',
      'Selected mainline milepost',
      'GPS does not fit the lock · Check route',
    ]);
    expect(referenceLabels(network, null, undefined, 'km')).toMatchObject({
      mode: '',
      warnings: [],
    });
    // Without a signal there is no line to read, but the lock stays.
    const session = createSession(network, 'v1');
    session.lock({ kind: 'subdivision', subdivisionNid: 's2' });
    const { mode } = referenceLabels(network, null, session.result(0), 'km');
    expect(mode).toBe('Subdivision locked');
  });

  it('says that several tracks of its own line fit', () => {
    const track = (id: string, y: number) => chain(id, 's1', 'First', 0, 1000, y);
    const miles = interval('in', 'north', [
      [0, 1],
      [1000, 2],
    ]);
    const network = net({
      coverage,
      chains: [track('north', 4), track('south', 0)],
      intervals: [miles],
    });
    const { result, warnings, opens } = labels(network, [[500, 2]]);
    expect(result.status).toBe('MATCHED_SUBDIVISION');
    expect(warnings).toContain('Multiple tracks fit · Check route');
    expect(opens).toBe('route');
  });

  it('says that a closer line has no milepost here, also when it has some elsewhere', () => {
    const near = chain('near', 's1', 'First', 0, 1000);
    const miles = interval('in', 'near', [
      [800, 1],
      [1000, 2],
    ]);
    const network = net({ coverage, chains: [near, other], intervals: [miles, otherMiles] });
    const { found, warnings, opens } = labels(network, [[500, 0]]);
    expect(found.selected?.key).toBe('other');
    expect(warnings).toEqual(['Closer line, no milepost here · First (0\u00a0m)']);
    expect(opens).toBe('route');
  });

  it('names a closer line that the source calls discontinued, and one without a name', () => {
    const closed = { ...spur, trackClass: 'Main', status: 'Discontinued', subdivisionName: 'None' };
    const network = net({
      coverage,
      chains: [other],
      segments: [{ ...closed, pts: chain('x', 'x', 'x', 0, 1000).pts }],
      intervals: [otherMiles],
    });
    const { warnings, about } = labels(network, [[500, 0]]);
    expect(warnings).toEqual([
      'Closer line, no milepost here · Unnamed line, discontinued (0\u00a0m)',
    ]);
    expect(about).toEqual(['Unnamed line, discontinued']);
  });

  it('says so when the movement fits a line that it crosses, not the crossed line it shows', () => {
    const track = chain('near', 's1', 'First', 0, 1000, 3);
    const crossed = {
      ...other,
      pts: [-500, 0, 500].map((y) => fromLocalM(ORIGIN, { x: 505, y }, ORIGIN.lat)),
    };
    const network = net({ coverage, chains: [track, crossed], intervals: [otherMiles] });
    const { result, found, warnings, about, caption, opens } = labels(network, [[505, 0]], {
      headingDeg: 90,
      speedMps: 15,
    });
    expect(result.chosen?.chainId).toBe('near');
    expect(found.selected?.key).toBe('other');
    expect(warnings).toEqual(['Your movement fits First, which has no milepost here']);
    expect(about).toEqual(warnings);
    expect(caption).toBe('Reference milepost');
    expect(opens).toBe('route');
  });

  it('gives the milepost that the movement fits where a line crosses itself, as in a spiral', () => {
    // East along y = 0, round, and then south across itself at x = 500.
    const corners = [
      [0, 0],
      [1000, 0],
      [1000, 500],
      [500, 500],
      [500, -500],
    ] as const;
    const pts = corners.map(([x, y]) => fromLocalM(ORIGIN, { x, y }, ORIGIN.lat));
    const cumulativeM = cumulativeLengthsM(pts);
    const spiral: NetworkChain = {
      ...chain('spiral', 's1', 'Laggan', 0, 1000),
      pts,
      cumulativeM,
      sM: cumulativeM,
    };
    const miles = interval('is', 'spiral', [
      [0, 120],
      [2999, 122.999],
    ]);
    const network = net({ coverage, chains: [spiral], intervals: [miles] });
    // Going south, the phone is 5 m from the track it is on and 3 m from the one it crosses.
    const south = { headingDeg: 180, speedMps: 15 };
    const { result, found, warnings, about, mode, opens } = labels(network, [[505, 3]], south);
    expect(result.status).toBe('MATCHED');
    expect(found.selected?.milepost).toMatchObject({ mp: expect.closeTo(120.505, 2) as number });
    expect(warnings).toEqual(['Your movement fits Laggan MP 122.50 instead']);
    // The spoken sentence must not change with every fix.
    expect(about).toEqual(['Your movement fits another part of this line']);
    // Both places are on the same line, so there is no other route to choose.
    expect(opens).toBe('details');
    // The movement did not choose the place that the counter shows.
    expect(mode).toBe('Auto · nearest mainline');
  });

  it('names the line of a movement that fits two of its tracks, not the crossed line it shows', () => {
    const crossed = {
      ...other,
      pts: [-500, 0, 500].map((y) => fromLocalM(ORIGIN, { x: 504, y }, ORIGIN.lat)),
    };
    const track = (id: string, y: number) => chain(id, 's1', 'First', 0, 1000, y);
    /** Two tracks of one line, 3 m apart, whose mileposts differ by `apart` miles. */
    const twoTracks = (apart: number) =>
      net({
        coverage,
        chains: [track('north', 3), track('south', 0), crossed],
        intervals: [
          interval('i-north', 'north', [
            [0, 1],
            [1000, 2],
          ]),
          interval('i-south', 'south', [
            [0, 1 + apart],
            [1000, 2 + apart],
          ]),
          otherMiles,
        ],
      });
    const east = { headingDeg: 90, speedMps: 15 };
    const said = (apart: number) => {
      const { result, found, warnings, about, opens } = labels(twoTracks(apart), [[504, 1]], east);
      expect(result.status).toBe('MATCHED_SUBDIVISION');
      expect(found.selected?.key).toBe('other');
      expect(opens).toBe('route');
      // The spoken sentence must not change with every fix.
      expect(about).toEqual(['Your movement fits First instead']);
      return warnings;
    };
    expect(said(0)).toEqual(['Your movement fits First MP 1.50 instead']);
    // The tracks agree within the 5 m of GPS accuracy, but not when rounded.
    expect(said(0.003)).toEqual(['Your movement fits First MP 1.50 to 1.51 instead']);
    // They do not agree, so the matcher gives no milepost.
    expect(said(0.3)).toEqual(['Your movement fits First instead']);
  });

  it('says that the milepost is only a reference when the movement fits a track far from it', () => {
    const network = net({
      coverage,
      chains: [other],
      segments: [spur],
      intervals: [otherMiles],
    });
    const { result, found, warnings, about, caption, opens } = labels(network, [[500, 20]]);
    expect(result.chosen?.trackClass).toBe('Spur');
    expect(found.selected?.candidate.residualM).toBeCloseTo(580, 0);
    expect(warnings).toEqual(['Your position fits another track · Reference only']);
    expect(about).toEqual(warnings);
    expect(caption).toBe('Reference milepost');
    expect(opens).toBe('details');
  });

  /** Yard tracks 4 m apart from `y` on, one for each of the subdivisions `of`. */
  const yard = (y: number, of: readonly string[], chains = [other]) =>
    net({
      coverage,
      chains,
      segments: of.map((subdivisionNid, i) => {
        const { pts } = chain('x', 'x', 'x', 0, 1000, y + 4 * i);
        return { ...spur, key: `y${String(i)}`, trackClass: 'Yard', subdivisionNid, pts };
      }),
      intervals: [otherMiles],
    });

  it.each([
    ['of one line', 'MATCHED_SUBDIVISION', ['a', 'a']],
    ['of two lines', 'AMBIGUOUS_ROUTE', ['a', 'b']],
  ])(
    'sends nobody to Choose route between yard tracks %s, which cannot be chosen there',
    (_case, status, of) => {
      const far = labels(yard(20, of), [[500, 22]]);
      expect(far.result.status).toBe(status);
      expect(far.warnings).toEqual(['Your position fits another track · Reference only']);
      expect(far.about).toEqual(far.warnings);
      expect(far.opens).toBe('details');
      const beside = labels(yard(560, of), [[500, 562]]);
      expect(beside.result.status).toBe(status);
      expect(beside.warnings).toEqual(['Multiple tracks fit · Reference only']);
      expect(beside.about).toEqual(beside.warnings);
      expect(beside.opens).toBe('details');
    },
  );

  it('still helps to choose between a main line and the tracks beside it', () => {
    const line = chain('line', 'a', 'First', 0, 1000, 20);
    const { result, warnings, opens } = labels(yard(24, ['a'], [line, other]), [[500, 22]]);
    expect(result.rangeGroup.map((track) => track.trackClass).sort()).toEqual(['Main', 'Yard']);
    expect(warnings).toContain('Multiple tracks fit · Check route');
    expect(opens).toBe('route');
  });

  it.each([[['a']], [['a', 'a']], [['a', 'b']]])(
    'says it also when a closer main line has no milepost here (yard tracks of %s)',
    (of) => {
      const near = chain('near', 's1', 'First', 0, 1000, 60);
      const { warnings, about, opens } = labels(yard(20, of, [near, other]), [[500, 22]]);
      const fits = 'Your position fits another track · Reference only';
      expect(warnings).toEqual([fits, 'Closer line, no milepost here · First (38\u00a0m)']);
      expect(about).toEqual([fits, 'First']);
      expect(opens).toBe('details');
    },
  );

  it('gives no warning on a siding beside the main line', () => {
    const siding = { ...spur, trackClass: 'Siding', pts: chain('x', 'x', 'x', 0, 1000, 560).pts };
    const network = net({
      coverage,
      chains: [other],
      segments: [siding],
      intervals: [otherMiles],
    });
    const { result, warnings, caption } = labels(network, [[500, 560]]);
    expect(result.chosen?.trackClass).toBe('Siding');
    expect(warnings).toEqual([]);
    expect(caption).toBe('Nearest mainline milepost');
  });

  it('does not name one track while the matcher still holds the other one', () => {
    const track = (id: string, y: number) => chain(id, 's1', 'First', 0, 1000, y);
    const miles = (id: string) =>
      interval(`i-${id}`, id, [
        [0, 1],
        [1000, 2],
      ]);
    const network = net({
      coverage,
      chains: [track('north', 30), track('south', 0)],
      intervals: [miles('north'), miles('south')],
    });
    const { result, found, warnings, opens } = labels(network, [
      [480, 0],
      [490, 0],
      [500, 30],
    ]);
    expect(result.reasons).toContain('CONTINUITY_HOLD');
    expect(result.chosen?.chainId).toBe('south');
    expect(found.selected?.key).toBe('north');
    expect(warnings).toEqual(['Multiple tracks fit · Check route']);
    expect(opens).toBe('route');
  });
});

describe('lines far away', () => {
  const here = { lat: 68.36, lon: -133.72 };
  /** A line 1 km long, across the line of sight, whose middle is `km` away. */
  function across(id: string, azimuthDeg: number, km: number): NetworkChain {
    const middle = geodesicDirect(here, azimuthDeg, km * 1000);
    const end = (side: number): LatLon => geodesicDirect(middle, azimuthDeg + side, 500);
    const pts = [end(-90), middle, end(90)];
    const cumulativeM = cumulativeLengthsM(pts);
    return { ...chain(id, id, id, 0, 1000), pts, cumulativeM, sM: cumulativeM };
  }
  const miles = (id: string) =>
    interval(id, id, [
      [0, 1],
      [999, 2],
    ]);

  it('are ranked and measured on the ellipsoid, not on a flat map', () => {
    // A map that is flat at the fix puts the south-eastern line farther away than the southern.
    const chains = [across('south', 180, 1200), across('south-east', 125, 1150)];
    const network = net({ chains, intervals: [miles('south'), miles('south-east')] });
    for (const lock of [null, { kind: 'chain', chainId: 'south-east' } as const]) {
      const { selected } = mainlines(network, { ...here, accuracyM: 5 }, lock);
      expect(selected?.key).toBe('south-east');
      // 0.2 %: the great circle is exact to that on a sphere fitted to the middle latitude.
      expect(Math.abs((selected?.candidate.residualM ?? 0) / 1_150_000 - 1)).toBeLessThan(0.002);
    }
  });

  it('lists nearer lines first, whatever the flat map says', () => {
    const chains = [across('b', 180, 300), across('a', 120, 298), across('c', 90, 302)];
    const network = net({ chains, intervals: [miles('a'), miles('b'), miles('c')] });
    const { choices } = mainlines(network, { ...here, accuracyM: 5 }, null);
    expect(choices.map((option) => option.key)).toEqual(['a', 'b', 'c']);
  });

  it('are found too when their track is discontinued, which is never part of a chain', () => {
    const closed = {
      ...spur,
      trackClass: 'Main',
      status: 'Discontinued',
      subdivisionNid: 'closed',
      pts: across('closed', 90, 200).pts,
    };
    const network = net({
      chains: [across('open', 180, 300)],
      segments: [closed],
      intervals: [miles('open')],
    });
    const auto = mainlines(network, { ...here, accuracyM: 5 }, null);
    expect(auto.selected?.key).toBe('open');
    expect(auto.choices.map((o) => o.candidate.subdivisionNid)).toEqual(['closed', 'open']);

    const lock = { kind: 'subdivision', subdivisionNid: 'closed' } as const;
    const { selected } = mainlines(network, { ...here, accuracyM: 5 }, lock);
    expect(selected).toMatchObject({ milepost: null, candidate: { subdivisionNid: 'closed' } });
    expect(Math.abs((selected?.candidate.residualM ?? 0) / 200_000 - 1)).toBeLessThan(0.002);
  });
});
