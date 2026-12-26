import {
  findCandidates,
  MATCH_CONFIG,
  meridionalRadiusM,
  milepostFor,
  primeVerticalRadiusM,
  searchRadiusM,
} from '@cantre/core';
import type { Candidate, Fix, LatLon, Lock, NetworkView, Result } from '@cantre/core';
import { t } from '../i18n/index.js';
import { companiesOf } from './companies.js';
import { subdivisionsOf } from './find.js';
import { searchWords, wordsMatch } from './search.js';
import type { Settings } from './settings.js';
import { lineName, outOfService } from './tracks.js';
import { fmt, trackDistance } from './units.js';

/** Search radii in metres, a cost and not a threshold for matching or confidence: first close by, then
 * as far as the core's map, which is flat at the track, is good enough, then the whole country. At
 * 600 km that map is 3 % off, in the high Arctic up to 21 %, and it can put the wrong line first. */
const NEARBY_M = 10_000;
const FLAT_M = 40_000;
const SEARCH_M = [NEARBY_M, FLAT_M, Infinity];
const keyOf = (c: Candidate) => c.chainBaseId ?? c.chainId ?? `segment:${c.segmentKey ?? ''}`;
const matches = (c: Candidate, lock: Lock) =>
  lock.kind === 'chain'
    ? c.chainBaseId === lock.chainId || c.chainId === lock.chainId
    : c.subdivisionNid === lock.subdivisionNid;

// Only geometry and source metadata are cached. Never retain a fix, a projection or a choice.
const mainOnly = new WeakMap<NetworkView, NetworkView>();
function mainTracks(net: NetworkView): NetworkView {
  let main = mainOnly.get(net);
  if (!main) {
    main = {
      ...net,
      chains: net.chains.filter((c) => c.trackClasses.includes('Main') && c.pts.length),
      segments: net.segments.filter((s) => s.trackClass === 'Main' && s.pts.length),
    };
    mainOnly.set(net, main);
  }
  return main;
}

/** The live picker offers only subdivisions the Main-class counter can reference.
 * A subdivision having some calibrated intervals does not imply coverage at this fix. */
export function mainlineSubdivisions(net: NetworkView) {
  const main = mainTracks(net);
  const calibrated = new Set(main.intervals.map((iv) => iv.chainId));
  const mileage = new Set(
    main.chains.filter((c) => calibrated.has(c.chainBaseId)).map((c) => c.subdivisionNid),
  );
  const operators = new Map<string, Set<string>>();
  for (const row of [...main.chains, ...main.segments]) {
    const set = operators.get(row.subdivisionNid) ?? new Set<string>();
    for (const op of 'operators' in row ? row.operators : [row.operator]) set.add(op);
    operators.set(row.subdivisionNid, set);
  }
  return subdivisionsOf(main).map((option) => ({
    ...option,
    hasMileage: mileage.has(option.nid),
    search: searchWords(option.label, companiesOf([...(operators.get(option.nid) ?? [])])),
  }));
}

export function filterSubdivisions(
  options: ReturnType<typeof mainlineSubdivisions>,
  query: string,
) {
  return options.filter((option) => wordsMatch(option.search, query));
}

/** Reuse the core's heading and continuity decision only when it gives a unique calibrated
 * automatic match. A contradictory hold, ambiguity, a lock or stale evidence cannot steer Auto. */
export function autoCandidate(result: Result | undefined): Candidate | null {
  return result?.status === 'MATCHED' &&
    result.selectionOrigin === 'auto' &&
    result.milepost?.kind === 'calibrated' &&
    !result.reasons.includes('CONTINUITY_HOLD')
    ? result.chosen
    : null;
}

const RAD = Math.PI / 180;
/** The vertex of a line that is nearest to `from`, and its great-circle distance in metres:
 * d = 2R asin √(sin²(Δφ/2) + cos φ₁ cos φ₂ sin²(Δλ/2)), on the sphere that fits the ellipsoid at the
 * middle latitude, R = √(MN). The vertices are at most 4.6 km apart (national data, 2026-12-25), so
 * beyond 40 km the nearest one is within 0.2 % of the line, as measured by GeographicLib from 302 places
 * in and around Canada. */
