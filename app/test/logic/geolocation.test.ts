import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MATCH_CONFIG } from '@cantre/core';
import type { MatchEvent } from '@cantre/core';
import { watchFixes } from '../../src/logic/geolocation.js';
import type { GeoErrorLike, GeoLike, GeoPositionLike } from '../../src/logic/geolocation.js';

/** A fake Geolocation that lets a test push positions and errors into the adapter. */
function fakeGeo(): {
  geo: GeoLike;
  push: (p: GeoPositionLike) => void;
  fail: (e: GeoErrorLike) => void;
  cleared: number[];
  options: PositionOptions[];
} {
  let ok: ((p: GeoPositionLike) => void) | null = null;
  let bad: ((e: GeoErrorLike) => void) | null = null;
  const cleared: number[] = [];
  const options: PositionOptions[] = [];
  const geo: GeoLike = {
    watchPosition(success, error, opts) {
      ok = success;
      bad = error ?? null;
      options.push(opts ?? {});
      return 7;
    },
    clearWatch(id) {
      cleared.push(id);
    },
  };
  return {
    geo,
    push: (p) => ok?.(p),
    fail: (e) => bad?.(e),
    cleared,
    options,
  };
}

const NOW = 1_700_000_000_000;
const position = (
  over: Partial<GeoPositionLike['coords']> = {},
  timestamp = NOW,
): GeoPositionLike => ({
  coords: {
    latitude: 52.1,
    longitude: -106.6,
    accuracy: 12,
    heading: null,
    speed: null,
    ...over,
  },
  timestamp,
});
const error = (code: number): GeoErrorLike => ({ code, message: 'x' });

