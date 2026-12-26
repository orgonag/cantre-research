import { METRES_PER_MILE } from '@cantre/core';
import type { LatLon } from '@cantre/core';
import { getLang, t } from '../i18n/index.js';
import type { Settings } from './settings.js';

/** How the app writes numbers, distances and coordinates. Mileposts are published marker numbers
 * in miles and are never converted. */

/** The two placeholders of a message that gives a distance. */
type Distance = { readonly distance: string; readonly unit: string };

/** Metres in one international foot (exact). */
const METRES_PER_FOOT = 0.3048;

/**
 * A number with fixed decimals in the active language's separator, without thousands grouping.
 * "-0.00" is written "0.00": a value that rounds to zero is zero, not negative.
 */
export function fmt(value: number, digits: number): string {
  const text = new Intl.NumberFormat(getLang() === 'fr' ? 'fr-CA' : 'en-CA', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
    useGrouping: false,
  }).format(value);
  return text.replace(/^[-−](0[.,]?0*)$/, '$1');
}

/** Whole feet or metres, however many: for the GPS accuracy, and for what is near. */
export function shortDistance(metres: number, units: Settings['units']): Distance {
  return units === 'mi'
    ? { distance: fmt(metres / METRES_PER_FOOT, 0), unit: t('unit.ft') }
    : { distance: fmt(metres, 0), unit: t('unit.m') };
}

/**
 * Distance to a track, never an accuracy band. Under 100 m whole feet or metres, so that
 * neighbouring lines are not both labelled 0.00 mi. Then miles or kilometres, with fewer decimals
 * the farther it is: a distance of hundreds of kilometres is only good to about 0.2 %.
 */
export function trackDistance(metres: number, units: Settings['units']): Distance {
  if (metres < 100) return shortDistance(metres, units);
  const value = metres / (units === 'mi' ? METRES_PER_MILE : 1000);
  return {
    distance: fmt(value, value < 10 ? 2 : value < 100 ? 1 : 0),
    unit: t(units === 'mi' ? 'unit.mi' : 'unit.km'),
  };
}

/** "52.1, -106.6": latitude first, in the form that the search accepts, with a decimal point in both
 * languages, so that a comma only ever separates the two. Six decimals are 0.1 m. */
export const coordinates = (at: LatLon): string =>
  [at.lat, at.lon].map((value) => String(Number(value.toFixed(6)))).join(', ');