function nearestVertex(pts: readonly LatLon[], from: LatLon): { i: number; distanceM: number } {
  const cosFrom = Math.cos(from.lat * RAD);
  let nearest = 0;
  let least = Infinity;
  pts.forEach((p, i) => {
    const sinLat = Math.sin(((p.lat - from.lat) * RAD) / 2);
    const sinLon = Math.sin(((p.lon - from.lon) * RAD) / 2);
    const h = sinLat * sinLat + cosFrom * Math.cos(p.lat * RAD) * sinLon * sinLon;
    if (h >= least) return;
    least = h;
    nearest = i;
  });
  const mid = (from.lat + (pts[nearest]?.lat ?? from.lat)) / 2;
  const radiusM = Math.sqrt(meridionalRadiusM(mid) * primeVerticalRadiusM(mid));
  return { i: nearest, distanceM: 2 * radiusM * Math.asin(Math.sqrt(least)) };
}

/** Every line of the network at its nearest vertex, however far, in the core's form. */
function farCandidates(net: NetworkView, from: LatLon): Candidate[] {
  return [
    ...net.chains.map((c): Candidate => {
      const { i, distanceM } = nearestVertex(c.pts, from);
      return {
        chainId: c.id,
        chainBaseId: c.chainBaseId,
        segmentKey: null,
        subdivisionNid: c.subdivisionNid,
        subdivisionName: c.subdivisionName,
        operator: [...c.operators].sort().join('+'),
        trackClass: c.trackClasses.join('+'),
        residualM: distanceM,
        s: c.sM[i] ?? null,
        bearingDeg: null,
      };
    }),
    ...net.segments.map(
      ({ key, subdivisionNid, subdivisionName, operator, trackClass, pts }): Candidate => ({
        chainId: null,
        chainBaseId: null,
        segmentKey: key,
        subdivisionNid,
        subdivisionName,
        operator,
        trackClass,
        residualM: nearestVertex(pts, from).distanceM,
        s: null,
        bearingDeg: null,
      }),
    ),
  ];
}

/** One nearest pass per base chain, nearest line first. Never substitute a farther pass to get a
 * milepost. Calibration uses the same core as the matcher. */
function projections(net: NetworkView, fix: Fix, radius: number): Candidate[] {
  const nearest = new Map<string, Candidate>();
  const add = (candidates: Candidate[]) => {
    for (const c of candidates.sort((a, b) => a.residualM - b.residualM))
      if (!nearest.has(keyOf(c))) nearest.set(keyOf(c), c);
  };
  add(findCandidates(net, fix, { ...MATCH_CONFIG, searchRadiusMinM: Math.min(radius, FLAT_M) }));
  if (radius > FLAT_M) add(farCandidates(net, fix));
  return [...nearest.values()];
}
function reading(net: NetworkView, candidate: Candidate, accuracyM: number) {
  return { key: keyOf(candidate), candidate, ...milepostFor(net, candidate, accuracyM) };
}
export type MainlineOption = ReturnType<typeof reading>;

/** The closest calibrated Main-class projection is the geometric fallback. A trusted
 * tie-break from this fix can prefer another mainline, never a different pass of it.
 * Explicit choices always use the nearest geometry within the lock, even without mileage. */
