import { t } from '../i18n/index.js';
import { fmt } from './units.js';

/**
 * What a screen reader hears of the counter (spec §7): the words that the main screen shows, not
 * those of the strict match, which can be about another track. The strict match is heard through
 * the warnings, as it is seen.
 */

/** It speaks at most once in this many milliseconds. */
const MIN_INTERVAL_MS = 10_000;
/** A milepost has changed from 0.01 mile (16 m) on. The counter shows thousandths, and there the
 * reading of a phone that lies still never rests. */
const MIN_STEP_MI = 0.01;

export type Spoken = {
  readonly text: string;
  /** What makes it worth saying again, besides the milepost. Not the distance to the line: that
   * changes with every fix. */
  readonly state: string;
  /** Miles. Null without a milepost. */
  readonly mp: number | null;
  /** It may be over in a moment, so it is only said when it lasts. */
  readonly soon?: boolean;
};

/** What was said last and when. `state` is null while nothing was: `atMs` is then the start. */
export type Said = {
  readonly atMs: number;
  readonly state: string | null;
  readonly mp: number | null;
};

/** The parts as sentences. On the screen a middle dot stands between two short remarks. */
export const sentences = (parts: readonly string[]): string =>
  parts
    .flatMap((part) => part.split(' · '))
    .filter((part) => part !== '')
    .map((part) => (/[.…]$/.test(part) ? part : `${part}.`))
    .join(' ');

/** The counter in words, while it has a line to read. */
export function counterWords(shown: {
  readonly line: string;
  /** Miles. Null when the line has no milepost there. */
  readonly mp: number | null;
  /** The counter calls it a reference, because a warning goes with it. */
  readonly reference: boolean;
  readonly distance: string;
  readonly warnings: readonly string[];
  /** The warnings without their distances. */
  readonly about: readonly string[];
}): Spoken {
  const { line, mp, reference, distance, warnings, about } = shown;
  const milepost =
    mp === null
      ? t('hud.noTrackMp')
      : t(reference ? 'card.referenceMp' : 'card.mp', { value: fmt(mp, 3) });
  return {
    text: sentences([[line, milepost, distance].join(', '), ...warnings]),
    state: JSON.stringify([line, mp === null, reference, about]),
    mp,
  };
}

/** Whether the 10 s since then still run. A clock that was set back ends them, or it could silence
 * the app for hours. */
export function justSaid(last: Said, nowMs: number): boolean {
  const sinceMs = nowMs - last.atMs;
  return sinceMs >= 0 && sinceMs < MIN_INTERVAL_MS;
}

/** The text to say now, or null. A change inside the 10 s is not lost: the next call after them
 * still sees it. */
export function announce(now: Spoken, last: Said, nowMs: number): string | null {
  const moved = now.mp !== null && last.mp !== null && step(now.mp, last.mp) >= step(MIN_STEP_MI);
  if (now.state === last.state && !moved) return null;
  return justSaid(last, nowMs) && (last.state !== null || now.soon === true) ? null : now.text;
}
/** The difference in thousandths of a mile, as shown. Whole, so that 11.922 - 11.912 is ten. */
const step = (a: number, b = 0): number => Math.round(Math.abs(a - b) * 1000);
