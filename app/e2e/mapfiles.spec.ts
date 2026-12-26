import type { BrowserContext, Page } from '@playwright/test';
import {
  BASEMAP_HOST,
  PLACES,
  TRACK_RGB,
  closeSheet,
  countColour,
  dotInTheMiddle,
  expect,
  moveTo,
  openApp,
  openScreen,
  test,
} from './helpers';

/**
 * The map's own files: the library, its worker and its style sheet. Any of them can fail to
 * arrive, and then it must be asked for again. This runs on Safari's engine too, because Safari
 * does not ask again by itself (src/ui/mapLibrary.ts).
 */

// Without the service worker every file comes over the network, as on a first visit.
test.use({ serviceWorkers: 'block' });

const LIBRARY = /\/maplibre-gl-(?!worker)[\w-]+\.m?js$/;
const WORKER = /\/maplibre-gl-worker-[\w-]+\.mjs$/;
const STYLES = /\/maplibre-gl-[\w-]+\.css$/;
const APP = /\/assets\/index-[\w-]+\.js$/;
const status = (page: Page) => page.locator('.map__status');
const map = (page: Page) => page.locator('.map__canvas');
const retry = (page: Page) =>
  status(page).getByRole('button', { name: 'Retry', exact: true }).click();

const expectTracks = (page: Page) =>
  expect
    .poll(async () => countColour(page.context(), await map(page).screenshot(), TRACK_RGB, 24))
    .toBeGreaterThan(100);

/** The map with everything it needs: the library, a worker that cut the tracks, and the styles. */
async function expectWholeMap(page: Page): Promise<void> {
  await expect(status(page)).toHaveCount(0);
  await expectTracks(page);
  // Without the library's styles the zoom buttons leave their corner, and a finger that should
  // move the map moves the page.
  await expect(page.locator('.maplibregl-ctrl-bottom-right')).toHaveCSS('position', 'absolute');
  await expect(page.locator('.maplibregl-canvas-container')).toHaveCSS('touch-action', 'none');
}

for (const [name, file] of [
  ['library', LIBRARY],
  ['worker', WORKER],
  ['style sheet', STYLES],
  ['anything', /\/maplibre-gl-[\w-]+\.(m?js|css)$/],
] as const) {
  test(`${name}: the app says so, and Retry brings the map back`, async ({ page, context }) => {
    let refused = 0;
    await context.route(file, (route) => {
      refused += 1;
      return route.abort('failed');
    });
    await openApp(page);
    await expect(page.locator('.hud-mp')).toHaveText(/11\.9\d{2}/);
    await expect(status(page)).toContainText('The map could not be loaded');

    // The list of assets on the map must not claim that there are none.
    await openScreen(page, 'Visible assets');
    await expect(page.locator('.sheet-body')).toContainText('Map unavailable');
    await expect(page.locator('.sheet-body')).not.toContainText('Nothing to list');
    await closeSheet(page);

    // Once more without success: a second failure must not be the last try either.
    const before = refused;
    await retry(page);
    await expect.poll(() => refused).toBeGreaterThan(before);
    await expect(status(page)).toContainText('The map could not be loaded');

    await context.unroute(file);
    await retry(page);
    await expectWholeMap(page);
    await expect(page.locator('.hud-recenter')).toBeEnabled();
  });
}

test('it is asked for again when the connection returns', async ({ page, context }) => {
  await context.route(LIBRARY, (route) => route.abort('failed'));
  await openApp(page);
  await expect(status(page)).toContainText('The map could not be loaded');
  await context.unroute(LIBRARY);
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await expectWholeMap(page);
});

test('a file that never answers counts as failed after 30 seconds', async ({ page, context }) => {
  await page.clock.install();
  await context.route(WORKER, () => undefined);
  await openApp(page);
  await expect(status(page)).toHaveText('Loading the map');
  await page.clock.fastForward(20_000);
  await expect(status(page)).toHaveText('Loading the map');
  // The other files can still have come after that, and each one that comes starts the time again.
  await page.clock.fastForward(30_000);
  await expect(status(page)).toContainText('The map could not be loaded');

  await context.unroute(WORKER);
  // By this clock the position is old. With a new one the map opens on the track.
  await page.clock.setSystemTime(Date.now());
  await moveTo(context, PLACES.chain);
  await expect(page.locator('.hud-mp')).toHaveText(/11\.9\d{2}/);
  await retry(page);
  await expectWholeMap(page);
});

test('Retry does not wait for a request that is still open', async ({ page, context }) => {
  // Safari leaves some requests open for more than a minute after the connection was cut. The
  // rules stay in place, because Playwright lets a held request go when its rule is removed.
  let connected = false;
  await context.route(STYLES, (route) => (connected ? route.fallback() : undefined));
  await context.route(LIBRARY, (route) => (connected ? route.fallback() : route.abort('failed')));
  await openApp(page);
  await expect(status(page)).toContainText('The map could not be loaded');
  connected = true;
  await retry(page);
  await expectWholeMap(page);
});

test('Retry works when the library arrived and could not be started', async ({ page, context }) => {
  await context.route(LIBRARY, (route) =>
    route.request().resourceType() === 'script' ? route.abort('failed') : route.fallback(),
  );
  await openApp(page);
  await expect(status(page)).toContainText('The map could not be loaded');
  await context.unroute(LIBRARY);
  await retry(page);
  await expectWholeMap(page);
});

