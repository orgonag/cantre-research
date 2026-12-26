import { describe, expect, it, vi } from 'vitest';
import { askToKeep, asksTheUser, protection } from '../../src/logic/persistence.js';

/** A browser's storage manager that has not promised to keep the data, and answers `answer`. */
const manager = (answer: () => Promise<boolean>, kept = false) => ({
  persisted: vi.fn(() => Promise.resolve(kept)),
  persist: vi.fn(answer),
});

describe('asking the browser to keep the saved copy', () => {
  it('reports what the browser has promised, without asking', async () => {
    const yes = manager(() => Promise.resolve(true), true);
    expect(await protection(yes)).toBe('kept');
    expect(await protection(manager(() => Promise.resolve(true)))).toBe('open');
    expect(yes.persist).not.toHaveBeenCalled();
  });

  it('asks only while nothing is promised, and reports the answer', async () => {
    const kept = manager(() => Promise.resolve(true), true);
    expect(await askToKeep(kept)).toBe('kept');
    expect(kept.persist).not.toHaveBeenCalled();
    const granted = manager(() => Promise.resolve(true));
    expect(await askToKeep(granted)).toBe('kept');
    expect(granted.persist).toHaveBeenCalledTimes(1);
    expect(await askToKeep(manager(() => Promise.resolve(false)))).toBe('open');
  });

  it('never fails: a browser without the request, or one that refuses to answer, is unknown', async () => {
    expect(await askToKeep(undefined)).toBe('unknown');
    expect(await askToKeep({})).toBe('unknown');
    expect(await protection(undefined)).toBe('unknown');
    expect(await askToKeep(manager(() => Promise.reject(new Error('blocked'))))).toBe('unknown');
  });

  it('knows that Firefox shows the user a question and the others do not', () => {
    const firefox = 'Mozilla/5.0 (Android 16; Mobile; rv:147.0) Gecko/147.0 Firefox/147.0';
    const safari =
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1';
    const chrome =
      'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36';
    expect([firefox, safari, chrome].map(asksTheUser)).toEqual([true, false, false]);
  });
});
