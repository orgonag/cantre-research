import type { Page } from '@playwright/test';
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

test.use({ answersRequests: true });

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
  await page.clock.install();
  let connected = false;
  await page.route('**/asset-details.json.gz', (route) =>
    connected ? route.continue() : route.abort(),
  );
  await openApp(page);
  const notice = page.locator('.rail-hud .hud-notice');
  await expect(notice).toContainText('Not saved for offline use yet');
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
  // The app also tries again by itself (data.spec.ts). The try that is due in the next 30 s fails
  // like the first, and then its clock stands still, so that only the tap can start another.
  await page.clock.pauseAt(Date.now() + 30_000);
  await expect(notice).toContainText('Not saved for offline use yet');
  connected = true;
  await notice.getByRole('button', { name: 'Retry', exact: true }).click();
  await expect
    .poll(cachedFiles)
    .toEqual(['asset-details.json.gz', 'manifest.json', 'snapshot.bin.gz']);
  await expect(notice).toHaveCount(0);
  await page.clock.setSystemTime(Date.now());
  await page.clock.resume();
  expect(traffic.urls().filter((url) => url.endsWith('/snapshot.bin.gz'))).toHaveLength(1);
  await moveTo(context, PLACES.chain);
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
  await page.clock.pauseAt(Date.now() + 10_000);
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

test('Retry GPS asks again where the page itself stays refused, and keeps the lock', async ({
  page,
  context,
}) => {
  // Safari's engine keeps a refusal for as long as this object lives, whatever the user allows
  // later. Every frame has one of its own. So does each one here, in every engine.
  await context.addInitScript(() => {
    const asked = ((window.top as unknown as { asked?: string[] }).asked ??= []);
    const who = window === window.top ? 'page' : 'frame';
    if (window.name === who) return; // WebKit runs this twice in a frame that the app adds.
    window.name = who;
    const device = navigator.geolocation;
    const watch = device.watchPosition.bind(device);
    let refusal: GeolocationPositionError | null = null;
    device.watchPosition = (success, error, options) => {
      const refuse = (e: GeolocationPositionError): void => {
        refusal = e;
        asked.push(`${who} refused`);
        error?.(e);
      };
      const known = refusal;
      if (known) {
        setTimeout(refuse, 0, known);
        return 0;
      }
      return watch(
        success,
        (e) => {
          if (e.code === e.PERMISSION_DENIED) refuse(e);
          else error?.(e);
        },
        options,
      );
    };
  });
  const asked = (): Promise<string[]> =>
    page.evaluate(() => (window as unknown as { asked: string[] }).asked);
  await context.clearPermissions();
  await openApp(page);
  await expect(counter(page)).toContainText('Location off');
  await page.locator('.hud-route').click();
  await page.locator('#subdivision-query').fill('Alpha');
  await page.locator('.subdivision-results button').first().click();
  await expect(page.locator('.hud-lock')).toBeVisible();

  const retry = counter(page).getByRole('button', { name: 'Retry GPS' });
  await retry.click();
  await expect.poll(asked).toEqual(['page refused', 'page refused', 'frame refused']);
  await expect(counter(page)).toContainText('Location off');
  await moveTo(context, PLACES.chain);
  await context.grantPermissions(['geolocation']);
  await retry.click();
  await expect(page.locator('.hud-mp')).toHaveText(/11\.9\d{2}/);
  await expect(page.locator('.hud-lock')).toBeVisible();
  expect(await asked()).toEqual(['page refused', 'page refused', 'frame refused', 'page refused']);
});

