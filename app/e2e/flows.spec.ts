import { readFileSync } from 'node:fs';
import {
  BASEMAP_HOST,
  PLACES,
  closeSheet,
  details,
  TRACK_RGB,
  GPS_RGB,
  backToPosition,
  card,
  countColour,
  expect,
  headline,
  installData,
  moveTo,
  openAndInstall,
  openApp,
  openScreen,
  test,
} from './helpers';

/**
 * User flows against the built app, on the synthetic two-province network (invented data; see
 * pipeline/tests/fixtures/synthetic.py). Every test also passes the request rules in helpers.ts
 * (allowed files only, no coordinates), because they all use that `test`.
 *
 * What the status card says is what the matcher's `Result` says: these tests check the words the
 * app shows for a status, never a computed value of their own. The mileposts below are the
 * decoded fixture's (Alpha main line, interpolated between its crossings).
 */

const choose = (page: import('@playwright/test').Page, subdivision: string) =>
  page.getByRole('button', { name: new RegExp(`^Choose this route: ${subdivision},`) });

test.describe('first run and a fix on a chain', () => {
  test('loads automatically on first visit, then shows MATCHED with a milepost', async ({
    page,
    traffic,
  }) => {
    await openApp(page);
    await installData(page);
    expect(traffic.urls().filter((u) => u.includes('snapshot.bin.gz'))).toHaveLength(1);
    expect(traffic.urls().filter((u) => u.includes('asset-details.json.gz'))).toHaveLength(1);

    await moveTo(page.context(), PLACES.chain);
    await expect(headline(page)).toHaveText('Matched to a track');
    await expect(card(page)).toContainText('Alpha');
    await expect(card(page)).toContainText('Route: auto');
    await expect(card(page).locator('.card__mp')).toHaveText('MP 11.91');
    // The honest labels: the band is GPS-only, the vintage is shown, nothing is a probability.
    await expect(card(page)).toContainText('from GPS accuracy only');
    await expect(card(page)).toContainText('Data: 2026-01-02');
    await expect(card(page)).not.toContainText(/confidence|probab|%/i);
  });

  test('a milepost from unverified reference points is labelled as such', async ({
    page,
    context,
  }) => {
    await openAndInstall(page);
    await moveTo(context, PLACES.secondProvince);
    await expect(headline(page)).toHaveText('Matched to a track');
    await expect(card(page).locator('.card__mp')).toHaveText('MP 201.06');
    await expect(card(page).locator('.badge--unverified')).toContainText(
      'Unverified reference points',
    );
  });

  test('off every track gives OFF_NETWORK and no milepost', async ({ page, context }) => {
    await openAndInstall(page);
    await moveTo(context, PLACES.offNetwork);
    await expect(headline(page)).toHaveText('Not on a mapped track');
    await expect(card(page).locator('.card__mp')).toHaveCount(0);
  });
});