export function mainlines(
  net: NetworkView,
  point: Pick<Fix, 'lat' | 'lon' | 'accuracyM'>,
  lock: Lock | null,
  preferred: Candidate | null = null,
) {
  const main = mainTracks(net);
  const fix: Fix = { ...point, timestampMs: 0 };
  let candidates: Candidate[] = [];
  let selected: MainlineOption | null = null;
  for (const radius of SEARCH_M) {
    candidates = projections(main, fix, radius);
    if (lock) {
      // A lock needs nearby alternatives, not a nationwide search for automatic mileage.
      // Search only its own geometry if it falls outside the nearby results.
      let match = candidates.find((c) => matches(c, lock));
      if (!match) {
        const scoped = {
          ...main,
          chains: main.chains.filter((c) =>
            lock.kind === 'chain'
              ? c.id === lock.chainId || c.chainBaseId === lock.chainId
              : c.subdivisionNid === lock.subdivisionNid,
          ),
          segments:
            lock.kind === 'chain'
              ? []
              : main.segments.filter((s) => s.subdivisionNid === lock.subdivisionNid),
        };
        match = projections(scoped, fix, Infinity)[0];
      }
      if (match) selected = reading(main, match, fix.accuracyM);
      break;
    }
    // Exact chain AND along-chain position: two passes of one hairpin are not equivalent.
    const supported =
      preferred && candidates.find((c) => c.chainId === preferred.chainId && c.s === preferred.s);
    if (supported) {
      const option = reading(main, supported, fix.accuracyM);
      if (option.milepost?.kind === 'calibrated') selected = option;
    }
    if (selected) break;
    for (const candidate of candidates) {
      const option = reading(main, candidate, fix.accuracyM);
      if (option.milepost?.kind === 'calibrated') {
        selected = option;
        break;
      }
    }
    if (selected || (candidates.length > 0 && !main.intervals.length)) break;
  }
  const choices = candidates.slice(0, 8).map((c) => reading(main, c, fix.accuracyM));
  if (!lock) selected ??= choices[0] ?? null;
  if (selected && !choices.some((o) => o.key === selected.key)) choices.push(selected);
  return {
    selected,
    choices: choices.map((o) => ({ ...o, selected: o.key === selected?.key })),
  };
}

/** The main track that the strict match is on, when the counter shows another place: a line that
 * crosses or runs beside the nearest one, or a farther pass of the same line, as in a spiral. Of
 * several tracks that fit, which are always on one line, the first stands for all. */
function matchedElsewhere(result: Result, { key, candidate }: MainlineOption): Candidate | null {
  const { chosen, lock, rangeGroup } = result;
  if (lock) return null;
  if (chosen?.trackClass === 'Main')
    return keyOf(chosen) === key && chosen.s === candidate.s ? null : chosen;
  const main = rangeGroup.find((c) => c.trackClass === 'Main');
  return main && main.subdivisionNid !== candidate.subdivisionNid ? main : null;
}

/** "MP 12.34" from the strict match, "MP 12.34 to 12.36" from several tracks that agree, or ''. */
function matchedMp({ milepost, mpRange }: Result): string {
  if (milepost?.kind === 'calibrated') return t('card.mp', { value: fmt(milepost.mp, 2) });
  if (!mpRange) return '';
  const [lower, upper] = [fmt(mpRange.lowerMp, 2), fmt(mpRange.upperMp, 2)];
  return lower === upper ? t('card.mp', { value: lower }) : t('card.range', { lower, upper });
}

/** Explain projections that could otherwise be mistaken for a uniquely identified route.
 * Keep both the strict decision and the separate geometric reference visible. `about` holds the
 * warnings without what changes with every fix. `opens` is the screen that helps with the warning:
 * the one to choose a route, or Position details where choosing one would not help. */