for (const [name, code] of [
  ['has no position', 2],
  ['answers too late', 3],
] as const)
  test(`once the location is allowed again, a device that ${name} is named, not the setting`, async ({
    page,
    context,
  }) => {
    // Playwright cannot take the position away in WebKit: a new watch gets the last one. So here
    // each position becomes an error until the device has one.
    await page.addInitScript((code) => {
      const device = navigator.geolocation;
      const watch = device.watchPosition.bind(device);
      device.watchPosition = (success, error, options) =>
        watch(
          (p) => {
            if ((window.top as unknown as { found?: boolean }).found) success(p);
            else error?.({ code, message: '' } as GeolocationPositionError);
          },
          error,
          options,
        );
    }, code);
    await context.clearPermissions();
    await openApp(page);
    await expect(counter(page)).toContainText('Location off');
    await context.grantPermissions(['geolocation']);
    await counter(page).getByRole('button', { name: 'Retry GPS' }).click();
    await expect(counter(page)).toContainText('Location unavailable');
    await expect(counter(page)).not.toContainText('Allow location for this site');
    await page.evaluate(() => {
      (window as unknown as { found: boolean }).found = true;
    });
    await moveTo(context, PLACES.chain);
    await expect(page.locator('.hud-mp')).toHaveText(/11\.9\d{2}/);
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
  await page.getByRole('button', { name: /^Download the data \(/ }).click();
  await expect(page.getByRole('dialog').getByRole('status')).toHaveText('The data is installed');
  await details(page);
  await expect(card(page).locator('.card__mp')).toHaveText('MP 11.91');
  await moveTo(context, PLACES.secondProvince);
  await expect(card(page).locator('.card__mp')).toHaveText('MP 201.06');
});

test('closing a pending manual repair keeps the HUD from launching another download', async ({
  page,
  traffic,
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
      page.getByRole('button', { name: /^Download the data \(/ }).click(),
    ]);
    await closeSheet(page);
    await expect(page.locator('.rail-hud .hud-notice')).toContainText('Loading railway data');
    await expect(page.getByRole('button', { name: 'Retry', exact: true })).toHaveCount(0);
  } finally {
    release();
  }
  await expect(page.locator('.hud-mp')).toHaveText(/11\.9\d{2}/);
  expect(traffic.urls().filter((url) => url.endsWith('/snapshot.bin.gz'))).toHaveLength(2);
});

test('a failed data removal leaves the lock and counter in use', async ({ page }) => {
  await openApp(page);
  await expect(page.locator('.hud-mp')).toHaveText(/11\.9\d{2}/);
  await page.locator('.hud-route').click();
  await page.getByRole('button', { name: /^Lock section Alpha,/ }).click();
  await expect(page.locator('.hud-lock')).toBeVisible();
  await page.evaluate(() => {
    // Not on `caches` itself: WebKit forgets what a script puts there.
    // eslint-disable-next-line @typescript-eslint/unbound-method -- called with its own `this`
    const { delete: original } = CacheStorage.prototype;
    CacheStorage.prototype.delete = function (this: CacheStorage, key) {
      if (key.startsWith('cantre-data-')) return Promise.reject(new Error('blocked'));
      return original.call(this, key);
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

/** The counter on the main screen. */
const counter = (page: Page) => page.locator('.gps-panel');

test('a blocked location is named with what to do, also while the data is on its way', async ({
  page,
  context,
}) => {
  await context.clearPermissions();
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
    await expect(counter(page)).toContainText('Location off');
    await expect(counter(page)).toContainText('Allow location for this site');
    await expect(counter(page).getByRole('button', { name: 'Retry GPS' })).toBeVisible();
  } finally {
    release();
  }
  await expect(page.locator('.hud-route')).toBeEnabled();
  await expect(counter(page)).toContainText('Allow location for this site');
});

for (const [name, offset, refused] of [
  ['slow', -5_000, false],
  ['slow, after a refusal,', -5_000, true],
  ['fast', 20_000, false],
] as const) {
  test(`a device clock that is ${name} is named as the reason for no milepost`, async ({
    page,
    context,
  }) => {
    if (refused) await context.clearPermissions();
    await page.clock.install({ time: Date.now() + offset });
    await openApp(page);
    if (refused) {
      await expect(counter(page)).toContainText('Location off');
      await context.grantPermissions(['geolocation']);
      await counter(page).getByRole('button', { name: 'Retry GPS' }).click();
    }
    const clockLabel = 'Device clock looks wrong';
    // A phone sends a position about once a second.
    await expect(async () => {
      await moveTo(context, PLACES.secondProvince);
      await moveTo(context, PLACES.chain);
      await expect(counter(page)).toContainText(clockLabel, { timeout: 500 });
    }).toPass();
    await expect(counter(page)).toContainText('Set the date and time to automatic.');
    await expect(page.locator('.hud-mp')).toHaveText('—');

    await page.clock.setSystemTime(Date.now());
    await moveTo(context, PLACES.secondProvince);
    await expect(page.locator('.hud-mp')).toHaveText(/201\.0\d{2}/);
    await expect(counter(page)).not.toContainText(clockLabel);
  });
}

test('a position outside Canada is named instead of an endless wait', async ({ page, context }) => {
  await context.setGeolocation(PLACES.abroad);
  await openApp(page);
  await expect(counter(page)).toContainText('Outside Canada');
  await expect(counter(page)).toContainText('CANTRE only covers railways in Canada.');
  await expect(counter(page)).not.toContainText('Getting location');
  await moveTo(context, PLACES.chain);
  await expect(page.locator('.hud-mp')).toHaveText(/11\.9\d{2}/);
  await expect(counter(page)).not.toContainText('Outside Canada');
});
