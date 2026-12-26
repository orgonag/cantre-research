import type { BrowserContext, Page, Route } from '@playwright/test';
import {
  BASEMAP_HOST,
  PLACES,
  TRACK_RGB,
  closeSheet,
  countColour,
  dotInTheMiddle,
  expect,
  inTheMiddle,
  moveTo,
  openAndInstall,
  openApp,
  openScreen,
  test,
} from './helpers';
import type { Place, Traffic } from './helpers';

/**
 * The map itself, measured on the picture it draws: fingers, following, the basemap coming back,
 * the colour theme, and the card with a tapped reading.
 */

const mapOf = (page: Page) => page.locator('.map__canvas');
const recentre = (page: Page) => page.locator('.hud-recenter');

/** A fix with a wide accuracy ring. The ring is a circle on the ground, so it shows the scale. */
const WIDE = { ...PLACES.chain, accuracy: 200 };
/** The ring on the plain light background: 15 % of the dot's blue over #f2f1ec. */
const RING_RGB = [207, 217, 224] as const;

/** The accuracy ring. The borders of the buttons have nearly the same colour, so only the middle
 * counts. One zoom level doubles the ring's radius: 7.6 times the area left around the dot. */
const ringPixels = (page: Page, context: BrowserContext) =>
  inTheMiddle(page, context, RING_RGB, 3, 60);

/** Lets the test say whether the page is seen. Call it before the app opens. */
async function pageStarts(page: Page, start: DocumentVisibilityState): Promise<void> {
  await page.addInitScript((first) => {
    let state = first;
    Object.defineProperty(document, 'visibilityState', { get: () => state });
    window.addEventListener('test:visibility', (event) => {
      state = (event as CustomEvent<DocumentVisibilityState>).detail;
      document.dispatchEvent(new Event('visibilitychange'));
    });
  }, start);
}
const pageTurns = (page: Page, state: DocumentVisibilityState): Promise<unknown> =>
  page.evaluate(
    (detail) => window.dispatchEvent(new CustomEvent('test:visibility', { detail })),
    state,
  );

/** Track pixels well above the fix. The track there runs due east-west, so a flat, north-up map
 * has none. */
async function trackAboveTheFix(page: Page, context: BrowserContext): Promise<number> {
  const area = { x: 0, y: 0.2, w: 0.8, h: 0.25 };
  return countColour(context, await mapOf(page).screenshot(), TRACK_RGB, 15, area);
}

/** Opens the app on `WIDE` and waits until the dot, the ring and the track are drawn. */
async function openOnWideFix(
  page: Page,
  context: BrowserContext,
  stay: (place: Place) => Promise<void>,
): Promise<number> {
  await stay(WIDE);
  await openApp(page);
  await expect(page.locator('.hud-mp')).toHaveText(/11\.\d{3}/);
  await expect(page.locator('.map__status')).toHaveCount(0);
  await expect.poll(() => ringPixels(page, context)).toBeGreaterThan(200);
  await expect
    .poll(async () => countColour(context, await mapOf(page).screenshot(), TRACK_RGB, 24))
    .toBeGreaterThan(100);
  return ringPixels(page, context);
}

/** Takes the graphics memory of the page away, as a browser may do in the background. The answer
 *  gives it back. */
async function takeDrawing(page: Page): Promise<() => Promise<void>> {
  await page.evaluate(() => {
    const canvas = document.querySelector<HTMLCanvasElement>('.map__canvas canvas');
    const drawing = canvas?.getContext('webgl2')?.getExtension('WEBGL_lose_context');
    if (!drawing) throw new Error('no drawing to take away');
    Object.assign(globalThis, { drawing });
    return new Promise<void>((done) => {
      canvas?.addEventListener(
        'webglcontextlost',
        () => {
          done();
        },
        { once: true },
      );
      drawing.loseContext();
    });
  });
  return () =>
    page.evaluate(() => {
      (globalThis as unknown as { drawing: WEBGL_lose_context }).drawing.restoreContext();
    });
}

type Finger = readonly [x: number, y: number];

/** Two fingers moving from `at(0)` to `at(1)`, positions in CSS pixels from the map's middle. */
async function twoFingers(
  page: Page,
  context: BrowserContext,
  at: (progress: number) => readonly [Finger, Finger],
): Promise<void> {
  const box = await mapOf(page).boundingBox();
  if (!box) throw new Error('no map');
  const cdp = await context.newCDPSession(page);
  const points = (progress: number) =>
    at(progress).map(([x, y], id) => ({
      x: box.x + box.width / 2 + x,
      y: box.y + box.height / 2 + y,
      id,
    }));
  const steps = 24;
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: points(0) });
  for (let i = 1; i <= steps; i += 1) {
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchMove',
      touchPoints: points(i / steps),
    });
  }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await cdp.detach();
}

