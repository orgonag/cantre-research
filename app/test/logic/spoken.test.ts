import { afterEach, describe, expect, it } from 'vitest';
import { setLang } from '../../src/i18n/index.js';
import { announce, counterWords, justSaid, sentences } from '../../src/logic/spoken.js';
import type { Said, Spoken } from '../../src/logic/spoken.js';

afterEach(() => {
  setLang('en');
});

const alpha = {
  line: 'Alpha',
  mp: 11.912,
  reference: false,
  distance: '12 ft from this line',
  warnings: [],
  about: [],
};

describe('counterWords', () => {
  it('says the line, its milepost as shown and the distance', () => {
    expect(counterWords(alpha).text).toBe('Alpha, MP 11.912, 12 ft from this line.');
    setLang('fr');
    expect(counterWords({ ...alpha, distance: 'À 12 pi de la voie principale' }).text).toBe(
      'Alpha, PM 11,912, À 12 pi de la voie principale.',
    );
  });

  it('calls a reference a reference and gives each warning as a sentence', () => {
    const { text } = counterWords({
      ...alpha,
      reference: true,
      warnings: ['Route uncertain · Choose route', 'Unverified reference points'],
    });
    expect(text).toBe(
      'Alpha, Reference MP 11.912, 12 ft from this line. Route uncertain. Choose route. Unverified reference points.',
    );
  });

  it('gives a remark that ends with a stop or with dots no second one', () => {
    expect(sentences(['Getting location…', '', 'Route uncertain · Choose route', 'Stopped.'])).toBe(
      'Getting location… Route uncertain. Choose route. Stopped.',
    );
  });

  it('never makes a number of a missing milepost', () => {
    expect(counterWords({ ...alpha, mp: null }).text).toBe(
      'Alpha, Milepost unavailable, 12 ft from this line.',
    );
  });
});

describe('announce', () => {
  const said = (now: Spoken, atMs: number): Said => ({ atMs, state: now.state, mp: now.mp });
  const nothingYet: Said = { atMs: 0, state: null, mp: null };
  const first = counterWords(alpha);

  it('says the first reading at once', () => {
    expect(announce(first, nothingYet, 0)).toBe(first.text);
  });

  it('says nothing new for 10 s, then the new milepost', () => {
    const next = counterWords({ ...alpha, mp: 12.4 });
    expect(announce(next, said(first, 50_000), 59_999)).toBeNull();
    expect(announce(next, said(first, 50_000), 60_000)).toBe(next.text);
  });

  it.each([
    ['the distance', { distance: '14 ft from this line' }],
    ['less than a hundredth of a mile', { mp: 11.921 }],
    ['nothing at all', {}],
  ])('stays silent when %s changed, so a phone that lies still is quiet', (_what, change) => {
    expect(announce(counterWords({ ...alpha, ...change }), said(first, 0), 60_000)).toBeNull();
  });

  it.each([
    ['the milepost by a hundredth', { mp: 11.922 }],
    ['the line', { line: 'Beta' }],
    ['the milepost to none', { mp: null }],
    ['the milepost to a reference', { reference: true }],
    ['a warning', { warnings: ['Route uncertain'], about: ['Route uncertain'] }],
  ])('speaks when %s changed', (_what, change) => {
    const next = counterWords({ ...alpha, ...change });
    expect(announce(next, said(first, 0), 60_000)).toBe(next.text);
  });

  it('gives the GPS 10 s before it says that it is waiting, but a reading at once', () => {
    const waiting: Spoken = { text: 'Getting location…', state: 'waiting', mp: null, soon: true };
    expect(announce(waiting, nothingYet, 9_999)).toBeNull();
    expect(announce(first, nothingYet, 2_000)).toBe(first.text);
    expect(announce(waiting, nothingYet, 10_000)).toBe(waiting.text);
  });

  it('is not silenced by a clock that was set back', () => {
    const next = counterWords({ ...alpha, mp: 12.4 });
    expect(announce(next, said(first, 3_600_000), 5_000)).toBe(next.text);
  });

  it('counts for 10 s as just said', () => {
    expect(justSaid(said(first, 50_000), 50_000)).toBe(true);
    expect(justSaid(said(first, 50_000), 59_999)).toBe(true);
    expect(justSaid(said(first, 50_000), 60_000)).toBe(false);
    expect(justSaid(said(first, 3_600_000), 5_000)).toBe(false);
  });
});
