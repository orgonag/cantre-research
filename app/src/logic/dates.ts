import type { RecordYears } from '@cantre/data-client';
import { getLang } from '../i18n/index.js';

/**
 * A day from the data manifest ("2026-12-15") in words, in the language of the app: "December
 * 15, 2026" or "15 décembre 2026". The manifest counts days in UTC, so the day is also written
 * in UTC: a phone in Canada would otherwise show the day before. Text that is not a day is
 * returned as it is.
 */
export function dayText(day: string): string {
  const time = /^\d{4}-\d{2}-\d{2}$/.test(day) ? Date.parse(day) : Number.NaN;
  return Number.isNaN(time)
    ? day
    : new Intl.DateTimeFormat(getLang() === 'fr' ? 'fr-CA' : 'en-CA', {
        dateStyle: 'long',
        timeZone: 'UTC',
      }).format(time);
}

/** The years in which track records were created or last revised: "2013–2015", or "2012". */
export const yearsText = ({ oldest, newest }: RecordYears): string =>
  oldest === newest ? String(oldest) : `${String(oldest)}–${String(newest)}`;

/** From the oldest to the newest year of all provinces. There is always at least one. */
export function allYears(provinces: Readonly<Record<string, RecordYears>>): RecordYears {
  const years = Object.values(provinces);
  return {
    oldest: Math.min(...years.map((range) => range.oldest)),
    newest: Math.max(...years.map((range) => range.newest)),
  };
}