test('a fix that arrives during a zoom does not cut the zoom short', async ({
  page,
  context,
  stay,
}) => {
  const before = await openOnWideFix(page, context, stay);
  await page.getByRole('button', { name: 'Zoom in', exact: true }).click();
  await stay({ ...WIDE, longitude: -106.0502 });
  await expect.poll(() => ringPixels(page, context)).toBeGreaterThan(6 * before);
  await expect(recentre(page)).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(() => dotInTheMiddle(page, context)).toBeGreaterThan(160);
});

test('the map follows the train', async ({ page, context, stay }) => {
  await stay(PLACES.chain);
  await openApp(page);
  await expect(page.locator('.hud-mp')).toHaveText(/11\.9\d{2}/);
  await expect(page.locator('.map__status')).toHaveCount(0);
  await expect.poll(() => dotInTheMiddle(page, context)).toBeGreaterThan(100);
  await stay({ ...PLACES.chain, longitude: PLACES.chain.longitude + 0.04 });
  await expect(page.locator('.hud-mp')).toHaveText(/13\.\d{3}/);
  await expect.poll(() => dotInTheMiddle(page, context)).toBeGreaterThan(100);
});

for (const [name, twice] of [
  ['double tap', (page: Page, x: number, y: number) => page.touchscreen.tap(x, y)],
  ['double click', (page: Page, x: number, y: number) => page.mouse.dblclick(x, y)],
] as const) {
  test(`a ${name} zooms in and keeps following`, async ({ page, context, stay, hasTouch }) => {
    test.skip(name === 'double tap' && !hasTouch);
    const before = await openOnWideFix(page, context, stay);
    const box = await mapOf(page).boundingBox();
    if (!box) throw new Error('no map');
    const [x, y] = [box.x + box.width / 2 - 60, box.y + box.height / 2 - 60];
    await twice(page, x, y);
    if (name === 'double tap') await twice(page, x, y);
    await expect.poll(() => ringPixels(page, context)).toBeGreaterThan(6 * before);
    await expect(recentre(page)).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('.map__tap, .asset-panel')).toHaveCount(0);
    const scale = await page.evaluate(() => devicePixelRatio);
    await expect.poll(() => dotInTheMiddle(page, context)).toBeGreaterThan(160 * scale * scale);
  });
}

test.describe('two fingers', () => {
  test.skip(({ hasTouch, browserName }) => !hasTouch || browserName !== 'chromium');

  test('a pinch zooms, keeps following and leaves the fix in the middle', async ({
    page,
    context,
    stay,
  }) => {
    const before = await openOnWideFix(page, context, stay);
    // No hand keeps the midpoint still: here it drifts 14 px while the fingers move apart.
    await twoFingers(page, context, (k) => [
      [-30 - 40 * k + 14 * k, 4 * k],
      [30 + 40 * k + 14 * k, 4 * k],
    ]);
    await expect.poll(() => ringPixels(page, context)).toBeGreaterThan(5 * before);
    await expect(recentre(page)).toHaveAttribute('aria-pressed', 'true');
    const scale = await page.evaluate(() => devicePixelRatio);
    await expect.poll(() => dotInTheMiddle(page, context)).toBeGreaterThan(160 * scale * scale);
  });

  test('a twist or a two-finger push does not turn or tilt the map', async ({
    page,
    context,
    stay,
  }) => {
    const before = await openOnWideFix(page, context, stay);
    expect(await trackAboveTheFix(page, context)).toBe(0);
    await twoFingers(page, context, (k) => {
      const angle = (k * Math.PI) / 3;
      const [x, y] = [70 * Math.cos(angle), 70 * Math.sin(angle)];
      return [
        [x, y],
        [-x, -y],
      ];
    });
    await page.waitForTimeout(500); // Any turn settles.
    expect(await trackAboveTheFix(page, context)).toBe(0);
    // Both fingers up the screen, the gesture that tilts: a tilt flattens the ring.
    await twoFingers(page, context, (k) => [
      [-50, 60 - 120 * k],
      [50, 60 - 120 * k],
    ]);
    await expect
      .poll(async () => Math.abs((await ringPixels(page, context)) / before - 1))
      .toBeLessThan(0.1);
    await expect(recentre(page)).toHaveAttribute('aria-pressed', 'true');
  });
});

test('Shift and the arrow keys do not turn the map', async ({ page, context, stay }) => {
  await openOnWideFix(page, context, stay);
  await mapOf(page).locator('canvas').focus();
  for (let i = 0; i < 3; i += 1) await page.keyboard.press('Shift+ArrowRight');
  await page.waitForTimeout(500); // Any turn settles.
  expect(await trackAboveTheFix(page, context)).toBe(0);
  await expect(recentre(page)).toHaveAttribute('aria-pressed', 'true');
});

