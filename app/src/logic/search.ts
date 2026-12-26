import { assertLatLon, CoreInputError, type LatLon, type NetworkView } from '@cantre/core';
import { t } from '../i18n/index.js';
import { companiesOf, companyLabel, companyPaint, companyWords } from './companies.js';
import type { Company } from './companies.js';
import { formatSearchMp, parseMilepost, subdivisionsOf } from './find.js';

export type SearchQuery =
  | { kind: 'coordinates'; at: LatLon }
  | { kind: 'invalid' }
  /** A milepost without a name: nearly every line has that number. */
  | { kind: 'mpOnly' }
  | { kind: 'name'; name: string; mp: number | null };

/** Coordinates with a degree sign or with the letters of the compass, as in "N52 07.2 W106 40.1" and
 * "52.13 N, 106.67 W". They are recognised only to say which form the search takes. */
const COMPASS = /[°º]|^[NS] ?\d.*[EWO] ?\d|^\d.*[NS],? ?\d.*[EWO]$/i;

/** A milepost after a name, or alone. People write it as a bare number, "MP 12.5", "M.P. 12.5",
 * "mile 12.5", "mileage 12.5" and, in French, "PM 12,5" or "point milliaire 12,5". */
const MILEPOST =
  /(?:^|\s+)(?:(?:m\.?p\.?|p\.?m\.?|mile(?:s|age|post)?|milles?|point milliaire)\s*)?(-?\d+(?:[.,]\d+)?)$/i;

/** Decimal degrees, latitude first. Also accept French decimal commas when
 * whitespace separates the pair. Never guess a hemisphere or swap axes. */
export function parseSearch(raw: string): SearchQuery {
  const text = raw.trim().replaceAll('−', '-').replace(/\s+/g, ' ');
  if (COMPASS.test(text)) return { kind: 'invalid' };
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
  const tail = MILEPOST.exec(text);
  if (tail?.index === 0) return { kind: 'mpOnly' };
  return {
    kind: 'name',
    name: tail ? text.slice(0, tail.index) : text,
    mp: tail ? parseMilepost(tail[1] ?? '') : null,
  };
}

/** Accents, capitals and punctuation make no difference to a search. Names stay as published. */
const fold = (s: string) =>
  s
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();

/** The other way to write a word of a name. */
const SPELLINGS = new Map([
  ['st', 'saint'],
  ['saint', 'st'],
  ['ste', 'sainte'],
  ['sainte', 'ste'],
]);

/** The words by which a search finds a line: its name, its railways and "subdivision", which people
 * write after the name. Both spellings are there, so that half a word finds them too. */
export function searchWords(name: string, companies: readonly Company[]): string {
  const words = fold([name, ...companies.map(companyWords), 'subdivision'].join(' ')).split(' ');
  return [...words, ...words.flatMap((word) => SPELLINGS.get(word) ?? [])].join(' ');
}

/** Whether every word of the query is among the {@link searchWords}, or is a part of one. */
export const wordsMatch = (words: string, query: string): boolean =>
  fold(query)
    .split(' ')
    .every((word) => words.includes(word));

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
      search: searchWords(option.name, companies),
    };
  });
}

export function searchMatches(catalogue: ReturnType<typeof searchCatalogue>, name: string) {
  return catalogue.filter((row) => wordsMatch(row.search, name));
}

export function missingMileage(ranges: readonly Range[], mp: number): string {
  if (!ranges.length) return t('search.noMileage');
  const left = ranges.findLast((r) => r.to < mp);
  const right = ranges.find((r) => r.from > mp);
  return left && right
    ? t('search.gap', { left: formatSearchMp(left.to), right: formatSearchMp(right.from) })
    : t('find.noInterval');
}
