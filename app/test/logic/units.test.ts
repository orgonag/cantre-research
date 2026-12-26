import { beforeEach, describe, expect, it } from 'vitest';
import { setLang } from '../../src/i18n/index.js';
import { parseSearch } from '../../src/logic/search.js';
import { coordinates, fmt, trackDistance } from '../../src/logic/units.js';

beforeEach(() => {
  setLang('en');
});

describe('trackDistance', () => {
  it('counts whole feet or metres near the track, where hundredths of a mile say nothing', () => {
    expect(trackDistance(5, 'mi')).toEqual({ distance: '16', unit: 'ft' });
    expect(trackDistance(5, 'km')).toEqual({ distance: '5', unit: 'm' });
    expect(trackDistance(99.9, 'km')).toEqual({ distance: '100', unit: 'm' });
  });

  it('shows fewer decimals the farther away the track is', () => {
    expect(trackDistance(100, 'km')).toEqual({ distance: '0.10', unit: 'km' });
    expect(trackDistance(9_990, 'km')).toEqual({ distance: '9.99', unit: 'km' });
    expect(trackDistance(12_345, 'km')).toEqual({ distance: '12.3', unit: 'km' });
    expect(trackDistance(608_070, 'km')).toEqual({ distance: '608', unit: 'km' });
    expect(trackDistance(608_070, 'mi')).toEqual({ distance: '378', unit: 'mi' });
  });

  it('uses the decimal comma in French', () => {
    setLang('fr');
    expect(trackDistance(12_345, 'km')).toEqual({ distance: '12,3', unit: 'km' });
    expect(trackDistance(5, 'mi')).toEqual({ distance: '16', unit: 'pi' });
  });
});

describe('coordinates', () => {
  it('are written the same in both languages, and can be typed back into the search', () => {
    const at = { lat: 52.123456789, lon: -106.6 };
    for (const lang of ['en', 'fr'] as const) {
      setLang(lang);
      expect(coordinates(at)).toBe('52.123457, -106.6');
      expect(parseSearch(coordinates(at))).toEqual({
        kind: 'coordinates',
        at: { lat: 52.123457, lon: -106.6 },
      });
    }
  });
});

describe('fmt', () => {
  it('writes a value that rounds to zero without a minus sign', () => {
    expect(fmt(-0.001, 2)).toBe('0.00');
    expect(fmt(-0.01, 2)).toBe('-0.01');
  });
});