describe('watchFixes', () => {
  it('maps a position to a fix event with accuracy, and omits null heading and speed', () => {
    const { geo, push } = fakeGeo();
    const events: MatchEvent[] = [];
    watchFixes(
      geo,
      () => NOW,
      (e) => events.push(e),
    );
    push(position());
    expect(events).toEqual([
      {
        type: 'fix',
        fix: { lat: 52.1, lon: -106.6, timestampMs: NOW, accuracyM: 12 },
      },
    ]);
    const fix = events[0];
    expect(fix !== undefined && fix.type === 'fix' && 'headingDeg' in fix.fix).toBe(false);
    expect(fix !== undefined && fix.type === 'fix' && 'speedMps' in fix.fix).toBe(false);
  });

  it('keeps a heading of 0 (north) and a speed of 0, as real values', () => {
    const { geo, push } = fakeGeo();
    const events: MatchEvent[] = [];
    watchFixes(
      geo,
      () => NOW,
      (e) => events.push(e),
    );
    push(position({ heading: 0, speed: 0 }));
    expect(events[0]).toMatchObject({ type: 'fix', fix: { headingDeg: 0, speedMps: 0 } });
  });

  it('omits a NaN or infinite heading or speed', () => {
    const { geo, push } = fakeGeo();
    const events: MatchEvent[] = [];
    watchFixes(
      geo,
      () => NOW,
      (e) => events.push(e),
    );
    push(position({ heading: Number.NaN, speed: Number.POSITIVE_INFINITY }, NOW + 1));
    const e = events[0];
    expect(e?.type === 'fix' && 'headingDeg' in e.fix).toBe(false);
    expect(e?.type === 'fix' && 'speedMps' in e.fix).toBe(false);
  });

  it('keeps the position but ignores impossible headings and negative speeds', () => {
    const { geo, push } = fakeGeo();
    const events: MatchEvent[] = [];
    watchFixes(
      geo,
      () => NOW,
      (e) => events.push(e),
    );
    for (const heading of [-1, 360, 719]) {
      push(position({ heading, speed: -1 }));
    }
    expect(events).toEqual(
      Array(3).fill({
        type: 'fix',
        fix: { lat: 52.1, lon: -106.6, timestampMs: NOW, accuracyM: 12 },
      }),
    );
  });

  it('ignores late callbacks after cleanup, including a queued denial or future fix', () => {
    const { geo, push, fail } = fakeGeo();
    const events: MatchEvent[] = [];
    const stop = watchFixes(
      geo,
      () => NOW,
      (e) => events.push(e),
    );
    stop();
    fail(error(1));
    push(position());
    push(position({}, NOW + 2000));
    expect(events).toEqual([]);
    expect(stop.droppedFutureFixes).toBe(0);
  });

  it('keeps a denied session blocked until the replacement watch receives a position', () => {
    const { geo, push, fail } = fakeGeo();
    const events: MatchEvent[] = [];
    watchFixes(
      geo,
      () => NOW,
      (e) => events.push(e),
      undefined,
      'denied',
    );
    fail(error(3));
    expect(events).toEqual([{ type: 'locationError', code: 'TIMEOUT' }]);
    push(position());
    expect(events[1]).toEqual({ type: 'permission', state: 'granted' });
    expect(events[2]).toMatchObject({ type: 'fix' });
  });

  it('takes a position with a wrong time as a sign that the location is allowed again', () => {
    const { geo, push } = fakeGeo();
    const events: MatchEvent[] = [];
    const stop = watchFixes(
      geo,
      () => NOW,
      (e) => events.push(e),
      undefined,
      'denied',
    );
    push(position({}, NOW + 2000));
    push(position({}, NOW + 3000));
    expect(events).toEqual([{ type: 'permission', state: 'granted' }]);
    expect(stop.droppedFutureFixes).toBe(2);
  });

  it('reports an absent device without starting a watch', () => {
    const events: MatchEvent[] = [];
    const stop = watchFixes(
      null,
      () => NOW,
      (e) => events.push(e),
    );
    expect(events).toEqual([{ type: 'locationError', code: 'UNAVAILABLE' }]);
    stop();
  });

  it.each([
    ['SecurityError', { type: 'permission', state: 'denied' }],
    ['NotAllowedError', { type: 'permission', state: 'denied' }],
    ['UnknownError', { type: 'locationError', code: 'UNAVAILABLE' }],
  ])('reports a synchronous %s without stopping the app', (name, expected) => {
    const { geo, cleared } = fakeGeo();
    geo.watchPosition = () => {
      throw new DOMException('blocked', name);
    };
    const events: MatchEvent[] = [];
    const stop = watchFixes(
      geo,
      () => NOW,
      (e) => events.push(e),
    );
    expect(events).toEqual([expected]);
    stop();
    expect(cleared).toEqual([]);
  });

  it('maps PERMISSION_DENIED to a permission:denied event', () => {
    const { geo, fail } = fakeGeo();
    const events: MatchEvent[] = [];
    watchFixes(
      geo,
      () => NOW,
      (e) => events.push(e),
    );
    fail(error(1));
    expect(events).toEqual([{ type: 'permission', state: 'denied' }]);
  });

  it('maps a timeout to locationError TIMEOUT and other errors to UNAVAILABLE', () => {
    const { geo, fail } = fakeGeo();
    const events: MatchEvent[] = [];
    watchFixes(
      geo,
      () => NOW,
      (e) => events.push(e),
    );
    fail(error(3));
    fail(error(2));
    fail(error(99));
    expect(events).toEqual([
      { type: 'locationError', code: 'TIMEOUT' },
      { type: 'locationError', code: 'UNAVAILABLE' },
      { type: 'locationError', code: 'UNAVAILABLE' },
    ]);
  });

  it('drops a fix 2 s ahead of the clock and counts it', () => {
    const { geo, push } = fakeGeo();
    const events: MatchEvent[] = [];
    const drops: number[] = [];
    const stop = watchFixes(
      geo,
      () => NOW,
      (e) => events.push(e),
      (n) => drops.push(n),
    );
    push(position({}, NOW + 2000));
    expect(events).toEqual([]);
    expect(stop.droppedFutureFixes).toBe(1);
    expect(drops).toEqual([1]);
    push(position({}, NOW + 3000));
    expect(stop.droppedFutureFixes).toBe(2);
  });

  it('keeps a fix exactly at the tolerance and a fix in the past', () => {
    const { geo, push } = fakeGeo();
    const events: MatchEvent[] = [];
    const stop = watchFixes(
      geo,
      () => NOW,
      (e) => events.push(e),
    );
    push(position({}, NOW + MATCH_CONFIG.futureFixToleranceMs));
    push(position({}, NOW - 60_000));
    expect(events).toHaveLength(2);
    expect(stop.droppedFutureFixes).toBe(0);
  });

  it('re-grants permission before the first fix that follows a denial', () => {
    const { geo, push, fail } = fakeGeo();
    const events: MatchEvent[] = [];
    watchFixes(
      geo,
      () => NOW,
      (e) => events.push(e),
    );
    fail(error(1));
    push(position());
    push(position({}, NOW + 1));
    expect(events.map((e) => e.type)).toEqual(['permission', 'permission', 'fix', 'fix']);
    expect(events[1]).toEqual({ type: 'permission', state: 'granted' });
  });

  it('asks for a fresh high-accuracy position and stops the watch on cleanup', () => {
    const { geo, cleared, options } = fakeGeo();
    const stop = watchFixes(
      geo,
      () => NOW,
      () => undefined,
    );
    // After 10 s without a position the browser reports TIMEOUT.
    expect(options[0]).toEqual({ enableHighAccuracy: true, maximumAge: 0, timeout: 10_000 });
    stop();
    stop();
    expect(cleared).toEqual([7]);
  });

  describe('after a refusal, with the device of the page and those of new frames', () => {
    let clock = NOW;
    let own = fakeGeo();
    let frames: ReturnType<typeof fakeGeo>[] = [];
    let removed: number[] = [];
    let seen: string[] = [];
    let watch: () => () => void;

    beforeEach(async () => {
      clock = NOW;
      own = fakeGeo();
      frames = [];
      removed = [];
      seen = [];
      vi.stubGlobal('navigator', { geolocation: own.geo });
      vi.stubGlobal('document', {
        createElement: () => {
          const nth = frames.push(fakeGeo()) - 1;
          return {
            contentWindow: { navigator: { geolocation: frames[nth]?.geo } },
            remove: () => removed.push(nth),
          };
        },
        body: { append: () => undefined },
      });
      vi.resetModules(); // The module remembers what was refused.
      const page = await import('../../src/logic/geolocation.js');
      watch = () =>
        page.watchFixes(
          undefined,
          () => clock,
          (e) => seen.push(e.type === 'permission' ? e.state : e.type),
          undefined,
          seen.findLast((e) => e === 'denied' || e === 'granted') === 'denied'
            ? 'denied'
            : 'granted',
        );
      // The app starts, and the user refuses.
      const start = watch();
      clock += 3000;
      own.fail(error(1));
      start();
      expect(seen.splice(0)).toEqual(['denied']);
      seen.push('denied');
    });
    afterEach(() => {
      vi.unstubAllGlobals();
    });

    it('asks through a new frame when the page is refused unasked, and keeps an allowed one', () => {
      const second = watch();
      own.fail(error(1));
      expect(seen).toEqual(['denied']); // The question of the frame is open.
      frames[0]?.fail(error(1));
      expect(seen).toEqual(['denied', 'denied']);
      second();

      const third = watch();
      own.fail(error(1));
      expect(removed).toEqual([0]);
      frames[1]?.push(position());
      expect(seen).toEqual(['denied', 'denied', 'granted', 'fix']);
      third();
      expect(frames[1]?.cleared).toEqual([7]);

      // The signal was lost, and the user taps Retry GPS: no new question.
      watch();
      own.fail(error(1));
      frames[1]?.push(position());
      expect(seen).toEqual(['denied', 'denied', 'granted', 'fix', 'fix']);
      expect(frames).toHaveLength(2);
      expect(removed).toEqual([0]);
    });

    it.each([2, 3])('says that the location is allowed when a frame gets the error %i', (code) => {
      const second = watch();
      own.fail(error(1));
      frames[0]?.fail(error(code));
      frames[0]?.fail(error(code));
      expect(seen).toEqual(['denied', 'granted', 'locationError', 'locationError']);
      second();
    });

    it('says that the location is allowed when the page has no position', () => {
      watch();
      own.fail(error(2));
      expect(seen).toEqual(['denied', 'granted', 'locationError']);
    });

    describe('a timeout of the page, which can come while its question is still open', () => {
      let state = 'prompt';
      const answered = (): Promise<void> => new Promise((resolve) => setTimeout(resolve));
      beforeEach(() => {
        state = 'prompt';
        const permissions = { query: () => Promise.resolve({ state }) };
        vi.stubGlobal('navigator', { geolocation: own.geo, permissions });
      });

      it('means that the location is allowed only when the browser says so', async () => {
        watch();
        own.fail(error(3));
        await answered();
        expect(seen).toEqual(['denied', 'locationError']);
        state = 'granted';
        own.fail(error(3));
        await answered();
        expect(seen.splice(2)).toEqual(['locationError', 'granted', 'locationError']);
      });

      it('says nothing more after a position', async () => {
        state = 'granted';
        watch();
        own.fail(error(3));
        own.push(position());
        await answered();
        expect(seen).toEqual(['denied', 'locationError', 'granted', 'fix']);
      });

      it('says nothing more after the watch has ended', async () => {
        state = 'granted';
        const stop = watch();
        own.fail(error(3));
        stop();
        await answered();
        expect(seen).toEqual(['denied', 'locationError']);
      });

      it('leaves the refusal in a browser that cannot say', async () => {
        vi.stubGlobal('navigator', { geolocation: own.geo });
        watch();
        own.fail(error(3));
        await answered();
        expect(seen).toEqual(['denied', 'locationError']);
      });
    });

    it('does not ask twice when the user has just answered', () => {
      watch();
      clock += 500;
      own.fail(error(1));
      expect(frames).toEqual([]);
      expect(seen).toEqual(['denied', 'denied']);
    });

    it('uses the device of the page again when that works', () => {
      watch();
      own.push(position());
      expect(frames).toEqual([]);
      expect(seen).toEqual(['denied', 'granted', 'fix']);
    });
  });

  it('asks once at the start, however fast the refusal is', () => {
    const { geo, fail } = fakeGeo();
    vi.stubGlobal('navigator', { geolocation: geo });
    const events: MatchEvent[] = [];
    try {
      watchFixes(
        undefined,
        () => NOW,
        (e) => events.push(e),
      );
      fail(error(1)); // A second question would need a document, which this test has not.
      expect(events).toEqual([{ type: 'permission', state: 'denied' }]);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
