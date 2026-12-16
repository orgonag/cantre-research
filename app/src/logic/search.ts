import { assertLatLon, CoreInputError, type LatLon, type NetworkView } from '@cantre/core';
import { t } from '../i18n/index.js';
import { companiesOf, companyLabel, companyPaint } from './companies.js';
import { formatSearchMp, parseMilepost, subdivisionsOf } from './find.js';

export type SearchQuery =
  | { kind: 'coordinates'; at: LatLon }
  | { kind: 'invalid' }
  | { kind: 'name'; name: string; mp: number | null };

/** Decimal degrees, latitude first. Also accept French decimal commas when
 * whitespace separates the pair. Never guess a hemisphere or swap axes. */
export function parseSearch(raw: string): SearchQuery {
  const text = raw.trim().replaceAll('−', '-').replace(/\s+/g, ' ');
  if (/^[+-]?\d/.test(text) && !/\p{L}/u.test(text)) {
    const pair = /^([+-]?\d+(?:[.,]\d+)?)(?: ?[,;] ?| )([+-]?\d+(?:[.,]\d+)?)$/.exec(text);
    if (!pair) return { kind: 'invalid' };
    const at = { lat: Number(pair[1]?.replace(',', '.')), lon: Number(pair[2]?.replace(',', '.')) };
    try {
      assertLatLon(at);
    } catch (error) {
      if (error instanceof CoreInputError) return { kind: 'invalid' };
      throw error;
    }
    return { kind: 'coordinates', at };
  }
  const tail = /\s+(?:(?:mp|pm)\s*)?(-?\d+(?:[.,]\d+)?)$/i.exec(text);
  return {
    kind: 'name',
    name: tail ? text.slice(0, tail.index) : text,
    mp: tail ? parseMilepost(tail[1] ?? '') : null,
  };
}

const fold = (s: string) =>
  s
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();

type Range = { from: number; to: number };
/** Union in railway miles is only a label and a way of explaining gaps.
 * Geometry and all overlapping candidates stay separate in locateMilepost. */
function rangesOf(net: NetworkView) {
  const chainToSub = new Map(net.chains.map((c) => [c.chainBaseId, c.subdivisionNid]));
  const ranges = new Map<string, Range[]>();
  for (const iv of net.intervals) {
    const nid = chainToSub.get(iv.chainId);
    const a = iv.anchors[0]?.mp;
    const b = iv.anchors.at(-1)?.mp;
    if (nid === undefined || a === undefined || b === undefined) continue;
    const list = ranges.get(nid) ?? [];
    list.push({ from: Math.min(a, b), to: Math.max(a, b) });
    ranges.set(nid, list);
  }
  for (const [nid, intervals] of ranges) {
    const merged: Range[] = [];
    for (const span of intervals.sort((a, b) => a.from - b.from)) {
      const last = merged.at(-1);
      if (last && span.from <= last.to) last.to = Math.max(last.to, span.to);
      else merged.push(span);
    }
    ranges.set(nid, merged);
  }
  return ranges;
}

export function searchCatalogue(net: NetworkView) {
  const ranges = rangesOf(net);
  const operators = new Map<string, Set<string>>();
  for (const row of [...net.chains, ...net.segments]) {
    const set = operators.get(row.subdivisionNid) ?? new Set<string>();
    for (const op of 'operators' in row ? row.operators : [row.operator]) if (op) set.add(op);
    operators.set(row.subdivisionNid, set);
  }
  const options = subdivisionsOf(net);
  const counts = new Map<string, number>();
  for (const item of options) counts.set(item.name, (counts.get(item.name) ?? 0) + 1);
  return options.map((option) => {
    const companies = companiesOf([...(operators.get(option.nid) ?? [])]);
    const company = companies.map(companyLabel).join(' / ');
    return {
      option,
      company,
      duplicate: (counts.get(option.name) ?? 0) > 1,
      paint: companyPaint(companies),
      ranges: ranges.get(option.nid) ?? [],
      search: fold(option.name + ' ' + company),
    };
  });
}

export function searchMatches(catalogue: ReturnType<typeof searchCatalogue>, name: string) {
  const words = fold(name).split(' ');
  return catalogue.filter((row) => words.every((word) => row.search.includes(word)));
}

export function missingMileage(ranges: readonly Range[], mp: number): string {
  if (!ranges.length) return t('search.noMileage');
  const left = ranges.findLast((r) => r.to < mp);
  const right = ranges.find((r) => r.from > mp);
  return left && right
    ? t('search.gap', { left: formatSearchMp(left.to), right: formatSearchMp(right.from) })
    : t('find.noInterval');
}