test.describe('ambiguity, the chooser and the lock', () => {
  test('a fix at the diamond is AMBIGUOUS_ROUTE with no milepost; choose locks, unlock returns', async ({
    page,
    context,
  }) => {
    await openAndInstall(page);
    await moveTo(context, PLACES.diamond);
    await expect(headline(page)).toHaveText('Route not certain: a crossing (diamond) is nearby');
    await expect(card(page)).toContainText('A crossing of two tracks is nearby');
    await expect(card(page).locator('.card__mp')).toHaveCount(0);
    // The synthetic diamond is registered on one chain, so the chooser lists the one route the
    // data holds there (the two-route chooser is the border test below).
    const chooser = page.locator('section.chooser');
    await expect(chooser.locator('li')).toHaveCount(1);
    // One route and a crossing nearby: the card must not claim that more than one route fits.
    await expect(card(page)).not.toContainText('More than one route');
    await expect(chooser).not.toContainText('More than one route');
    await expect(chooser).toContainText(
      'Another line crosses here. Pick this route if you are sure',
    );
    await expect(chooser).toContainText('Your choice does not make the GPS more precise.');

    await choose(page, 'Alpha').click();
    await expect(card(page).locator('.chip--locked')).toContainText('Locked: Alpha');
    await expect(headline(page)).toHaveText('Matched to a track');
    await expect(card(page)).toContainText('The route is the one you chose.');
    // The choice does not change the GPS accuracy shown.
    await expect(card(page)).toContainText('GPS accuracy ± 5 m');

    await page.getByRole('button', { name: 'Unlock' }).click();
    await expect(headline(page)).toHaveText('Route not certain: a crossing (diamond) is nearby');
    await expect(card(page).locator('.chip--auto')).toHaveText('Route: auto');
    await expect(chooser.locator('li')).toHaveCount(1);
  });

  test('a fix at the outer edge of the coverage is AMBIGUOUS_ROUTE, shown as partial coverage', async ({
    page,
    context,
  }) => {
    await openAndInstall(page);
    await moveTo(context, PLACES.coverageEdge);
    // One route, in incomplete data: the headline must not claim that more than one fits.
    await expect(headline(page)).toHaveText('Route not certain: the data is incomplete here');
    await expect(card(page)).not.toContainText('More than one route');
    const chooser = page.locator('section.chooser');
    await expect(chooser.locator('li')).toHaveCount(1);
    await expect(chooser).toContainText('Only part of this area is in the data');
    await expect(chooser).not.toContainText('More than one route');
    await expect(card(page)).toContainText(
      'Part of the search area is outside the loaded data, so a nearer track may be missing.',
    );
    await expect(card(page).locator('.card__mp')).toHaveCount(0);
    await expect(card(page)).not.toContainText(/\bMP \d/);
  });

  // A device that is first seen at the border has no earlier match to carry over, so both
  // provinces' chains are candidates. (A device that arrives from the Alpha line keeps that match
  // by continuity: the matcher's rule, not the border's.)
  test.describe('starting at the border', () => {
    test.use({ geolocation: PLACES.border });

    test('at the shared border both provinces are candidates and no milepost is bridged', async ({
      page,
    }) => {
      await openAndInstall(page);
      await expect(headline(page)).toHaveText('More than one route fits');
      await expect(card(page)).toContainText('Tracks of different routes are close together');
      await expect(card(page).locator('.card__mp')).toHaveCount(0);
      await expect(card(page)).not.toContainText(/\bMP \d/);
      await expect(page.locator('section.chooser')).toContainText(
        'More than one route fits this fix.',
      );
      const items = page.locator('section.chooser li');
      await expect(items).toHaveCount(2);
      await expect(items.nth(0)).toContainText('Border East');
      await expect(items.nth(1)).toContainText('Alpha');

      // Choosing the second province's route locks it; unlocking returns to the chooser.
      await choose(page, 'Border East').click();
      await expect(card(page).locator('.chip--locked')).toContainText('Locked: Border East');
      await expect(card(page).locator('.card__mp')).toHaveCount(0);
      await page.getByRole('button', { name: 'Unlock' }).click();
      await expect(headline(page)).toHaveText('More than one route fits');
      await expect(items).toHaveCount(2);
    });

    test('a conflicting fix keeps the visible lock, names it, and Unlock is available', async ({
      page,
      context,
    }) => {
      await openAndInstall(page);
      await choose(page, 'Alpha').click();
      await expect(card(page).locator('.chip--locked')).toContainText('Locked: Alpha');

      // The device moves onto the other province's chain: the chosen route no longer fits.
      await moveTo(context, PLACES.secondProvince);
      await expect(headline(page)).toHaveText('Your chosen route does not fit this fix');
      const chip = card(page).locator('.chip--locked');
      await expect(chip).toContainText('Locked: Alpha'); // the name, never the internal id
      await expect(chip).not.toContainText(/ch_/);
      await expect(chip.getByRole('button', { name: 'Unlock' })).toBeVisible();
      await expect(card(page).locator('.card__mp')).toHaveCount(0);
      await expect(page.locator('section.chooser')).toContainText('Pick another route, or unlock.');

      await chip.getByRole('button', { name: 'Unlock' }).click();
      await expect(headline(page)).toHaveText('Matched to a track');
      await expect(card(page).locator('.card__mp')).toHaveText('MP 201.06');
    });
  });

  test('the lock is cleared by a reload, and the app says so once', async ({ page, context }) => {
    await openAndInstall(page);
    await moveTo(context, PLACES.diamond);
    await choose(page, 'Alpha').click();
    await expect(card(page).locator('.chip--locked')).toBeVisible();

    await page.reload();
    await details(page);
    const notice = page.getByText('Lock cleared on reload. Choose the route again if you need it.');
    await expect(notice).toBeVisible();
    await expect(headline(page)).toHaveText('Route not certain: a crossing (diamond) is nearby');
    await expect(card(page).locator('.chip--auto')).toBeVisible();
    await closeSheet(page);
    await page.getByRole('button', { name: /Dismiss/ }).click();
    await details(page);
    await expect(notice).toHaveCount(0);

    // Once only: a second reload (no lock was set meanwhile) shows nothing.
    await page.reload();
    await details(page);
    await expect(headline(page)).toBeVisible();
    await expect(notice).toHaveCount(0);
  });
});

