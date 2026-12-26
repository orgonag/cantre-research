import { afterEach, describe, expect, it } from 'vitest';
import { setLang } from '../../src/i18n/index.js';
import { allYears, dayText, yearsText } from '../../src/logic/dates.js';

const zone = process.env['TZ'];
afterEach(() => {
  setLang('en');
  if (zone === undefined) delete process.env['TZ'];
  else process.env['TZ'] = zone;
});

describe('dayText', () => {
  it('writes the day in words, in the language of the app', () => {
    expect(dayText('2026-01-02')).toBe('January 2, 2026');
    setLang('fr');
    expect(dayText('2026-01-02')).toBe('2 janvier 2026');
  });

  it('keeps the day of the data on a phone in another time zone', () => {
    process.env['TZ'] = 'America/Vancouver'; // the evening before in local time
    expect(dayText('2026-01-02')).toBe('January 2, 2026');
    process.env['TZ'] = 'Pacific/Auckland';
    expect(dayText('2026-01-02')).toBe('January 2, 2026');
  });

  it('leaves anything that is not a day as it is', () => {
    for (const text of ['', 'v1', '2026-13-45', '2026-01-02T10:00:00Z']) {
      expect(dayText(text)).toBe(text);
    }
  });
});

describe('the years of the track records', () => {
  it('names a range, or the one year', () => {
    expect(yearsText({ oldest: 2013, newest: 2015 })).toBe('2013\u20132015');
    expect(yearsText({ oldest: 2012, newest: 2012 })).toBe('2012');
  });

  it('covers every province, whichever comes first', () => {
    const ab = { oldest: 2014, newest: 2017 };
    const nl = { oldest: 2012, newest: 2012 };
    const on = { oldest: 2013, newest: 2016 };
    expect(allYears({ ab, nl, on })).toEqual({ oldest: 2012, newest: 2017 });
    expect(allYears({ on, nl, ab })).toEqual({ oldest: 2012, newest: 2017 });
    expect(allYears({ nl })).toEqual(nl);
  });
});
