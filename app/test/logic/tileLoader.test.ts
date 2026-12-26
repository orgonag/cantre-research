import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { tileLoader } from '../../src/logic/tileLoader.js';

const url = (x: number) => `https://tiles.example/14/${String(x)}/5.pbf`;
const BYTES = new Uint8Array([26, 120, 2]);

/** How the host answers: with the tile, not at all, or with a status. */
type Answer =
  | 'the tile'
  | 'a slow tile' // begins after 20 s, and comes in two parts, 20 s apart
  | 'nothing'
  | 'a refusal'
  | 'half of the tile'
  | number;

/** A tile host that notes when it was asked (seconds) and for which tile. */
function start(first: Answer) {
  const begun = Date.now();
  const asked: {
    at: number;
    url: string;
    headers: RequestInit['headers'];
    signal: RequestInit['signal'];
  }[] = [];
  const state: { answer: (url: string) => Answer } = { answer: () => first };
  const tiles = tileLoader((address, init) => {
    const { headers: sent, signal } = init;
    asked.push({ at: (Date.now() - begun) / 1000, url: address, headers: sent, signal });
    const answer = state.answer(address);
    if (answer === 'a refusal') return Promise.reject(new TypeError('Failed to fetch'));
    if (answer === 'nothing') {
      return new Promise((_, reject) => {
        signal?.addEventListener('abort', () => {
          reject(new DOMException('aborted', 'AbortError'));
        });
      });
    }
    if (typeof answer === 'number') return Promise.resolve(new Response(null, { status: answer }));
    const body = new ReadableStream<Uint8Array>({
      start: (stream) => {
        if (answer === 'a slow tile') {
          signal?.addEventListener('abort', () => {
            stream.error(new DOMException('aborted', 'AbortError'));
          });
          setTimeout(() => {
            stream.enqueue(BYTES.slice(0, 1));
          }, 40_000);
          setTimeout(() => {
            stream.enqueue(BYTES.slice(1));
            stream.close();
          }, 60_000);
          return;
        }
        stream.enqueue(BYTES.slice(0, 1));
        if (answer === 'half of the tile') {
          stream.error(new TypeError('network error'));
          return;
        }
        stream.enqueue(BYTES.slice(1));
        stream.close();
      },
    });
    const headers = { 'Cache-Control': 'max-age=60', Expires: 'Fri, 01 Jan 2027 00:00:00 GMT' };
    return new Promise((answered) => {
      const begin = (): void => {
        answered(new Response(body, { headers }));
      };
      if (answer === 'a slow tile') setTimeout(begin, 20_000);
      else begin();
    });
  });
  /** Asks for a tile as the map library does, and notes what became of it. */
  const need = (x: number) => {
    const map = new AbortController();
    const tile: { came?: Awaited<ReturnType<typeof tiles.load>>; failed?: unknown } = {};
    void tiles.load(url(x), { accept: 'image/webp' }, map.signal).then(
      (came) => {
        tile.came = came;
      },
      (error: unknown) => {
        tile.failed = error;
      },
    );
    return {
      tile,
      notNeeded: () => {
        map.abort();
      },
    };
  };
  const times = (x: number) => asked.filter((one) => one.url === url(x)).map(({ at }) => at);
  return { tiles, state, asked, need, times };
}

const seconds = (n: number) => vi.advanceTimersByTimeAsync(n * 1000);