test.describe('GPS lifecycle', () => {
  test.describe('permission denied', () => {
    test.use({ permissions: [] });
    test('shows NO_PERMISSION with the reason', async ({ page }) => {
      await openAndInstall(page);
      await expect(headline(page)).toHaveText('Location permission is off');
      await expect(card(page)).toContainText('Location permission was denied.');
      await expect(card(page).locator('.card__mp')).toHaveCount(0);
    });
  });

  test('fixes that stop for 16 s become STALE, labelled historical, with no current milepost', async ({
    page,
    context,
  }) => {
    await page.clock.install(); // from the system time; the fix timestamps come from the browser
    await openAndInstall(page);
    await moveTo(context, PLACES.chain);
    await expect(headline(page)).toHaveText('Matched to a track');
    await expect(card(page).locator('.card__mp')).toHaveText('MP 11.91');

    await page.clock.fastForward(16_000);
    await expect(headline(page)).toHaveText('Historical: the last GPS fix is old');
    await expect(card(page)).toHaveClass(/card--historical/);
    await expect(card(page)).toContainText('Last known MP 11.91 (historical)');
    await expect(card(page)).toContainText('older than 15 seconds');
    await expect(card(page).locator('.card__mp')).not.toHaveText('MP 11.91');

    // A new fix makes it current again. The browser stamps fixes with the real time, so the
    // page's clock is set back to it first (the 16 s jump was only to age the old fix).
    await page.clock.setSystemTime(Date.now());
    await moveTo(context, PLACES.secondProvince);
    await expect(headline(page)).toHaveText('Matched to a track');
    await expect(card(page).locator('.card__mp')).toHaveText('MP 201.06');
  });
});

