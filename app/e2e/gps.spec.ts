import {
  GPS_RGB,
  PLACES,
  card,
  closeSheet,
  countColour,
  details,
  expect,
  headline,
  moveTo,
  openAndInstall,
  openApp,
  openScreen,
  test,
} from './helpers';

test('a fresh GPS dot is centred while the rail snapshot is still downloading', async ({
  page,
  context,
}) => {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route('**/snapshot.bin.gz', async (route) => {
    await gate;
    await route.continue();
  });
  try {
    await Promise.all([page.waitForRequest('**/snapshot.bin.gz'), openApp(page)]);
    const map = page.locator('.map__canvas');
    await expect(map.locator('canvas')).toBeVisible();
    await expect
      .poll(async () =>
        countColour(context, await map.screenshot(), GPS_RGB, 15, {
          x: 0.47,
          y: 0.47,
          w: 0.06,
          h: 0.06,
        }),
      )
      .toBeGreaterThan(50);
    await expect(page.locator('.hud-route')).toBeDisabled();
    await expect(page.locator('.hud-mp')).toHaveText('—');
  } finally {
    release();
  }
  await expect(page.locator('.hud-mp')).toHaveText(/11\.9\d{2}/);
});

test('a failed asset download leaves GPS and search usable and retries only details', async ({
  page,
  context,
  traffic,
}) => {
  await page.route('**/asset-details.json.gz', (route) => route.abort(), { times: 1 });
  await openApp(page);
  const retry = page.locator('.rail-hud').getByRole('button', {
    name: 'Asset details unavailable · Retry',
    exact: true,
  });
  await expect(retry).toBeVisible();
  await expect(page.locator('.hud-mp')).toHaveText(/11\.9\d{2}/);
  await expect(page.locator('.hud-route')).toBeEnabled();
  await expect(page.locator('.hud-route')).toContainText('Alpha');
  await page.locator('.quick-find').click();
  await expect(
    page.getByRole('searchbox', { name: 'Search subdivisions or coordinates' }),
  ).toBeVisible();
  await closeSheet(page);

  const cachedFiles = () =>
    page.evaluate(async () => {
      const name = (await caches.keys()).find((key) => key.startsWith('cantre-data-'));
      if (!name) return [];
      const entries = await (await caches.open(name)).keys();
      return entries.map((entry) => new URL(entry.url).pathname.split('/').at(-1)).sort();
    });
  expect(await cachedFiles()).toEqual([]);
  await retry.click();
  await expect
    .poll(cachedFiles)
    .toEqual(['asset-details.json.gz', 'manifest.json', 'snapshot.bin.gz']);
  await expect(retry).toHaveCount(0);
  expect(traffic.urls().filter((url) => url.endsWith('/snapshot.bin.gz'))).toHaveLength(1);
  expect(traffic.urls().filter((url) => url.endsWith('/asset-details.json.gz'))).toHaveLength(2);
  await expect(page.locator('.hud-route')).toContainText('Alpha');
  await expect(page.locator('.hud-mp')).toHaveText(/11\.9\d{2}/);
  await moveTo(context, PLACES.secondProvince);
  await expect(page.locator('.hud-mp')).toHaveText(/201\.0\d{2}/);
});

test('the GPS watch updates the counter even before the next timer tick', async ({
  page,
  context,
}) => {
  // Suspend the page clock after startup. Browser position callbacks still run,
  // so this check needs neither a wall-time performance target nor a sleep.
  await page.clock.install();
  await openApp(page);
  await expect(page.locator('.hud-mp')).toHaveText(/11\.9\d{2}/);
  await page.clock.pauseAt(Date.now() + 3000);
  await moveTo(context, PLACES.secondProvince);
  await expect(page.locator('.hud-mp')).toHaveText(/201\.0\d{2}/);
});

test('a blocked location API can be retried without a page reload', async ({ page }) => {
  await page.addInitScript(() => {
    // Simulate an initially blocked site API. The user changes the browser setting
    // before retrying. The new watch needs to re-grant the denied matcher session.
    const device = navigator.geolocation;
    let blocked = true;
    Object.defineProperty(navigator, 'geolocation', {
      get() {
        if (blocked) {
          blocked = false;
          throw new DOMException('blocked', 'SecurityError');
        }
        return device;
      },
    });
  });
  await openAndInstall(page);
  await expect(headline(page)).toHaveText('Location permission is off');
  await page.getByRole('dialog').getByRole('button', { name: 'Retry GPS' }).click();
  await expect(card(page).locator('.card__mp')).toHaveText('MP 11.91');
});

test('a missing GPS API still shows the device error after data loads', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'geolocation', { value: undefined });
  });
  await openAndInstall(page);
  await expect(card(page)).toContainText('The device could not provide a location.');
  await expect(page.locator('.hud-mp')).toHaveText('—');
});

test('a manual data repair reconnects the current and subsequent fixes', async ({
  page,
  context,
}) => {
  await page.route('**/snapshot.bin.gz', (route) => route.abort(), { times: 1 });
  await openApp(page);
  await expect(page.getByRole('alert')).toContainText('The data could not be downloaded.');
  await openScreen(page, 'Offline data');
  await page.getByRole('button', { name: /^Download the data again/ }).click();
  await expect(page.getByText('The data is installed')).toBeAttached();
  await details(page);
  await expect(card(page).locator('.card__mp')).toHaveText('MP 11.91');
  await moveTo(context, PLACES.secondProvince);
  await expect(card(page).locator('.card__mp')).toHaveText('MP 201.06');
});

test('closing a pending manual repair keeps the HUD from launching another download', async ({
  page,
}) => {
  await page.route('**/snapshot.bin.gz', (route) => route.abort(), { times: 1 });
  await openApp(page);
  await expect(page.getByRole('alert')).toContainText('The data could not be downloaded.');
  await openScreen(page, 'Offline data');
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route('**/snapshot.bin.gz', async (route) => {
    await gate;
    await route.continue();
  });
  try {
    await Promise.all([
      page.waitForRequest('**/snapshot.bin.gz'),
      page.getByRole('button', { name: /^Download the data again/ }).click(),
    ]);
    await closeSheet(page);
    await expect(page.getByRole('button', { name: 'Retry', exact: true })).toBeDisabled();
  } finally {
    release();
  }
  await expect(page.locator('.hud-mp')).toHaveText(/11\.9\d{2}/);
});

test('a failed data removal leaves the lock and counter in use', async ({ page }) => {
  await openApp(page);
  await expect(page.locator('.hud-mp')).toHaveText(/11\.9\d{2}/);
  await page.locator('.hud-route').click();
  await page
    .getByRole('button', { name: /^Choose this route: Alpha/ })
    .first()
    .click();
  await expect(page.locator('.hud-lock')).toBeVisible();
  await page.evaluate(() => {
    const original = caches.delete.bind(caches);
    caches.delete = (key) => {
      if (key.startsWith('cantre-data-')) return Promise.reject(new Error('blocked'));
      return original(key);
    };
  });
  await openScreen(page, 'Offline data');
  await page.getByRole('button', { name: 'Remove data' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Remove data' }).click();
  await expect(page.getByRole('alert')).toContainText('Could not remove the offline data');
  await closeSheet(page);
  await expect(page.locator('.hud-lock')).toBeVisible();
  await expect(page.locator('.hud-mp')).toHaveText(/11\.9\d{2}/);
});