export function referenceLabels(
  net: NetworkView,
  search: ReturnType<typeof mainlines> | null,
  result: Result | undefined,
  units: Settings['units'],
) {
  const selected = search?.selected;
  const lockWords =
    result?.lock &&
    t(result.lock.kind === 'subdivision' ? 'mainline.subdivisionLock' : 'hud.locked');
  if (!selected || !result)
    return {
      caption: '', // there is no milepost that it could name
      mode: lockWords ?? '',
      warning: '',
      warnings: [],
      about: [],
      opens: 'route' as const,
    };
  const closest = search.choices[0];
  const assisted =
    !result.lock &&
    autoCandidate(result)?.chainId === selected.candidate.chainId &&
    result.chosen?.s === selected.candidate.s &&
    (result.reasons.includes('HEADING_USED') || result.reasons.includes('CONTINUITY'));
  const skipped =
    !result.lock &&
    closest &&
    closest.key !== selected.key &&
    closest.milepost?.kind !== 'calibrated';
  const warnings: string[] = [];
  if (result.status === 'OFF_NETWORK') warnings.push(t('hud.offNetwork'));
  if (result.status === 'LOCK_CONFLICT') warnings.push(t('mainline.conflict'));
  if (result.status === 'NO_COVERAGE') warnings.push(t('mainline.outside'));
  let elsewhere = matchedElsewhere(result, selected);
  // For a few seconds the matcher keeps the track it was on, although the last fixes fit another
  // track of the same subdivision.
  const held = elsewhere !== null && result.reasons.includes('CONTINUITY_HOLD');
  // The match is on the closest line, which has no milepost here: one warning says both.
  const said = skipped && closest.candidate.subdivisionNid === elsewhere?.subdivisionNid;
  if (held || said) elsewhere = null;
  // On a siding, spur or yard track, or on one of several: none of them can be chosen as the
  // route. On a single one beside a main line, as far as the matcher looks for tracks, the milepost
  // of that line is what the counter is for.
  const ambiguous = result.status === 'AMBIGUOUS_ROUTE';
  const several = ambiguous ? result.candidates : result.rangeGroup;
  const tracks = result.chosen ? [result.chosen] : several;
  const beside = selected.candidate.residualM <= searchRadiusM(result.accuracyM ?? 0, MATCH_CONFIG);
  const otherTrack =
    tracks.length > 0 &&
    tracks.every((track) => track.trackClass !== 'Main') &&
    !(beside && result.chosen);
  if (otherTrack) warnings.push(t(beside ? 'mainline.otherTracks' : 'mainline.otherTrack'));
  else if (ambiguous) warnings.push(t('mainline.uncertain'));
  else if (held || (result.status === 'MATCHED_SUBDIVISION' && !elsewhere))
    warnings.push(t('mainline.multiTrack'));
  const about = [...warnings];
  let opens: 'route' | 'details' = otherTrack ? 'details' : 'route';
  if (elsewhere) {
    const name = lineName(elsewhere.subdivisionName);
    const mp = matchedMp(result);
    if (result.status === 'MATCHED' && !mp) {
      const text = t('mainline.fits', { name });
      warnings.push(text);
      about.push(text);
    } else {
      const place = [name, mp].filter(Boolean).join(' ');
      warnings.push(t('mainline.fitsInstead', { place }));
      about.push(
        elsewhere.subdivisionNid === selected.candidate.subdivisionNid
          ? t('mainline.fitsElsewhere')
          : t('mainline.fitsInstead', { place: name }),
      );
      if (result.status === 'MATCHED') opens = 'details';
    }
  } else if (skipped) {
    const { candidate } = closest;
    const name = [lineName(candidate.subdivisionName), outOfService(net, candidate)]
      .filter(Boolean)
      .join(', ');
    warnings.push(t('mainline.closer', { name, ...trackDistance(candidate.residualM, units) }));
    about.push(name);
  }
  const mode =
    lockWords ??
    (assisted
      ? t('mainline.assisted', {
          reason: t(
            result.reasons.includes('HEADING_USED') ? 'mainline.byHeading' : 'mainline.byHistory',
          ),
        })
      : t(skipped ? 'mainline.fallback' : 'mainline.auto'));
  const caption = t(
    result.lock
      ? 'mainline.lockedCaption'
      : warnings.length
        ? 'mainline.referenceCaption'
        : assisted
          ? 'mainline.matchedCaption'
          : 'hud.nearestMp',
  );
  return { caption, mode, warning: warnings.join(' · '), warnings, about, opens };
}
