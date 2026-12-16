import { findCandidates, MATCH_CONFIG, milepostFor } from '@cantre/core';
import type { Candidate, Fix, Lock, NetworkView, Result } from '@cantre/core';
import { t } from '../i18n/index.js';
import { fmt } from './present.js';
import { subdivisionsOf } from './find.js';
import { companiesOf, companyLabel } from './companies.js';

const MAX_RADIUS_M = 40_000_000;
const NEARBY_RADIUS_M = 10_000;
const keyOf = (c: Candidate) => c.chainBaseId ?? c.chainId ?? `segment:${c.segmentKey ?? ''}`;
const matches = (c: Candidate, lock: Lock) =>
  lock.kind === 'chain'
    ? c.chainBaseId === lock.chainId || c.chainId === lock.chainId
    : c.subdivisionNid === lock.subdivisionNid;

// Only geometry and source metadata are cached. Never retain a fix, a projection or a choice.
const indexes = new WeakMap<NetworkView, { main: NetworkView; total: number }>();
function mainlineIndex(net: NetworkView) {
  const cached = indexes.get(net);
  if (cached) return cached;
  const main = {
    ...net,
    chains: net.chains.filter((c) => c.trackClasses.includes('Main') && c.pts.length),
    segments: net.segments.filter((s) => s.trackClass === 'Main' && s.pts.length),
  };
  const total = new Set(main.chains.map((c) => c.chainBaseId)).size + main.segments.length;
  const index = { main, total };
  indexes.set(net, index);
  return index;
}

// Keep names and IDs exactly as supplied. Fold punctuation and accents for search only.
const folded = (text: string) =>
  text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();

/** The live picker offers only subdivisions the Main-class counter can reference.
 * A subdivision having some calibrated intervals does not imply coverage at this fix. */
export function mainlineSubdivisions(net: NetworkView) {
  const { main } = mainlineIndex(net);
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
    search: folded(
      [option.label, ...companiesOf([...(operators.get(option.nid) ?? [])]).map(companyLabel)].join(
        ' ',
      ),
    ),
  }));
}

export function filterSubdivisions(
  options: ReturnType<typeof mainlineSubdivisions>,
  query: string,
) {
  const terms = folded(query).split(' ');
  return options.filter((option) => terms.every((term) => option.search.includes(term)));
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

/** One nearest pass per base chain. Never substitute a farther pass to get a milepost.
 * Candidates arrive in residual order (metres). Calibration uses the same core as the matcher. */
function projections(net: NetworkView, fix: Fix, radius: number) {
  const seen = new Set<string>();
  return findCandidates(net, fix, { ...MATCH_CONFIG, searchRadiusMinM: radius }).filter(
    (candidate) => {
      const key = keyOf(candidate);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    },
  );
}
function reading(net: NetworkView, candidate: Candidate, accuracyM: number) {
  return { key: keyOf(candidate), candidate, ...milepostFor(net, candidate, accuracyM) };
}
export type MainlineOption = ReturnType<typeof reading>;

/** The closest calibrated Main-class projection is the geometric fallback. A trusted
 * tie-break from this fix can prefer another mainline, never a different pass of it.
 * Explicit choices always use the nearest geometry within the lock, even without mileage.
 * Far-away distances use a local plane and are approximate. */
export function mainlines(
  net: NetworkView,
  point: Pick<Fix, 'lat' | 'lon' | 'accuracyM'>,
  lock: Lock | null,
  preferred: Candidate | null = null,
) {
  const { main, total } = mainlineIndex(net);
  if (!total) return { selected: null, choices: [] };
  const fix: Fix = { ...point, timestampMs: 0 };
  let candidates: Candidate[];
  let selected: MainlineOption | null = null;
  // First look locally, then at 40 km. Beyond that, grow the radius by 25% per
  // pass to avoid projecting most of Canada when the first useful line is far away.
  // These are search costs only, not thresholds for matching or confidence.
  for (
    let radius = NEARBY_RADIUS_M;
    ;
    radius = Math.min(radius * (radius < 40_000 ? 4 : 1.25), MAX_RADIUS_M)
  ) {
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
        match = projections(scoped, fix, MAX_RADIUS_M)[0];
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
    if (
      selected ||
      candidates.length >= total ||
      radius === MAX_RADIUS_M ||
      (candidates.length > 0 && !main.intervals.length)
    )
      break;
  }
  const choices = candidates.slice(0, 8).map((c) => reading(main, c, fix.accuracyM));
  if (!lock) selected ??= choices[0] ?? null;
  if (selected && !choices.some((o) => o.key === selected.key)) choices.push(selected);
  return {
    selected,
    choices: choices.map((o) => ({ ...o, selected: o.key === selected?.key })),
  };
}

/** Distance to the displayed projection, never an accuracy band. Short offsets use whole feet
 * or metres so, for example, neighbouring lines are not both labelled 0.00 mi. */
export function trackDistance(metres: number, units: 'mi' | 'km') {
  // One international foot = 0.3048 m and one international mile = 1609.344 m.
  if (metres < 100)
    return {
      distance: fmt(units === 'mi' ? metres / 0.3048 : metres, 0),
      unit: t(units === 'mi' ? 'unit.ft' : 'unit.m'),
    };
  return {
    distance: fmt(metres / (units === 'mi' ? 1609.344 : 1000), 2),
    unit: t(units === 'mi' ? 'unit.mi' : 'unit.km'),
  };
}

/** Explain projections that could otherwise be mistaken for a uniquely identified route.
 * Keep both the strict decision and the separate geometric reference visible. */
export function referenceLabels(
  search: ReturnType<typeof mainlines> | null,
  result: Result | undefined,
  units: 'mi' | 'km',
) {
  const selected = search?.selected;
  if (!selected || !result) return { caption: t('hud.calculated'), mode: '', warning: '' };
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
  if (result.status === 'AMBIGUOUS_ROUTE') warnings.push(t('mainline.uncertain'));
  if (result.status === 'MATCHED_SUBDIVISION') warnings.push(t('mainline.multiTrack'));
  if (result.status === 'NO_COVERAGE') warnings.push(t('mainline.outside'));
  if (skipped)
    warnings.push(
      t('mainline.closer', {
        name: closest.candidate.subdivisionName,
        ...trackDistance(closest.candidate.residualM, units),
      }),
    );
  const mode = result.lock
    ? t(result.lock.kind === 'subdivision' ? 'mainline.subdivisionLock' : 'hud.locked')
    : assisted
      ? t('mainline.assisted', {
          reason: t(
            result.reasons.includes('HEADING_USED') ? 'mainline.byHeading' : 'mainline.byHistory',
          ),
        })
      : t(skipped ? 'mainline.fallback' : 'mainline.auto');
  const caption = t(
    result.lock
      ? 'mainline.lockedCaption'
      : warnings.length
        ? 'mainline.referenceCaption'
        : assisted
          ? 'mainline.matchedCaption'
          : 'hud.nearestMp',
  );
  return { caption, mode, warning: warnings.join(' · ') };
}