describe('a basemap tile', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('reaches the map with the time until which it is valid', async () => {
    const { need, asked } = start('the tile');
    const { tile } = need(1);
    await seconds(0);
    expect(tile).toEqual({
      came: {
        data: BYTES.buffer,
        cacheControl: 'max-age=60',
        expires: 'Fri, 01 Jan 2027 00:00:00 GMT',
      },
    });
    expect(asked).toHaveLength(1);
    expect(asked[0]?.headers).toEqual({ accept: 'image/webp' });
    expect(vi.getTimerCount()).toBe(0);
  });

  it('that takes over 30 s but goes on arriving is asked for once', async () => {
    const { need, times } = start('a slow tile');
    const { tile } = need(1);
    await seconds(70);
    expect(tile.came).toMatchObject({ data: BYTES.buffer });
    expect(times(1)).toEqual([0]);
  });

  it.each(['a refusal', 'half of the tile', 500, 503, 429] as const)(
    'is asked for again, after longer and longer waits, when the answer is %s',
    async (answer) => {
      const { need, times, state } = start(answer);
      const { tile } = need(1);
      await seconds(920);
      expect(times(1)).toEqual([0, 5, 15, 35, 75, 155, 315, 615, 915]);
      expect(tile).toEqual({}); // For the map it is on its way.
      state.answer = () => 'the tile';
      await seconds(300);
      expect(tile.came).toMatchObject({ data: BYTES.buffer });
      expect(times(1)).toHaveLength(10);
    },
  );

  it('that sends nothing for 30 s is asked for again', async () => {
    const { need, times, asked } = start('nothing');
    const { tile } = need(1);
    await seconds(80);
    expect(times(1)).toEqual([0, 35, 75]);
    expect(asked[0]?.signal?.aborted).toBe(true);
    expect(tile).toEqual({});
  });

  it.each([404, 403])('that the host does not have (%i) is not asked for again', async (status) => {
    const { need, times } = start(status);
    const { tile } = need(1);
    await seconds(600);
    expect(tile.came).toMatchObject({ status });
    expect(times(1)).toEqual([0]);
  });

  it('is asked for at once when the connection or the user returns', async () => {
    const { tiles, need, times } = start('a refusal');
    const one = need(1);
    const two = need(2);
    await seconds(100);
    tiles.again();
    await seconds(0);
    expect(times(1)).toEqual([0, 5, 15, 35, 75, 100]);
    expect(times(2)).toEqual([0, 5, 15, 35, 75, 100]);
    expect([one.tile, two.tile]).toEqual([{}, {}]);
  });

  it('is asked for soon again when the first attempt after a return comes too early', async () => {
    const { tiles, need, times } = start('a refusal');
    need(1);
    await seconds(1000); // The next attempt would be at 1215 s, and the one after it at 1515 s.
    tiles.again();
    await seconds(60);
    expect(times(1).slice(-5)).toEqual([915, 1000, 1005, 1015, 1035]);
  });

  it('that is being asked for on a return is asked for soon again when nothing comes', async () => {
    const { tiles, state, need, times } = start('a refusal');
    need(1);
    await seconds(900);
    state.answer = () => 'nothing';
    await seconds(20); // Asked for at 915 s. The attempt ends at 945 s.
    tiles.again();
    await seconds(60);
    expect(times(1).slice(-3)).toEqual([615, 915, 950]);
  });

  it('waits 5 s at most once another one has come, and is not asked for more often', async () => {
    const { need, times, state } = start('a refusal');
    need(1);
    await seconds(80); // The next attempt would be at 155 s.
    state.answer = (address) => (address === url(1) ? 'a refusal' : 'the tile');
    for (let x = 10; x < 22; x += 1) {
      need(x);
      await seconds(1);
    }
    expect(times(1)).toEqual([0, 5, 15, 35, 75, 85, 90]);
  });

  it('that was being asked for when another one came waits no longer than the others', async () => {
    const { need, times, state } = start('nothing');
    need(1);
    await seconds(210); // Asked for at 195 s. The attempt ends at 225 s.
    expect(times(1)).toEqual([0, 35, 75, 125, 195]);
    state.answer = (address) => (address === url(1) ? 'nothing' : 'the tile');
    need(2);
    await seconds(25);
    expect(times(1)).toEqual([0, 35, 75, 125, 195, 230]);
  });

  it('is given up when the map does not need it any more', async () => {
    const { need, asked } = start('nothing');
    const running = need(1);
    await seconds(1);
    running.notNeeded();
    await seconds(0);
    expect(asked[0]?.signal?.aborted).toBe(true);
    expect(running.tile.failed).toBeInstanceOf(Error);
    // The library knows it by this name, and sends it to its worker as a plain error.
    expect(running.tile.failed).toHaveProperty('name', 'AbortError');
    expect(running.tile.failed).not.toBeInstanceOf(DOMException);

    const { need: needOther, asked: askedOther } = start('a refusal');
    const waiting = needOther(1);
    await seconds(1);
    waiting.notNeeded();
    await seconds(0); // The library loads only a few pictures at a time, so it needs the place.
    expect(waiting.tile.failed).toBeInstanceOf(Error);
    await seconds(600);
    expect(askedOther).toHaveLength(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('is given up when the basemap goes, whether or not the map says so', async () => {
    const { tiles, need, asked, state } = start('a refusal');
    const waiting = need(1);
    await seconds(1);
    state.answer = () => 'nothing';
    const running = need(2);
    await seconds(1);
    tiles.stop();
    await seconds(0);
    expect(waiting.tile.failed).toBeInstanceOf(Error);
    expect(running.tile.failed).toBeInstanceOf(Error);
    tiles.again();
    await seconds(600);
    expect(asked).toHaveLength(2);
    expect(vi.getTimerCount()).toBe(0);

    state.answer = () => 'the tile';
    const later = need(3);
    await seconds(0);
    expect(later.tile.came).toMatchObject({ data: BYTES.buffer });
  });
});