test.describe('a basemap that could not be loaded', () => {
  const NOTICE = 'the plain background is shown';
  const STAND_IN: readonly [number, number, number] = [0xff, 0x00, 0xff];

  const ROAD: readonly [number, number, number] = [0x00, 0xff, 0x00];
  /** A vector tile whose layer "roads" has one area, the whole tile. */
  const ROAD_TILE = Buffer.from(
    '1a200a05726f61647312121803220e0900001a80400000' + '8040ff3f000f2880207802',
    'hex',
  );
  const RELIEF: readonly [number, number, number] = [0x00, 0xff, 0xff];
  /** A picture of one pixel in that colour. */
  const RELIEF_TILE = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGNg+P8fAAMBAf+2EqLVAAAAAElFTkSuQmCC',
    'base64',
  );

  /** The user has roads and places on. */
  async function turnedOn(page: Page, traffic: Traffic): Promise<void> {
    traffic.basemapConsented = true;
    await page.addInitScript(() => {
      localStorage.setItem('cantre.settings.v1', JSON.stringify({ basemap: true }));
    });
  }
  const connectionReturns = (page: Page) =>
    page.evaluate(() => window.dispatchEvent(new Event('online')));
  async function turnOff(page: Page): Promise<void> {
    await page.locator('.layer-button').click();
    await page.getByRole('button', { name: 'Turn off roads and places' }).click();
    await closeSheet(page);
  }

  /** The basemap host: refuses everything until `up`, then answers with a one-colour style. */
  async function basemapHost(context: BrowserContext): Promise<{ up: boolean; asked: number }> {
    const host = { up: false, asked: 0 };
    await context.route(`**://${BASEMAP_HOST}/**`, (route) => {
      host.asked += 1;
      if (!host.up) return route.abort('failed');
      const paint = { 'background-color': '#ff00ff' };
      return route.fulfill({
        json: { version: 8, sources: {}, layers: [{ id: 'bg', type: 'background', paint }] },
      });
    });
    return host;
  }

  type Answer = 'comes' | 'is lost' | 'is not there' | 'is broken';

  /** A host whose style only names the place of its list of tiles, as the real one does. */
  async function hostWithList(context: BrowserContext, list: 'fails' | 'never comes' | 'comes') {
    const host = {
      asked: { style: 0, list: 0, tiles: 0 },
      // Which tiles were asked for. A test can empty it.
      wanted: [] as string[],
      list,
      // What the test holds back: the style, while `styleWaits`, and the symbols that it can name.
      held: { style: [] as Route[], symbols: [] as Route[] },
      styleWaits: false,
      withSymbols: false,
      // The style shows a relief, which consists of pictures, in place of the roads.
      withRelief: false,
      // The answer to a tile, by zoom level, and how long it takes until a tile is lost (ms).
      tile: ((): Answer => 'is lost') as (z: number) => Answer,
      lostAfter: 300,
    };
    const { asked, held } = host;
    await context.route(`**://${BASEMAP_HOST}/**`, async (route) => {
      const { pathname } = new URL(route.request().url());
      if (pathname.startsWith('/symbols')) {
        held.symbols.push(route);
        return;
      }
      const [, z] = /^\/tiles\/(\d+)\//.exec(pathname) ?? [];
      if (z !== undefined) {
        asked.tiles += 1;
        host.wanted.push(pathname);
        const answer = host.tile(Number(z));
        await new Promise((done) => setTimeout(done, answer === 'is lost' ? host.lostAfter : 300));
        if (answer === 'is lost') return route.abort('failed');
        if (answer === 'is not there') return route.fulfill({ status: 404 });
        if (answer === 'is broken') return route.fulfill({ body: 'no tile' });
        return route.fulfill({ body: host.withRelief ? RELIEF_TILE : ROAD_TILE });
      }
      if (pathname === '/list') {
        asked.list += 1;
        if (host.list === 'never comes') return;
        if (host.list === 'fails') return route.abort('failed');
        const tiles = [`https://${BASEMAP_HOST}/tiles/{z}/{x}/{y}`];
        return route.fulfill({ json: { tilejson: '3.0.0', tiles } });
      }
      asked.style += 1;
      if (host.styleWaits) {
        held.style.push(route);
        return;
      }
      const url = `https://${BASEMAP_HOST}/list`;
      const roads = host.withRelief
        ? { type: 'raster', url, tileSize: 256 }
        : { type: 'vector', url };
      return route.fulfill({
        json: {
          version: 8,
          ...(host.withSymbols && { sprite: `https://${BASEMAP_HOST}/symbols` }),
          sources: { roads },
          layers: [
            { id: 'bg', type: 'background', paint: { 'background-color': '#ff00ff' } },
            host.withRelief
              ? { id: 'roads', type: 'raster', source: 'roads' }
              : {
                  id: 'roads',
                  type: 'fill',
                  source: 'roads',
                  'source-layer': 'roads',
                  paint: { 'fill-color': '#00ff00', 'fill-antialias': false },
                },
          ],
        },
      });
    });
    return host;
  }

  test('its list of tiles is asked for once, so a failure there counts too', async ({
    page,
    context,
    traffic,
  }) => {
    await turnedOn(page, traffic);
    const host = await hostWithList(context, 'fails');
    await openApp(page);
    await expect(page.locator('.map__status')).toContainText(NOTICE);
    await expect
      .poll(async () => countColour(context, await mapOf(page).screenshot(), STAND_IN, 24))
      .toBe(0);
    expect(host.asked).toEqual({ style: 1, list: 1, tiles: 0 });
    host.list = 'comes';
    await page.locator('.map__status').getByRole('button', { name: 'Retry', exact: true }).click();
    await expect.poll(() => host.asked.tiles).toBeGreaterThan(0);
    await expect
      .poll(async () => countColour(context, await mapOf(page).screenshot(), STAND_IN, 24))
      .toBeGreaterThan(1000);
    await expect(page.locator('.map__status')).toHaveCount(0);
  });

  test('its list of tiles has ten seconds of its own', async ({ page, context, traffic }) => {
    await turnedOn(page, traffic);
    await page.clock.install();
    await pageStarts(page, 'visible');
    const host = await hostWithList(context, 'never comes');
    await openApp(page);
    const notice = page.locator('.map__status').getByText(NOTICE);
    const roads = async () => countColour(context, await mapOf(page).screenshot(), STAND_IN, 24);
    await expect.poll(roads).toBeGreaterThan(1000); // The style is here, and only the style.
    expect(host.asked).toEqual({ style: 1, list: 1, tiles: 0 });

    // The time runs only while the page is seen.
    await pageTurns(page, 'hidden');
    await page.clock.fastForward(30_000);
    await page.waitForTimeout(300);
    await expect(notice).toHaveCount(0);
    await pageTurns(page, 'visible');
    await page.clock.fastForward(5_000);
    await page.waitForTimeout(300);
    await expect(notice).toHaveCount(0);
    await page.clock.fastForward(6_000);
    await expect(notice).toBeVisible();
    await expect.poll(roads).toBe(0);

    // Once the list has come, the tiles take the time they need.
    host.list = 'comes';
    await page.locator('.map__status').getByRole('button', { name: 'Retry', exact: true }).click();
    await expect.poll(() => host.asked.tiles).toBeGreaterThan(0);
    await page.clock.fastForward(30_000);
    await page.waitForTimeout(300);
    await expect(notice).toHaveCount(0);
    await expect.poll(roads).toBeGreaterThan(1000);
  });

  test('comes although the browser took the drawing away in the meantime', async ({
    page,
    context,
    traffic,
  }) => {
    await turnedOn(page, traffic);
    const host = await hostWithList(context, 'comes');
    host.styleWaits = true;
    await openApp(page);
    await expect.poll(() => host.asked.style).toBe(1);
    const giveBack = await takeDrawing(page);
    host.styleWaits = false;
    await giveBack();
    await expect
      .poll(async () => countColour(context, await mapOf(page).screenshot(), STAND_IN, 24))
      .toBeGreaterThan(1000);
    await expect(page.locator('.map__status')).toHaveCount(0);
  });

  test('with a part that the library does not know costs only the roads', async ({
    page,
    context,
    traffic,
  }) => {
    await turnedOn(page, traffic);
    await context.route(`**://${BASEMAP_HOST}/**`, (route) => {
      const paint = { 'background-color': '#ff00ff' };
      const layers = [{ id: 'bg', type: 'background', paint }];
      return route.fulfill({ json: { version: 8, sources: { roads: { type: 'new' } }, layers } });
    });
    await openApp(page);
    // The library stops halfway and says nothing, so this comes after the ten seconds.
    const message = page.locator('.map__status');
    await expect(message).toContainText(NOTICE, { timeout: 15_000 });
    await moveTo(context, PLACES.unclear);
    await expect.poll(() => dotInTheMiddle(page, context)).toBeGreaterThan(100);
    await expect
      .poll(async () => countColour(context, await mapOf(page).screenshot(), TRACK_RGB, 24))
      .toBeGreaterThan(1000);
    await expect(message).toContainText(NOTICE); // No second error, which would cost the map.
  });

  /** Turns roads and places on or off in Layers. */
  async function turn(page: Page, to: 'on' | 'off'): Promise<void> {
    await page.locator('.layer-button').click();
    const button = { name: `Turn ${to} roads and places` };
    await page.getByRole('button', button).click();
    if (to === 'on') await page.getByRole('alertdialog').getByRole('button', button).click();
    await closeSheet(page);
  }

  test('follows a change that was made while the drawing was away', async ({
    page,
    context,
    traffic,
  }) => {
    traffic.basemapConsented = true;
    const host = await hostWithList(context, 'comes');
    host.tile = () => 'comes';
    const roads = async () => countColour(context, await mapOf(page).screenshot(), ROAD, 24);
    await openApp(page);
    await expect(page.locator('.map__status')).toHaveCount(0);

    // On and off again: nothing may be asked of the map service any more.
    let giveBack = await takeDrawing(page);
    await turn(page, 'on');
    await page.waitForTimeout(500);
    await turn(page, 'off');
    const asked = { ...host.asked };
    await giveBack();
    await expect.poll(() => dotInTheMiddle(page, context)).toBeGreaterThan(100);
    await page.waitForTimeout(1_000);
    expect(host.asked).toEqual(asked);
    expect(await roads()).toBe(0);

    await turn(page, 'on');
    await expect.poll(roads).toBeGreaterThan(1000);
    giveBack = await takeDrawing(page);
    await turn(page, 'off');
    await turn(page, 'on');
    await page.waitForTimeout(500);
    await giveBack();
    await expect.poll(roads).toBeGreaterThan(1000);
    await expect(page.locator('.map__status')).toHaveCount(0);
  });

  test('is not given up because an older request fails', async ({ page, context, traffic }) => {
    await turnedOn(page, traffic);
    const host = await hostWithList(context, 'fails');
    host.withSymbols = true;
    await openApp(page);
    const message = page.locator('.map__status');
    await expect(message).toContainText(NOTICE);
    await expect.poll(() => host.held.symbols.length).toBeGreaterThan(0);

    host.styleWaits = true;
    await message.getByRole('button', { name: 'Retry', exact: true }).click();
    await expect.poll(() => host.asked.style).toBe(2);
    await expect(message).toHaveCount(0);
    for (const route of host.held.symbols) await route.abort('failed');
    await page.waitForTimeout(500); // Time for a message that should not come.
    await expect(message).toHaveCount(0);

    // The same for a failure of the new request itself.
    for (const route of host.held.style) await route.abort('failed');
    await expect(message).toContainText(NOTICE);
  });

  test('asks again for tiles that did not come, also while the map stands still', async ({
    page,
    context,
    traffic,
  }) => {
    await turnedOn(page, traffic);
    await page.clock.install();
    const host = await hostWithList(context, 'comes');
    await openApp(page);
    await expect(page.locator('.hud-mp')).toHaveText(/11\.9\d{2}/);
    await expect.poll(() => host.asked.tiles).toBeGreaterThan(0);
    await page.waitForTimeout(1_000); // the other tiles in view
    const roads = async () => countColour(context, await mapOf(page).screenshot(), ROAD, 24);
    expect(await roads()).toBe(0);
    for (const wait of [5_000, 10_000, 20_000]) {
      const asked = host.asked.tiles;
      await page.clock.fastForward(wait);
      await expect.poll(() => host.asked.tiles).toBeGreaterThan(asked);
      await page.waitForTimeout(1_000); // for the answers
    }

    // The next look would be 40 s later, but the user returns to the page, and then the connection.
    const before = host.asked.tiles;
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await expect.poll(() => host.asked.tiles).toBeGreaterThan(before);
    await page.waitForTimeout(1_000); // for the answers
    host.tile = () => 'comes';
    await connectionReturns(page);
    await expect.poll(roads).toBeGreaterThan(1000);

    // What has come is not asked for again.
    await page.waitForTimeout(1_000); // the other tiles in view
    const asked = host.asked.tiles;
    await connectionReturns(page);
    await page.clock.fastForward(600_000);
    await page.waitForTimeout(300);
    expect(host.asked.tiles).toBe(asked);
    await expect(page.locator('.map__status')).toHaveCount(0);
  });

  test('asks once for each lost tile after the browser took the drawing away', async ({
    page,
    context,
    traffic,
  }) => {
    await turnedOn(page, traffic);
    const host = await hostWithList(context, 'comes');
    await openApp(page);
    await expect.poll(() => host.asked.tiles).toBeGreaterThan(0);
    await page.waitForTimeout(1_000); // the other tiles in view

    // The map is built again and asks for its tiles. Nobody waits for the first requests any more.
    const first = host.asked.tiles;
    const giveBack = await takeDrawing(page);
    await giveBack();
    await expect.poll(() => host.asked.tiles).toBeGreaterThan(first);
    await page.waitForTimeout(1_000);

    host.lostAfter = 10_000; // Longer than the test counts, so that nothing is asked for again.
    host.wanted.length = 0;
    await connectionReturns(page);
    await expect.poll(() => host.wanted.length).toBeGreaterThan(0);
    await page.waitForTimeout(500);
    expect(host.wanted).toEqual([...new Set(host.wanted)]);
  });

  test('draws its relief when the pictures come after all', async ({ page, context, traffic }) => {
    await turnedOn(page, traffic);
    const host = await hostWithList(context, 'comes');
    host.withRelief = true;
    await openApp(page);
    await expect.poll(() => host.asked.tiles).toBeGreaterThan(0);
    await page.waitForTimeout(1_000); // the other tiles in view
    host.tile = () => 'comes';
    await connectionReturns(page);
    await expect
      .poll(async () => countColour(context, await mapOf(page).screenshot(), RELIEF, 24))
      .toBeGreaterThan(1000);
    await expect(page.locator('.hud-mp')).toHaveText(/^\d/);
  });

  test('keeps its coarser roads while finer ones do not come', async ({
    page,
    context,
    traffic,
  }) => {
    await turnedOn(page, traffic);
    const host = await hostWithList(context, 'comes');
    host.tile = (z) => (z <= 12 ? 'comes' : 'is lost');
    await openApp(page);
    await expect(page.locator('.hud-mp')).toHaveText(/11\.9\d{2}/);
    const roads = async () => countColour(context, await mapOf(page).screenshot(), ROAD, 24);
    await expect.poll(roads).toBeGreaterThan(1000);
    await page.waitForTimeout(1_000); // the other tiles in view
    const all = await roads();
    const zoomIn = page.getByRole('button', { name: 'Zoom in', exact: true });
    for (let zoom = 13; zoom <= 14; zoom += 1) {
      const asked = host.asked.tiles;
      await zoomIn.click();
      await expect.poll(() => host.asked.tiles).toBeGreaterThan(asked);
    }
    await page.waitForTimeout(1_000);
    expect(await roads()).toBeGreaterThan(0.9 * all);

    // The connection returns for one tile, and the others fail again, which takes longer.
    host.lostAfter = 1_500;
    const asked = host.asked.tiles;
    let one = true;
    host.tile = (z) => {
      if (z > 12 && !one) return 'is lost';
      if (z > 12) one = false;
      return 'comes';
    };
    await connectionReturns(page);
    for (let look = 0; look < 6; look += 1) {
      await page.waitForTimeout(300);
      expect(await roads()).toBeGreaterThan(0.9 * all);
    }
    expect(host.asked.tiles).toBeGreaterThan(asked + 1);
  });

  test('shows a coarser picture where the host has no finer one', async ({
    page,
    context,
    traffic,
  }) => {
    await turnedOn(page, traffic);
    const host = await hostWithList(context, 'comes');
    host.withRelief = true;
    host.tile = (z) => (z <= 11 ? 'comes' : 'is not there');
    await openApp(page);
    await expect
      .poll(async () => countColour(context, await mapOf(page).screenshot(), RELIEF, 24))
      .toBeGreaterThan(1000);
    await expect(page.locator('.map__status')).toHaveCount(0);
  });

  test('is not given up because of tiles that cannot be read', async ({
    page,
    context,
    traffic,
  }) => {
    await turnedOn(page, traffic);
    const host = await hostWithList(context, 'comes');
    host.tile = () => 'is broken';
    await openApp(page);
    await expect.poll(() => host.asked.tiles).toBeGreaterThan(0);
    await page.waitForTimeout(1_000); // Time for a message that should not come.
    await expect(page.locator('.map__status')).toHaveCount(0);
    expect(
      await countColour(context, await mapOf(page).screenshot(), STAND_IN, 24),
    ).toBeGreaterThan(1000);
  });

  test('is asked for no lost tile once the user has turned roads and places off', async ({
    page,
    context,
    traffic,
  }) => {
    await turnedOn(page, traffic);
    await page.clock.install();
    await page.addInitScript(() => {
      const workers: Worker[] = [];
      Object.assign(globalThis, { workers });
      globalThis.Worker = class extends Worker {
        constructor(...args: ConstructorParameters<typeof Worker>) {
          super(...args);
          workers.push(this);
        }
      };
    });
    const host = await hostWithList(context, 'comes');
    await openApp(page);
    await expect.poll(() => host.asked.tiles).toBeGreaterThan(0);
    await page.waitForTimeout(1_000); // the other tiles in view

    // iOS ends the workers of a page in the background. The library starts new ones, which ask for
    // the tiles again, and nobody waits for the first requests any more.
    const first = host.asked.tiles;
    await page.evaluate(() => {
      for (const worker of (globalThis as unknown as { workers: Worker[] }).workers.splice(0))
        worker.terminate();
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await expect
      .poll(async () => {
        await page.clock.fastForward(1_000);
        return page.evaluate(() => (globalThis as unknown as { workers: Worker[] }).workers.length);
      })
      .toBeGreaterThan(0);
    await expect.poll(() => host.asked.tiles).toBeGreaterThan(first);
    await page.waitForTimeout(1_000);

    await turnOff(page);
    const asked = host.asked.tiles;
    await connectionReturns(page);
    await page.clock.fastForward(600_000);
    await page.waitForTimeout(1_000);
    expect(host.asked.tiles).toBe(asked);
  });

  test('stays away once the user has turned roads and places off', async ({
    page,
    context,
    traffic,
  }) => {
    await turnedOn(page, traffic);
    const host = await basemapHost(context);
    await openApp(page);
    await expect(page.locator('.map__status')).toContainText(NOTICE);
    await turnOff(page);
    await expect(page.locator('.map__status')).toHaveCount(0);
    const asked = host.asked;
    host.up = true;
    await connectionReturns(page);
    await page.waitForTimeout(500);
    expect(host.asked).toBe(asked);
    await expect(page.locator('.map__status')).toHaveCount(0);
  });

  for (const [name, again] of [
    ['when the connection returns', connectionReturns],
    [
      'with Retry',
      (page: Page) =>
        page.locator('.map__status').getByRole('button', { name: 'Retry', exact: true }).click(),
    ],
  ] as const) {
    test(`comes back ${name}`, async ({ page, context, traffic }) => {
      await turnedOn(page, traffic);
      const host = await basemapHost(context);
      await openApp(page);
      await expect(page.locator('.map__status')).toContainText(NOTICE);
      const asked = host.asked;
      host.up = true;
      await again(page);
      await expect.poll(() => host.asked).toBeGreaterThan(asked);
      await expect(page.locator('.map__status')).toHaveCount(0);
      await expect
        .poll(async () => {
          const shot = await mapOf(page).screenshot();
          return (
            (await countColour(context, shot, STAND_IN, 24)) > 1000 &&
            (await countColour(context, shot, TRACK_RGB, 24)) > 100
          );
        })
        .toBe(true);
    });
  }
});

test('a page opened in the background gives the basemap its time once it is seen', async ({
  page,
  context,
  traffic,
}) => {
  traffic.basemapConsented = true;
  await page.clock.install();
  await page.addInitScript(() => {
    localStorage.setItem('cantre.settings.v1', JSON.stringify({ basemap: true }));
  });
  await pageStarts(page, 'hidden');
  // A hidden page draws nothing, so the map library cannot finish a style. Here it never comes.
  let asked = 0;
  await context.route(`**://${BASEMAP_HOST}/**`, () => {
    asked += 1;
  });
  await openApp(page);
  await expect.poll(() => asked).toBe(1);
  const notice = page.locator('.map__status').getByText('the plain background is shown');
  await page.clock.fastForward(30_000);
  await page.waitForTimeout(300);
  await expect(notice).toHaveCount(0);

  await pageTurns(page, 'visible');
  await page.clock.fastForward(5_000);
  await page.waitForTimeout(300);
  await expect(notice).toHaveCount(0);
  await page.clock.fastForward(6_000);
  await expect(notice).toBeVisible();
});

test('the main lines are drawn, not only what lies on or beside them', async ({
  page,
  context,
}) => {
  // Crossings and sidings have the colour of their company too. So no crossings are shown, and the
  // place has no siding.
  await context.addInitScript(() => {
    localStorage.setItem('cantre.settings.v1', JSON.stringify({ basemap: false, assetKinds: [] }));
  });
  await context.setGeolocation(PLACES.unclear);
  await openApp(page);
  await expect(page.locator('.hud-mp')).toHaveText(/71\.45\d/);
  await expect
    .poll(async () => countColour(context, await mapOf(page).screenshot(), TRACK_RGB, 24))
    .toBeGreaterThan(1000);
});

test('the map follows the light and dark theme while it is open', async ({
  page,
  context,
  stay,
}) => {
  await openOnWideFix(page, context, stay);
  // The corner under the search bar: background only.
  const corner = { x: 0.05, y: 0.25, w: 0.1, h: 0.05 };
  const pixels = async (rgb: readonly [number, number, number], box = corner) =>
    countColour(context, await mapOf(page).screenshot(), rgb, 2, box);
  await expect.poll(() => pixels([0xf2, 0xf1, 0xec])).toBeGreaterThan(100);
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect.poll(() => pixels([0x1a, 0x1a, 0x1a])).toBeGreaterThan(100);
  // CN's colour changes with the theme, on the line as in the legend.
  const middle = { x: 0, y: 0.45, w: 0.8, h: 0.1 };
  await expect.poll(() => pixels([0xff, 0x8f, 0x89], middle)).toBeGreaterThan(100);
  // The pale dots of the dark theme need a dark ring to show on the light basemap.
  expect(await pixels([0xff, 0xff, 0xff], middle)).toBe(0);
  await page.emulateMedia({ colorScheme: 'light' });
  await expect.poll(() => pixels([0xf2, 0xf1, 0xec])).toBeGreaterThan(100);
});

test('the map draws again after the phone ended its background workers', async ({
  page,
  context,
  stay,
}) => {
  // iOS ends the workers of a page that stays in the background, and tells the page nothing.
  await page.addInitScript(() => {
    const workers: Worker[] = [];
    Object.assign(globalThis, { workers });
    globalThis.Worker = new Proxy(globalThis.Worker, {
      construct(target, args: ConstructorParameters<typeof Worker>) {
        const worker = new target(...args);
        workers.push(worker);
        return worker;
      },
    });
  });
  await openOnWideFix(page, context, stay);
  const ended = await page.evaluate(() => {
    const { workers } = globalThis as unknown as { workers: Worker[] };
    for (const worker of workers) worker.terminate();
    document.dispatchEvent(new Event('visibilitychange'));
    return workers.length;
  });
  expect(ended).toBeGreaterThan(0);

  // The train went on: about 3 km further along the track.
  await stay({ ...WIDE, longitude: WIDE.longitude + 0.04 });
  await expect(page.locator('.hud-mp')).toHaveText(/13\.\d{3}/);
  await expect.poll(() => dotInTheMiddle(page, context)).toBeGreaterThan(160);
  // The track goes on past the middle of the map, on both sides.
  const track = async (x: number) =>
    countColour(context, await mapOf(page).screenshot(), TRACK_RGB, 24, {
      x,
      y: 0.45,
      w: 0.2,
      h: 0.1,
    });
  await expect.poll(() => track(0)).toBeGreaterThan(40);
  await expect.poll(() => track(0.6)).toBeGreaterThan(40);
});

test('the map comes back as it should be now after its drawing was taken away', async ({
  page,
  context,
  stay,
}) => {
  await openOnWideFix(page, context, stay);
  const giveBack = await takeDrawing(page);
  await page.emulateMedia({ colorScheme: 'dark' });
  await stay({ ...WIDE, longitude: WIDE.longitude + 0.04 });
  await expect(page.locator('.hud-mp')).toHaveText(/13\.\d{3}/);
  await giveBack();
  // The position dot of the dark theme, and around it the dark background.
  const pixels = (rgb: readonly [number, number, number], tolerance: number) =>
    inTheMiddle(page, context, rgb, tolerance, 60);
  await expect.poll(() => pixels([0x8a, 0xb8, 0xf5], 24)).toBeGreaterThan(160);
  await expect.poll(() => pixels([0x1a, 0x1a, 0x1a], 2)).toBeGreaterThan(1000);
});

test('a tap on the map does not close a sheet that is opened right after it', async ({ page }) => {
  await page.clock.install();
  await openApp(page);
  await expect(page.locator('.hud-mp')).toHaveText(/11\.9\d{2}/);
  await expect(page.locator('.map__status')).toHaveCount(0);
  const tap = page.locator('.map__tap');
  const sheet = page.getByRole('dialog');
  // The clock stands still, so the answer to the tap waits as long as the test needs. Again when
  // that second was over before the request reached a busy page.
  await expect(async () => {
    await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 1000);
  }).toPass();
  await mapOf(page).click();
  await page.clock.runFor(1000);
  await expect(tap).toBeVisible(); // Nothing came after this tap.
  await tap.getByRole('button').click();
  await expect(tap).toHaveCount(0);
  for (const press of ['Enter', null]) {
    await mapOf(page).click();
    const menu = page.getByRole('button', { name: 'Menu', exact: true });
    if (press === null) await menu.click();
    else await menu.press(press);
    await expect(sheet).toBeVisible();
    await page.clock.runFor(1000);
    await expect(sheet).toBeVisible();
    await expect(tap).toHaveCount(0);
    await closeSheet(page);
  }
});

