import type { BrowserContext, Page } from '@playwright/test';
import {
  PLACES,
  TRACK_RGB,
  appStored,
  countColour,
  expect,
  openApp,
  startAgain,
  test,
  works,
} from './helpers';

/**
 * The finished site, opened once before it is published. The other files test the app with a small
 * invented railway. The deployment runs this one on the folder that it is about to upload, which
 * nobody has opened in a browser before (`CANTRE_SITE_ROOT` in server.mjs and deploy.yml). In CI it
 * runs with the invented railway, so that a fault in the test itself shows before a release.
 *
 * It needs no place on a track: far from any line, the counter shows the milepost of the nearest
 * one that has mileage.
 */

/** The national data are 14 MB packed. A release must not stop because a computer is slow. */
const SLOW = { timeout: 60_000 };

/** The map also draws the main lines of these data. The place lies beside them, so the test zooms
 * out first. That picture has 8,908 pixels in their colour with the national data and 3,893 with
 * the invented railway, but at most 1,296 when only the other tracks are drawn. */
async function showsLines(page: Page, context: BrowserContext): Promise<void> {
  for (let i = 0; i < 3; i += 1) {
    await page.locator('.maplibregl-ctrl-zoom-out').click();
    await page.waitForTimeout(500); // A step takes 300 ms, and the next one starts from there.
  }
  const look = async (): Promise<number> =>
    countColour(context, await page.locator('.map__canvas').screenshot(), TRACK_RGB, 24);
  await expect.poll(look, SLOW).toBeGreaterThan(2_500);
}

test('the site opens with its data, and again without a connection', async ({
  page,
  context,
  stay,
}) => {
  test.setTimeout(240_000);
  // No request to the map service, and no dots, which have the colours of the tracks.
  await context.addInitScript(() => {
    localStorage.setItem('cantre.settings.v1', JSON.stringify({ basemap: false, assetKinds: [] }));
  });
  await stay(PLACES.chain);
  await openApp(page);
  await works(page, context, SLOW);
  await showsLines(page, context);
  await appStored(page);
  await context.setOffline(true);
  const offline = await startAgain(page, context);
  await works(offline, context, SLOW);
  await showsLines(offline, context);
});