test.describe('find a location, language, units', () => {
  test('find by subdivision and milepost works without GPS and drops a pin on the map', async ({
    page,
  }) => {
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'geolocation', { value: undefined });
    });
    await openAndInstall(page);
    await openScreen(page, 'Find a location');
    const find = page.locator('section.find');
    const query = find.getByRole('searchbox', { name: 'Search subdivisions or coordinates' });
    const show = find.getByRole('button', { name: 'Show on map' });
    await query.fill('Alpha 12');
    const pin = find.locator('.find__result li');
    await expect(pin).toHaveCount(1);
    await expect(pin).toContainText(
      /Alpha \(CN\): MP 12\.00 at latitude 52\.1\d*, longitude -106\.\d+/,
    );
    await expect(find).toContainText('not surveyed, and not a GPS position');

    // Editing the query invalidates the old pin immediately, including its map action.
    await query.fill('Alpha 500');
    await expect(find.locator('.find__result')).toContainText('Positions are never guessed');
    await expect(pin).toHaveCount(0);
    await expect(show).toHaveCount(0);
    await query.fill('Delta 32');
    await expect(find.locator('.find__result')).toContainText('between MP 31.26 and MP 33.00');
    await expect(show).toHaveCount(0);
    await query.fill('Alpha MP 12');
    await show.click();
    await expect(page.locator('.hud-recenter')).toHaveAttribute('aria-pressed', 'false');
    await expect(page.locator('.map-preview')).toContainText('MP 12.00');
    await expect(page.locator('.map__canvas canvas')).toBeVisible();
    await expect(page.locator('.map__status')).toHaveCount(0);
    // The fitted point is centred in the map area left by the controls.
    // Count the orange pin, not the red track or its translucent casing.
    const map = page.locator('.map__canvas');
    const { width, height } = await map.evaluate((el) => ({
      width: el.clientWidth,
      height: el.clientHeight,
    }));
    const pinPixels = async () =>
      countColour(page.context(), await map.screenshot({ scale: 'css' }), [176, 58, 0], 8, {
        x: 0.5 - 39 / width,
        y: 0.5 - 91.5 / height,
        w: 48 / width,
        h: 48 / height,
      });
    await expect.poll(pinPixels).toBeGreaterThan(40);
    await page.locator('.clear-preview').click();
    await expect(page.locator('.map-preview')).toHaveCount(0);
    await expect.poll(pinPixels).toBe(0);
  });

  test('whole subdivision search works without mileage and accepts an optional MP on calibrated lines', async ({
    page,
  }) => {
    await openApp(page);
    const quick = page.locator('.quick-find');
    const query = page.locator('.find').getByRole('searchbox');
    const preview = page.locator('.map-preview');
    await quick.click();
    await query.fill('Eta');
    const mapOnly = page.locator('.find__options button').filter({ hasText: /^Eta/ });
    await expect(mapOnly).toContainText('Map only');
    await mapOnly.click();
    await expect(preview).toContainText('Eta (CN)');
    await expect(preview.locator('input')).toHaveCount(0);
    await expect(page.locator('.hud-lock')).toHaveCount(0);
    await page.locator('.clear-preview').click();
    await quick.click();
    await query.fill('alpha cn');
    await page.locator('.find__options button').click();
    await expect(preview).toContainText('Subdivision map');
    await expect(preview).toContainText('Alpha (CN)');
    const milepost = preview.locator('form input');
    await milepost.fill('500');
    await milepost.press('Enter');
    await expect(query).toHaveValue('Alpha 500');
    await expect(page.locator('.find__result')).toContainText('Positions are never guessed');
    await closeSheet(page);
    await milepost.fill('11.5');
    await milepost.press('Enter');
    await expect(preview).toContainText('MP 11.50');
    await expect(page.locator('.hud-lock')).toHaveCount(0);
  });

  test('a pasted point is separate from the live fix and invalid coordinates clear the map action', async ({
    page,
  }) => {
    await openApp(page);
    await expect(page.locator('.hud-mp')).toHaveText(/11\.9\d{2}/);
    await page.locator('.quick-find').click();
    const find = page.locator('.find');
    const query = find.getByRole('searchbox');
    await query.fill('52.1, -105.85');
    await expect(find.locator('.find__result')).toContainText('Border East');
    await expect(find.locator('.find__result')).toContainText('Unverified reference points');
    await query.fill('-105.85, 52.1');
    await expect(find.locator('.find__result')).toContainText('latitude first');
    await expect(find.locator('.find__go')).toHaveCount(0);
    await query.fill('52.1 -105.85');
    await find.locator('.find__go').click();
    await expect(page.locator('.map-preview')).toContainText('Map coordinates');
    await expect(page.locator('.map-preview')).toContainText('-105.85');
    await expect(page.locator('.hud-recenter')).toHaveAttribute('aria-pressed', 'false');
    await expect(page.locator('.hud-mp')).toHaveText(/11\.9\d{2}/);
    await expect(page.locator('.hud-lock')).toHaveCount(0);
  });

  test('search and resuming GPS preserve the explicit subdivision lock', async ({ page }) => {
    await openApp(page);
    await page.locator('.hud-route').click();
    await page.locator('#subdivision-query').fill('Alpha');
    await page.locator('.subdivision-results button').click();
    await expect(page.locator('.hud-lock')).toContainText('Subdivision locked');
    await page.locator('.quick-find').click();
    await page.locator('.find').getByRole('searchbox').fill('Border East 201.06');
    await expect(page.locator('.find__result')).toContainText('Unverified reference points');
    await page.locator('.find__go').click();
    await expect(page.locator('.map-preview')).toContainText('Border East');
    await expect(page.locator('.map-preview')).toContainText('Unverified reference points');
    await expect(page.locator('.hud-recenter')).toHaveAttribute('aria-pressed', 'false');
    await page.locator('.hud-recenter').click();
    await expect(page.locator('.hud-recenter')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('.map-preview')).toHaveCount(0);
    await expect(page.locator('.hud-lock')).toContainText('Subdivision locked');
    await expect(page.locator('.hud-route')).toContainText('Alpha');
  });

  test('switching to French shows the French text for the visible status', async ({
    page,
    context,
  }) => {
    await openAndInstall(page);
    await moveTo(context, PLACES.chain);
    await expect(headline(page)).toHaveText('Matched to a track');
    await openScreen(page, 'Settings');
    await page.getByRole('radio', { name: 'Français' }).check();
    await expect(page.locator('html')).toHaveAttribute('lang', 'fr');
    await expect(page.getByRole('heading', { level: 2, name: 'Paramètres' })).toBeVisible();
    await details(page);
    await expect(headline(page)).toHaveText('Associé à une voie');
    await expect(card(page).locator('.card__mp')).toHaveText('PM 11,91');
    await expect(card(page)).toContainText('selon la précision du GPS seulement');
    await moveTo(context, PLACES.diamond);
    await expect(headline(page)).toHaveText(
      'Itinéraire incertain : un croisement (diamant) est proche',
    );
    await expect(page.getByRole('heading', { name: 'Choisissez votre itinéraire' })).toBeVisible();
  });

  test('kilometres change distances only; the milepost stays in miles and says so', async ({
    page,
    context,
  }) => {
    await openAndInstall(page);
    await moveTo(context, PLACES.chain);
    await expect(card(page).locator('.card__mp')).toHaveText('MP 11.91');
    await openScreen(page, 'Settings');
    await page.getByRole('radio', { name: 'Kilometres' }).check();
    await backToPosition(page);
    await expect(card(page).locator('.card__mp')).toHaveText('MP 11.91');
    await expect(card(page)).toContainText(
      'Mileposts are numbered in miles and are not converted.',
    );
    await expect(card(page)).toContainText(/km, from GPS accuracy only/);
  });
});