test('a tapped milepost from unverified reference points says so', async ({ page, context }) => {
  await context.setGeolocation(PLACES.secondProvince);
  await openApp(page);
  await expect(page.locator('.hud-mp')).toHaveText(/201\.0\d{2}/);
  await expect(page.locator('.map__status')).toHaveCount(0);
  const tap = page.locator('.map__tap');
  await expect(async () => {
    await mapOf(page).click();
    await expect(tap).toContainText(/MP 201\.0\d/, { timeout: 1000 });
  }).toPass();
  await expect(tap.locator('.badge--unverified')).toBeVisible();
  await expect(tap).toContainText('Unverified reference points');
});

test('a tapped reading follows the language and goes away with the data', async ({ page }) => {
  await openAndInstall(page);
  await closeSheet(page);
  await expect(page.locator('.map__status')).toHaveCount(0);
  const tap = page.locator('.map__tap');
  await expect(async () => {
    await mapOf(page).click();
    await expect(tap).toContainText(/MP 11\.9\d/, { timeout: 1000 });
  }).toPass();
  await openScreen(page, 'Settings');
  await page.getByRole('radio', { name: 'Français' }).check();
  await closeSheet(page);
  await expect(tap.getByRole('heading')).toHaveText(
    'À partir de la position sur la carte, sans GPS',
  );
  await expect(tap).toContainText(/PM 11,9\d/);
  await expect(tap).not.toContainText('MP 11');

  await page.getByRole('button', { name: 'Menu', exact: true }).click();
  await page.getByRole('button', { name: 'Données et sources', exact: true }).click();
  await page.getByRole('button', { name: 'Supprimer les données', exact: true }).click();
  await page
    .getByRole('alertdialog')
    .getByRole('button', { name: 'Supprimer les données', exact: true })
    .click();
  await expect(page.locator('dialog')).toHaveCount(0);
  await expect(tap).toHaveCount(0);
});