/** Changes a file of the built app on its way to the page. */
async function change(
  context: BrowserContext,
  file: RegExp,
  edit: (code: string) => string,
): Promise<void> {
  await context.route(file, async (route) => {
    const response = await route.fetch();
    const code = await response.text();
    const body = edit(code);
    if (body === code) throw new Error('nothing was changed');
    await route.fulfill({ response, body });
  });
}
/** Put in front of a function: it throws while the test says so. */
const FAILS = `if (globalThis.failing) throw new Error('x');`;
const setFailing = (page: Page, failing: boolean) =>
  page.evaluate((now) => {
    Object.assign(globalThis, { failing: now });
  }, failing);

test('an error inside the library costs the map at most, never the counter', async ({
  page,
  context,
  traffic,
}) => {
  traffic.basemapConsented = true;
  await page.addInitScript(() => {
    localStorage.setItem('cantre.settings.v1', JSON.stringify({ basemap: true }));
  });
  await context.route(`**://${BASEMAP_HOST}/**`, (route) => {
    const paint = { 'background-color': '#ff00ff' };
    return route.fulfill({
      json: { version: 8, sources: {}, layers: [{ id: 'bg', type: 'background', paint }] },
    });
  });
  // The library's own file, with two ways to fail: while it draws, and in a promise. It builds an
  // error from its worker again as the last one.
  const ways = `
    addEventListener('test:frame', () => requestAnimationFrame(() => { throw new Error('x'); }));
    addEventListener('test:promise', () => {
      void Promise.reject(new Error('x'));
      void Promise.reject(Object.assign(Object.create(Error.prototype), { message: 'x' }));
    });`;
  await change(context, LIBRARY, (code) => code + ways);
  const fails = (how: 'frame' | 'promise') =>
    page.evaluate((type) => window.dispatchEvent(new Event(type)), `test:${how}`);
  const basemap = async () =>
    countColour(context, await map(page).screenshot(), [0xff, 0x00, 0xff], 24);

  await openApp(page);
  await expect(page.locator('.hud-mp')).toHaveText(/11\.9\d{2}/);
  await expect.poll(basemap).toBeGreaterThan(1000);

  // A failed promise leaves the map as it is.
  await fails('promise');
  await page.waitForTimeout(500); // Time for a message that should not come.
  await expect(status(page)).toHaveCount(0);
  expect(await basemap()).toBeGreaterThan(1000);

  // After a failed frame the basemap goes first, because others can change its style.
  await fails('frame');
  await expect(status(page)).toContainText('the plain background is shown');
  await expectTracks(page);
  expect(await basemap()).toBe(0);

  // Then the map goes, and the counter goes on.
  await fails('frame');
  await expect(status(page)).toContainText('The map could not be loaded');
  await expect(map(page).locator('canvas')).toHaveCount(0);
  await moveTo(context, PLACES.secondProvince);
  await expect(page.locator('.hud-mp')).toHaveText(/201\.06\d/);

  // Retry brings back all of it, at the new position.
  await retry(page);
  await expectWholeMap(page);
  await expect.poll(basemap).toBeGreaterThan(1000);
  await expect.poll(() => dotInTheMiddle(page, context)).toBeGreaterThan(100);
});

test('an error in a call of the library costs the map at most, too', async ({ page, context }) => {
  // The app calls the first function after every new position, and the second to end the map.
  await change(context, LIBRARY, (code) =>
    code
      .replaceAll(/\beaseTo\([\w$,]*\)\{/g, `$&${FAILS}`)
      .replace(/\bremove\(\)\{(?=.{0,9}this\._hash\b)/, `$&${FAILS}`),
  );
  await openApp(page);
  await expectWholeMap(page);
  await setFailing(page, true);
  await moveTo(context, PLACES.secondProvince);
  await expect(status(page)).toContainText('The map could not be loaded');
  await expect(map(page).locator('canvas')).toHaveCount(0);
  await expect(page.locator('.hud-mp')).toHaveText(/201\.06\d/);
  await setFailing(page, false);
  await retry(page);
  await expectWholeMap(page);
  await expect(map(page).locator('canvas')).toHaveCount(1);
  await expect.poll(() => dotInTheMiddle(page, context)).toBeGreaterThan(100);
});

for (const by of ['a new position', 'a zoom'] as const) {
  test(`an error of the app itself when ${by} moved the map is not taken for one of the map`, async ({
    page,
    context,
  }) => {
    await change(context, APP, (code) => code.replace(/\(.moveend.,\(\)=>\{/, `$&${FAILS}`));
    await openApp(page);
    await expectWholeMap(page);
    await setFailing(page, true);
    // The map jumps to a new position while the app waits. A zoom ends in a frame of the library,
    // which throws the error again, so that the browser names the library's file.
    if (by === 'a zoom') await page.locator('.maplibregl-ctrl-zoom-in').click();
    else await moveTo(context, PLACES.secondProvince);
    await expect(page.locator('.error-screen')).toContainText('UNEXPECTED');
  });
}

test('an error of the app itself when the map got a style is not lost', async ({
  page,
  context,
}) => {
  // The library leaves out what fails there and says nothing.
  await change(context, APP, (code) =>
    code.replace(/\(.style\.load.,\(\)=>\{(try\{)?/, `$&${FAILS}`),
  );
  await page.addInitScript(() => {
    Object.assign(globalThis, { failing: true });
  });
  await page.goto('./');
  await expect(page.locator('.error-screen')).toContainText('UNEXPECTED');
});