test.describe('data updates', () => {
  const nextManifest = readFileSync(
    new URL('./fixtures/next-manifest.json', import.meta.url),
    'utf8',
  );
  const next = JSON.parse(nextManifest) as {
    datasetVersion: string;
    snapshot: { path: string };
  };

  test('a new dataset version clears the lock, visibly, and replaces the old data', async ({
    page,
    context,
  }) => {
    await openAndInstall(page);
    await moveTo(context, PLACES.diamond);
    await choose(page, 'Alpha').click();
    await expect(card(page).locator('.chip--locked')).toBeVisible();

    // The site now publishes a new build: the manifest names a new dataset version.
    await page.route('**/data/manifest.json', (route) =>
      route.fulfill({ contentType: 'application/json', body: nextManifest }),
    );
    await openScreen(page, 'Offline data');
    await expect(
      page.getByText('A newer data set is available: snapshot 2026-01-02.'),
    ).toBeVisible();
    await page.getByRole('button', { name: /^Update data \(/ }).click();
    await expect(page.getByText('The data is installed')).toBeAttached();
    await backToPosition(page);

    const notice = page.getByText(
      'Lock cleared because the data was updated. Choose the route again if you need it.',
    );
    await expect(notice).toBeVisible();
    await expect(card(page).locator('.chip--auto')).toBeVisible(); // no lock was migrated
    await moveTo(context, PLACES.diamond);
    await expect(headline(page)).toHaveText('Route not certain: a crossing (diamond) is nearby');
    await closeSheet(page);
    await page.getByRole('button', { name: /Dismiss/ }).click();
    await details(page);
    await expect(notice).toHaveCount(0);

    // Only the new version is stored.
    const names = await page.evaluate(() => caches.keys());
    expect(names.filter((n) => n.startsWith('cantre-data-'))).toEqual([
      `cantre-data-${next.datasetVersion}`,
    ]);
  });

  test('a download that fails its hash shows a typed error with a retry and keeps the old data', async ({
    page,
    context,
  }) => {
    await openAndInstall(page);
    await moveTo(context, PLACES.chain);
    await expect(card(page).locator('.card__mp')).toHaveText('MP 11.91');
    const before = (await page.evaluate(() => caches.keys())).filter((n) =>
      n.startsWith('cantre-data-'),
    );
    expect(before).toHaveLength(1);

    await page.route('**/data/manifest.json', (route) =>
      route.fulfill({ contentType: 'application/json', body: nextManifest }),
    );
    // The new snapshot arrives with one byte changed: same length, wrong hash.
    await page.route(`**/data/${next.snapshot.path}`, async (route) => {
      const response = await route.fetch();
      const body = await response.body();
      body[body.length - 1] = (body[body.length - 1] ?? 0) ^ 0xff;
      await route.fulfill({ response, body });
    });
    await openScreen(page, 'Offline data');
    await page.getByRole('button', { name: /^Update data \(/ }).click();
    const alert = page.getByRole('alert').filter({ hasText: 'integrity check' });
    await expect(alert).toContainText(
      'The data did not pass its integrity check and was not used.',
    );
    await expect(alert.getByRole('button', { name: 'Try again' })).toBeVisible();

    // The old version is still installed and still in use.
    expect(
      (await page.evaluate(() => caches.keys())).filter((n) => n.startsWith('cantre-data-')),
    ).toEqual(before);
    await expect(page.locator('.facts .mono')).toHaveText(
      before[0]?.replace('cantre-data-', '') ?? '',
    );
    await backToPosition(page);
    await expect(card(page).locator('.card__mp')).toHaveText('MP 11.91');

    // Retry once the file is right: it installs.
    await page.unroute(`**/data/${next.snapshot.path}`);
    await openScreen(page, 'Offline data');
    await page.getByRole('button', { name: /^Update data \(/ }).click();
    await expect(page.getByText('The data is installed')).toBeAttached();
    expect(
      (await page.evaluate(() => caches.keys())).filter((n) => n.startsWith('cantre-data-')),
    ).toEqual([`cantre-data-${next.datasetVersion}`]);
  });

  test('a download that passes its hash but cannot be read keeps the old data', async ({
    page,
    context,
  }) => {
    const current = JSON.parse(
      readFileSync(new URL('./fixtures/data/manifest.json', import.meta.url), 'utf8'),
    ) as { snapshot: { path: string; sha256: string; bytes: number; gzipBytes: number } };
    await openAndInstall(page);
    await moveTo(context, PLACES.chain);
    await expect(card(page).locator('.card__mp')).toHaveText('MP 11.91');
    const before = (await page.evaluate(() => caches.keys())).filter((n) =>
      n.startsWith('cantre-data-'),
    );

    // The new manifest names the old build's snapshot bytes, so the file passes its hash, but
    // it holds another build's dataset version and cannot be this one: it must not be installed.
    const odd = JSON.parse(nextManifest) as Record<string, unknown> & {
      snapshot: Record<string, unknown>;
    };
    odd.snapshot = { ...current.snapshot, path: next.snapshot.path };
    await page.route('**/data/manifest.json', (route) =>
      route.fulfill({ contentType: 'application/json', body: JSON.stringify(odd) }),
    );
    await page.route(`**/data/${next.snapshot.path}`, async (route) => {
      const response = await route.fetch({
        url: route.request().url().replace(next.snapshot.path, current.snapshot.path),
      });
      await route.fulfill({ response });
    });
    await openScreen(page, 'Offline data');
    await page.getByRole('button', { name: /^Update data \(/ }).click();
    await expect(page.getByRole('alert').filter({ hasText: 'could not be read' })).toContainText(
      'The data was downloaded but could not be read. It was not used.',
    );
    expect(
      (await page.evaluate(() => caches.keys())).filter((n) => n.startsWith('cantre-data-')),
    ).toEqual(before);
    await backToPosition(page);
    await expect(card(page).locator('.card__mp')).toHaveText('MP 11.91');
  });

  test('a build in a snapshot format this app cannot read is refused before downloading', async ({
    page,
    context,
    traffic,
  }) => {
    await openAndInstall(page);
    await moveTo(context, PLACES.chain);
    await expect(card(page).locator('.card__mp')).toHaveText('MP 11.91');
    const before = (await page.evaluate(() => caches.keys())).filter((n) =>
      n.startsWith('cantre-data-'),
    );
    const future = { ...(JSON.parse(nextManifest) as Record<string, unknown>), snapshotFormat: 2 };
    await page.route('**/data/manifest.json', (route) =>
      route.fulfill({ contentType: 'application/json', body: JSON.stringify(future) }),
    );
    await openScreen(page, 'Offline data');
    await page.getByRole('button', { name: /^Update data \(/ }).click();
    await expect(page.getByRole('alert').filter({ hasText: 'newer version' })).toContainText(
      'This data needs a newer version of the app.',
    );
    expect(traffic.urls().filter((u) => u.includes(next.snapshot.path))).toEqual([]);
    expect(
      (await page.evaluate(() => caches.keys())).filter((n) => n.startsWith('cantre-data-')),
    ).toEqual(before);
    await backToPosition(page);
    await expect(card(page).locator('.card__mp')).toHaveText('MP 11.91');
  });

  test('a download that is cut short is rejected and the first run can retry', async ({ page }) => {
    let calls = 0;
    await page.route('**/snapshot.bin.gz', async (route) => {
      calls += 1;
      if (calls === 1) {
        const response = await route.fetch();
        await route.fulfill({ response, body: (await response.body()).subarray(0, 100) });
      } else {
        await route.continue();
      }
    });
    await openApp(page);
    const alert = page.getByRole('alert');
    await expect(alert).toContainText('The data could not be downloaded.');
    // First run: nothing was installed before, so nothing may be installed now.
    const names = await page.evaluate(() => caches.keys());
    expect(names.filter((n) => n.startsWith('cantre-data-'))).toEqual([]);
    await alert.getByRole('button', { name: 'Retry' }).click();
    await installData(page);
  });
});

test.describe('the map and the basemap consent', () => {
  test('with the basemap off the map draws the tracks and asks nothing of the basemap host; a tap says it is not GPS', async ({
    page,
    context,
    traffic,
  }) => {
    await openAndInstall(page);
    await moveTo(context, PLACES.chain);
    await expect(headline(page)).toHaveText('Matched to a track');
    await closeSheet(page);
    await expect(page.getByRole('button', { name: 'Show roads and places' })).toBeVisible();
    await expect(page.locator('.map__canvas canvas')).toBeVisible();
    await expect(page.locator('.map__status')).toHaveCount(0);
    await expect(page.locator('.map__attribution')).toContainText(
      'Contains information licensed under the Open Government Licence – Canada',
    );
    await expect(page.locator('.map__attribution')).not.toContainText('OpenStreetMap');

    // The map is centred on the fix: the track runs through the middle of the view.
    await expect
      .poll(async () => {
        const shot = await page.locator('.map__canvas').screenshot();
        return countColour(context, shot, TRACK_RGB, 24);
      })
      .toBeGreaterThan(100);

    // Tap the map at the fix: the milepost at that spot, labelled as not from GPS.
    await page.locator('.map__canvas').click();
    const tap = page.locator('.map__tap');
    await expect(tap.getByRole('heading')).toHaveText('From map position, no GPS');
    await expect(tap).toContainText('Alpha, Main');
    await expect(tap).toContainText(/MP 11\.9\d/);
    await details(page);
    // The tap never became a fix: the card still shows the GPS fix's own milepost.
    await expect(card(page).locator('.card__mp')).toHaveText('MP 11.91');

    expect(traffic.urls().filter((u) => new URL(u).host === BASEMAP_HOST)).toEqual([]);
  });

  test('after consent a blocked basemap host falls back with a message and the tracks still draw', async ({
    page,
    context,
    traffic,
  }) => {
    traffic.basemapConsented = true; // this test has the user's consent; the host is blocked below
    await context.route(`**://${BASEMAP_HOST}/**`, (route) => route.abort('failed'));
    await openAndInstall(page);
    await moveTo(context, PLACES.chain);
    await expect(headline(page)).toHaveText('Matched to a track');
    await closeSheet(page);
    expect(traffic.urls().filter((u) => new URL(u).host === BASEMAP_HOST)).toEqual([]);

    await page.getByRole('button', { name: /^Layers/ }).click();
    // Turning it on first shows the notice; nothing is requested until it is accepted.
    await page.getByRole('button', { name: 'Turn on basemap' }).click();
    const dialog = page.getByRole('alertdialog');
    await expect(dialog).toContainText(
      'OpenFreeMap sees your internet address and which area you are looking at',
    );
    await expect(dialog).toContainText(
      'When you have a GPS fix the map opens around it, so these requests show OpenFreeMap roughly where you are',
    );
    await expect(dialog).toContainText('Your exact GPS position is not sent');
    expect(traffic.urls().filter((u) => new URL(u).host === BASEMAP_HOST)).toEqual([]);
    await dialog.getByRole('button', { name: 'Turn on basemap' }).click();
    await closeSheet(page);

    await expect(
      page.getByText('The basemap could not be loaded, so the plain background is shown.'),
    ).toBeVisible();
    expect(traffic.urls().some((u) => new URL(u).host === BASEMAP_HOST)).toBe(true);
    await expect
      .poll(async () => {
        const shot = await page.locator('.map__canvas').screenshot();
        return countColour(context, shot, TRACK_RGB, 24);
      })
      .toBeGreaterThan(100);
    await expect(page.locator('.map__attribution')).not.toContainText('OpenStreetMap');
    // The consent is the one thing remembered, in settings.
    const settings = await page.evaluate(() => localStorage.getItem('cantre.settings.v1'));
    expect(JSON.parse(settings ?? '{}')).toMatchObject({ basemap: true });
  });
});

test.describe('uncaught events', () => {
  test('a promise rejected with no reason does not stop the app; a real error does', async ({
    page,
    context,
  }) => {
    await openAndInstall(page);
    await moveTo(context, PLACES.chain);
    await expect(headline(page)).toHaveText('Matched to a track');
    await page.evaluate(() => {
      void Promise.reject(); // eslint-disable-line @typescript-eslint/prefer-promise-reject-errors
    });
    await expect(headline(page)).toHaveText('Matched to a track');
    await expect(page.locator('.error-screen')).toHaveCount(0);
    await page.evaluate(() => {
      void Promise.reject(new Error('boom'));
    });
    await expect(page.locator('.error-screen')).toBeVisible();
    await expect(page.locator('.error-code')).toHaveText('UNEXPECTED');
  });
});

test.describe('the map with the basemap consent already stored', () => {
  test('a return visit opens the map on the basemap and still draws the tracks', async ({
    page,
    context,
    traffic,
  }) => {
    traffic.basemapConsented = true; // the stored setting is the user's consent
    // The basemap host is answered by a small local stand-in style (a plain background, no
    // tiles, no glyphs), so no real external request is made. Anything else on it fails.
    const stub = {
      version: 8,
      sources: {},
      // A colour the app never uses, so a screenshot shows that the stand-in style is drawn.
      layers: [{ id: 'stub-bg', type: 'background', paint: { 'background-color': '#ff00ff' } }],
    };
    const styleAsked: string[] = [];
    await context.route(`**://${BASEMAP_HOST}/**`, (route) => {
      const url = new URL(route.request().url());
      if (url.pathname === '/styles/liberty') {
        styleAsked.push(url.href);
        return route.fulfill({ contentType: 'application/json', body: JSON.stringify(stub) });
      }
      return route.abort('failed');
    });
    await openAndInstall(page);
    await moveTo(context, PLACES.chain);
    await expect(headline(page)).toHaveText('Matched to a track');

    // A later visit: the consent is already in the settings when the app starts.
    await page.evaluate(() => {
      const key = 'cantre.settings.v1';
      const stored = JSON.parse(localStorage.getItem(key) ?? '{}') as Record<string, unknown>;
      localStorage.setItem(key, JSON.stringify({ ...stored, basemap: true }));
    });
    await page.reload();
    await details(page);
    await expect(headline(page)).toHaveText('Matched to a track');
    await closeSheet(page);
    await expect(page.locator('.map__canvas canvas')).toBeVisible();
    await expect(page.locator('.map__attribution')).toContainText('OpenStreetMap');
    // The stand-in basemap and the app's tracks in the same picture: the tracks are drawn on top
    // of the basemap style, not only on the offline style the map starts with.
    await expect
      .poll(async () => {
        const shot = await page.locator('.map__canvas').screenshot();
        const basemapPx = await countColour(context, shot, [0xff, 0x00, 0xff], 24);
        const trackPx = await countColour(context, shot, TRACK_RGB, 24);
        return basemapPx > 1000 && trackPx > 100;
      })
      .toBe(true);
    expect(styleAsked.length).toBeGreaterThan(0);
    await expect(
      page.getByText('The basemap could not be loaded, so the plain background is shown.'),
    ).toHaveCount(0);
  });
});

test.describe('offline', () => {
  test('after the first load the shell and the installed data open with no network', async ({
    page,
    context,
  }) => {
    await openAndInstall(page);
    // Begin offline use after the first successful map render and shell install.
    await closeSheet(page);
    await expect(page.locator('.map__canvas canvas')).toBeVisible();
    await expect
      .poll(async () =>
        countColour(context, await page.locator('.map__canvas').screenshot(), GPS_RGB, 15),
      )
      .toBeGreaterThan(50);
    await page.evaluate(async () => {
      await navigator.serviceWorker.ready;
    });
    await expect
      .poll(() =>
        page.evaluate(async () => {
          const keys = await caches.keys();
          const precache = keys.find((k) => k.includes('precache'));
          return precache === undefined ? 0 : (await (await caches.open(precache)).keys()).length;
        }),
      )
      .toBeGreaterThan(0);

    await context.setOffline(true);
    await page.reload();
    await details(page);
    await expect(page.getByRole('heading', { level: 1, name: 'CANTRE' })).toBeVisible();
    await expect(headline(page)).toBeVisible(); // the installed data loads from this device
    await moveTo(context, PLACES.chain);
    await expect(card(page).locator('.card__mp')).toHaveText('MP 11.91');
    // A working counter does not prove the JS, CSS and worker for the map survived the
    // very first offline reload. Move to a different place and require a fresh GPS dot.
    await closeSheet(page);
    await moveTo(context, PLACES.secondProvince);
    await expect(page.locator('.map__canvas canvas')).toBeVisible();
    await expect(page.locator('.hud-mp')).toHaveText(/201\.0[56]\d/);
    await expect
      .poll(async () =>
        countColour(context, await page.locator('.map__canvas').screenshot(), GPS_RGB, 15),
      )
      .toBeGreaterThan(50);
    await context.setOffline(false);
  });

  test('removing the data returns to the first-run screen', async ({ page }) => {
    await openAndInstall(page);
    await openScreen(page, 'Offline data');
    await page.getByRole('button', { name: 'Remove data' }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Remove data' }).click();
    await expect(page.getByRole('button', { name: 'Retry' })).toBeVisible();
    expect(
      (await page.evaluate(() => caches.keys())).filter((n) => n.startsWith('cantre-data-')),
    ).toEqual([]);
    await page.getByRole('button', { name: 'Retry' }).click();
    await installData(page);
  });
});
