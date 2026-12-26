import { readFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import {
  PLACES,
  closeSheet,
  expect,
  installData,
  moveTo,
  openApp,
  openScreen,
  test,
} from './helpers';

/**
 * What the app says and does about the rail data itself: the first download, a copy that the
 * browser would not keep or that cannot be used, newer data on the server, and removal. The
 * update from one build to the next is in flows.spec.ts.
 */

const fixture = (name: string): string =>
  readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');
const nextManifest = fixture('next-manifest.json');
const next = JSON.parse(nextManifest) as {
  datasetVersion: string;
  snapshot: { path: string };
  assetDetails: { path: string };
};

/** The notices on the main screen, below the counter. */
const notices = (page: Page) => page.locator('.rail-hud .hud-notice');
const sheet = (page: Page) => page.getByRole('dialog');
const mp = (page: Page) => page.locator('.hud-mp');

const savedVersions = (page: Page): Promise<string[]> =>
  page.evaluate(async () =>
    (await caches.keys())
      .filter((name) => name.startsWith('cantre-data-'))
      .map((name) => name.replace('cantre-data-', '')),
  );
const dataFiles = (urls: readonly string[]): string[] => urls.filter((u) => u.endsWith('.gz'));

/** From now on the server publishes the next build. */
const publishNext = (page: Page): Promise<unknown> =>
  page.route('**/data/manifest.json', (route) =>
    route.fulfill({ contentType: 'application/json', body: nextManifest }),
  );

/** The first request for `url` stays unanswered until the returned function breaks it off. */
async function holdFirst(page: Page, url: string): Promise<() => void> {
  let cut!: () => void;
  const broken = new Promise<void>((resolve) => {
    cut = resolve;
  });
  await page.route(
    url,
    async (route) => {
      await broken;
      await route.abort();
    },
    { times: 1 },
  );
  return cut;
}

/** The connection returns, or changes from Wi-Fi to mobile data. */
const connectionReturns = (page: Page): Promise<unknown> =>
  page.evaluate(() => window.dispatchEvent(new Event('online')));

/** The app asks for the asset details once more, by itself. */
const asksByItself = (page: Page): Promise<unknown> =>
  Promise.all([page.waitForRequest('**/asset-details.json.gz'), connectionReturns(page)]);

/** Spoils the saved snapshot, as a fault in the browser's storage would. */
const damageSavedCopy = (page: Page): Promise<void> =>
  page.evaluate(async () => {
    const name = (await caches.keys()).find((key) => key.startsWith('cantre-data-')) ?? '';
    const key = 'https://cantre.invalid/data/snapshot.bin.gz';
    await (await caches.open(name)).put(key, new Response('damaged'));
  });

/** A browser with no space for the rail data, until `freeSpace`. */
async function fillStorage(page: Page): Promise<void> {
  await page.addInitScript(() => {
    if (sessionStorage.getItem('space') === 'free') return;
    // eslint-disable-next-line @typescript-eslint/unbound-method -- called with its own `this` below
    const { put } = Cache.prototype;
    Cache.prototype.put = function (this: Cache, request, response) {
      const isData = typeof request === 'string' && request.includes('cantre.invalid');
      return isData && sessionStorage.getItem('space') === null
        ? Promise.reject(new DOMException('no space', 'QuotaExceededError'))
        : put.call(this, request, response);
    };
  });
}
const freeSpace = (page: Page): Promise<void> =>
  page.evaluate(() => {
    sessionStorage.setItem('space', 'free');
  });

test.describe('newer rail data', () => {
  test('is announced on the main screen, and nothing is downloaded until asked', async ({
    page,
    traffic,
  }) => {
    await openApp(page);
    await installData(page);
    await publishNext(page);
    const before = traffic.seen.length;
    await page.reload();
    await expect(mp(page)).toHaveText(/11\.9\d{2}/);
    await expect(notices(page)).toContainText('Newer rail data is available.');
    expect(dataFiles(traffic.urls().slice(before))).toEqual([]);

    await notices(page).getByRole('button', { name: 'Data and sources' }).click();
    await sheet(page)
      .getByRole('button', { name: /^Update data \(/ })
      .click();
    await expect.poll(() => savedVersions(page)).toEqual([next.datasetVersion]);
    await closeSheet(page);
    await expect(notices(page)).toHaveCount(0);
  });

  test('can be put off for this visit', async ({ page }) => {
    await openApp(page);
    await installData(page);
    await publishNext(page);
    await page.reload();
    await notices(page).getByRole('button', { name: 'Dismiss' }).click();
    await expect(notices(page)).toHaveCount(0);
    await expect(mp(page)).toHaveText(/11\.9\d{2}/);
  });

  test.describe('in a browser that cannot save the app itself', () => {
    test.use({ serviceWorkers: 'block' });
    test('is announced once the first notice is dismissed', async ({ page }) => {
      await openApp(page);
      await installData(page);
      await publishNext(page);
      await page.reload();
      await expect(notices(page)).toContainText('Not saved for offline use.');
      await notices(page).getByRole('button', { name: 'Dismiss' }).click();
      await expect(notices(page)).toContainText('Newer rail data is available.');
      await notices(page).getByRole('button', { name: 'Dismiss' }).click();
      await expect(notices(page)).toHaveCount(0);
    });
  });

  test('is asked for again after a failed update, whose files a release may have replaced', async ({
    page,
  }) => {
    await openApp(page);
    await installData(page);
    // A build that was removed from the server just after its manifest was read.
    const gone = JSON.parse(nextManifest) as { snapshot: { path: string } };
    gone.snapshot.path = 'gone/snapshot.bin.gz';
    await page.route('**/data/manifest.json', (route) =>
      route.fulfill({ contentType: 'application/json', body: JSON.stringify(gone) }),
    );
    await openScreen(page, 'Offline data');
    await sheet(page)
      .getByRole('button', { name: /^Update data \(/ })
      .click();
    await expect(sheet(page).getByRole('alert')).toContainText('could not be downloaded');
    await publishNext(page);
    await sheet(page).getByRole('button', { name: 'Try again' }).click();
    await expect.poll(() => savedVersions(page)).toEqual([next.datasetVersion]);
  });
});

test.describe('an old browser', () => {
  test.use({ serviceWorkers: 'block' }); // it would answer with the app's own stylesheet
  /** Safari before 16.4: it cannot decompress the data, nor read the map library. */
  const oldSafari = async (page: Page): Promise<void> => {
    await page.addInitScript(() => {
      Reflect.deleteProperty(window, 'DecompressionStream');
    });
    await page.route('**/maplibre-gl*', (route) => route.abort());
  };
  /** Chrome and Edge before 108: they do not know the unit `dvh`, and skip every rule with it. */
  const oldChrome = async (page: Page): Promise<void> => {
    await page.addInitScript(() => {
      CSS.supports = (property: string, value?: string) => !(value ?? property).includes('dvh');
    });
    await page.route('**/*.css', async (route) => {
      const response = await route.fetch();
      const css = await response.text();
      await route.fulfill({ response, body: css.replaceAll('dvh', 'unknown') });
    });
  };

  for (const [name, makeOld] of [
    ['Safari', oldSafari],
    ['Chrome', oldChrome],
  ] as const) {
    test(`is told so, before the large download and with no button that cannot help (${name})`, async ({
      page,
      traffic,
    }) => {
      await makeOld(page);
      await openApp(page);
      const alert = page.getByRole('alert');
      await expect(alert).toContainText('This browser is too old for CANTRE.');
      await expect(alert).toBeInViewport({ ratio: 1 });
      await expect(notices(page).getByRole('button')).toHaveCount(0);
      await expect(page.locator('.map-notices')).toHaveText('');
      await openScreen(page, 'Offline data');
      await expect(sheet(page).getByRole('alert')).toContainText('Chrome or Edge 108');
      await expect(sheet(page).getByRole('alert').getByRole('button')).toHaveCount(0);
      expect(dataFiles(traffic.urls())).toEqual([]);
    });
  }

  test('goes on with the data that it has saved, and shows the whole milepost', async ({
    page,
  }) => {
    await openApp(page);
    await installData(page);
    await oldChrome(page);
    await page.reload();
    await expect(mp(page)).toHaveText(/11\.9\d{2}/);
    await expect(mp(page)).toBeInViewport({ ratio: 1 });
    await expect(page.getByRole('alert')).toHaveCount(0);
  });
});

test.describe('a check for newer data', () => {
  test('that fails is said calmly, because the saved data is not affected', async ({ page }) => {
    await openApp(page);
    await installData(page);
    await page.route('**/data/manifest.json', (route) => route.abort());
    await openScreen(page, 'Offline data');
    const status = sheet(page).getByRole('status');
    await expect(status).toHaveText(
      'Could not check for newer data. The data already on this device is still in use.',
    );
    await expect(sheet(page).getByRole('alert')).toHaveCount(0);
    await expect(sheet(page)).not.toContainText('could not be downloaded');

    await page.unroute('**/data/manifest.json');
    const again = sheet(page).getByRole('button', { name: 'Check for updates' });
    await again.click();
    await expect(status).toHaveText('This is the latest data set.');
    await expect(again).toHaveCount(0);
  });

  test('shows dates in words, in the language of the app', async ({ page }) => {
    await openApp(page);
    await installData(page);
    const later = { ...(JSON.parse(nextManifest) as object), snapshotDate: '2026-02-03' };
    await page.route('**/data/manifest.json', (route) => route.fulfill({ json: later }));
    await openScreen(page, 'Offline data');
    const status = sheet(page).getByRole('status');
    await expect(status).toHaveText(
      'A newer data set is available: government data retrieved February 3, 2026.',
    );
    await expect(sheet(page).locator('.facts')).toContainText('January 2, 2026');
    await closeSheet(page);
    await openScreen(page, 'Settings');
    await page.getByRole('radio', { name: 'Français' }).check();
    await closeSheet(page);
    await page.getByRole('button', { name: 'Menu', exact: true }).click();
    await page
      .getByRole('navigation')
      .getByRole('button', { name: 'Données et sources', exact: true })
      .click();
    await expect(status).toContainText('données gouvernementales obtenues le 3 février 2026');
    await expect(sheet(page).locator('.facts')).toContainText('2 janvier 2026');
  });
});

test.describe('a browser that will not keep the data', () => {
  test('the main screen says so, and it can be saved later without a restart', async ({ page }) => {
    await fillStorage(page);
    await openApp(page);
    await expect(mp(page)).toHaveText(/11\.9\d{2}/);
    await expect(notices(page)).toContainText('Not saved for offline use');
    await notices(page).getByRole('button', { name: 'Data and sources' }).click();
    await expect(sheet(page)).toContainText('this browser did not keep the data');
    const save = sheet(page).getByRole('button', { name: /^Save for offline use \(/ });
    await save.click();
    await expect(sheet(page).getByRole('alert')).toContainText('would not save the data');

    await freeSpace(page);
    await sheet(page).getByRole('button', { name: 'Try again' }).click();
    await expect(sheet(page).getByRole('heading', { name: 'Installed data' })).toBeVisible();
    await closeSheet(page);
    await expect(notices(page)).toHaveCount(0);
  });

  test('an update that does not fit blames the storage and keeps the old data', async ({
    page,
  }) => {
    await openApp(page);
    await installData(page);
    const before = await savedVersions(page);
    await publishNext(page);
    await fillStorage(page);
    await page.reload();
    await notices(page).getByRole('button', { name: 'Data and sources' }).click();
    await sheet(page)
      .getByRole('button', { name: /^Update data \(/ })
      .click();
    const alert = sheet(page).getByRole('alert');
    await expect(alert).toContainText('would not save the data');
    await expect(alert).toContainText('The data already on this device is still in use.');
    expect(await savedVersions(page)).toEqual(before);
  });
});

test.describe('asset details that did not load', () => {
  test('are fetched again without a tap, and only then is the data saved', async ({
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
    await expect(notices(page)).toContainText('Not saved for offline use yet');
    await expect(mp(page)).toHaveText(/11\.9\d{2}/);
    expect(await savedVersions(page)).toEqual([]);
    connected = true;
    await page.clock.fastForward(60_000);
    await expect.poll(() => savedVersions(page)).toHaveLength(1);
    await expect(notices(page)).toHaveCount(0);
    await page.clock.setSystemTime(Date.now());
    expect(traffic.urls().filter((u) => u.endsWith('/snapshot.bin.gz'))).toHaveLength(1);

    await context.setOffline(true);
    await page.reload();
    await expect(mp(page)).toHaveText(/11\.9\d{2}/);
    await context.setOffline(false);
  });

  test('are fetched again as soon as the connection returns', async ({ page }) => {
    await page.clock.install();
    let connected = false;
    await page.route('**/asset-details.json.gz', (route) =>
      connected ? route.continue() : route.abort(),
    );
    await openApp(page);
    await expect(notices(page)).toContainText('Not saved for offline use yet');
    await page.clock.pauseAt(Date.now() + 30_000); // from here no timed retry can come
    connected = true;
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    await expect.poll(() => savedVersions(page)).toHaveLength(1);
  });

  test('are asked for soon again when the first attempt after a return came too early', async ({
    page,
  }) => {
    await page.clock.install();
    let connected = false;
    await page.route('**/asset-details.json.gz', (route) =>
      connected ? route.continue() : route.abort(),
    );
    await openApp(page);
    await expect(notices(page)).toContainText('Not saved for offline use yet');
    let failures = 0;
    page.on('requestfailed', () => {
      failures += 1;
    });
    for (const wait of [5_000, 10_000, 20_000, 40_000]) {
      const before = failures;
      // Once more when the app had not set its timer before the jump.
      await expect(async () => {
        await page.clock.fastForward(wait);
        await expect.poll(() => failures, { timeout: 1_000 }).toBeGreaterThan(before);
      }).toPass();
    }
    // The next wait would be 80 s, and the one after it 160 s.
    await page.waitForTimeout(500);
    const before = failures;
    await connectionReturns(page);
    await expect.poll(() => failures).toBeGreaterThan(before);
    connected = true;
    await page.clock.fastForward(5_000);
    await expect.poll(() => savedVersions(page)).toHaveLength(1);
  });

  test('cost no whole download when a newer build has replaced them, until the user taps', async ({
    page,
    traffic,
  }) => {
    await page.clock.install();
    const gone = (url: URL): boolean =>
      url.pathname.endsWith('/asset-details.json.gz') &&
      !url.pathname.endsWith(next.assetDetails.path);
    await page.route(gone, (route) => route.fulfill({ status: 404 }));
    await openApp(page);
    await expect(notices(page)).toContainText('Not saved for offline use yet');
    await publishNext(page);
    const before = traffic.seen.length;
    const asked = (): string[] => dataFiles(traffic.urls().slice(before));
    await page.clock.fastForward(60_000);
    await expect.poll(asked).toHaveLength(1);
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    await expect.poll(asked).toHaveLength(2);
    expect(asked().filter((url) => !gone(new URL(url)))).toEqual([]);
    await expect(notices(page)).toContainText('Not saved for offline use yet');

    await notices(page).getByRole('button', { name: 'Retry' }).click();
    await expect.poll(() => savedVersions(page)).toEqual([next.datasetVersion]);
    expect(asked().some((url) => url.endsWith(next.snapshot.path))).toBe(true);
  });

  test('load the newer build after one tap, also during an attempt of the app itself', async ({
    page,
  }) => {
    await page.clock.install();
    let refuse = (): Promise<void> => Promise.resolve();
    await page.route('**/asset-details.json.gz', async (route) => {
      if (route.request().url().endsWith(next.assetDetails.path)) return route.fallback();
      await refuse();
      return route.fulfill({ status: 404 }); // the release has removed the file
    });
    await openApp(page);
    await expect(notices(page)).toContainText('Not saved for offline use yet');
    await publishNext(page);
    let answer!: () => void;
    const answered = new Promise<void>((resolve) => {
      answer = resolve;
    });
    refuse = () => answered;
    await asksByItself(page);
    await notices(page).getByRole('button', { name: 'Retry' }).click();
    answer();
    await expect.poll(() => savedVersions(page)).toEqual([next.datasetVersion]);
  });

  test('go on with the newer build when a change of connection cuts it off', async ({ page }) => {
    await page.clock.install();
    await page.route('**/asset-details.json.gz', (route) =>
      route.request().url().endsWith(next.assetDetails.path)
        ? route.fallback()
        : route.fulfill({ status: 404 }),
    );
    await openApp(page);
    await expect(notices(page)).toContainText('Not saved for offline use yet');
    await publishNext(page);
    const cut = await holdFirst(page, `**/${next.snapshot.path}`);
    await Promise.all([
      page.waitForRequest(`**/${next.snapshot.path}`),
      notices(page).getByRole('button', { name: 'Retry' }).click(),
    ]);
    await connectionReturns(page);
    cut();
    await expect.poll(() => savedVersions(page)).toEqual([next.datasetVersion]);
  });

  for (const moment of [
    'while the app waits for its next attempt',
    'while a request hangs',
    'while the app is saving it again',
  ] as const) {
    test(`do not bring back data that the user removes ${moment}`, async ({ page, traffic }) => {
      await page.clock.install();
      await openApp(page);
      await installData(page);
      await damageSavedCopy(page);
      let answer: 'refused' | 'never' | 'sent' = 'refused';
      await page.route('**/asset-details.json.gz', async (route) => {
        if (answer === 'refused') await route.abort();
        if (answer === 'sent') await route.continue();
      });
      await page.reload();
      await expect(notices(page)).toContainText('Not saved for offline use yet');
      await openScreen(page, 'Offline data');
      const removing = sheet(page).getByText('Removing the offline data');
      const remove = async (): Promise<void> => {
        await sheet(page).getByRole('button', { name: 'Remove data' }).click();
        await page.getByRole('alertdialog').getByRole('button', { name: 'Remove data' }).click();
      };
      if (moment === 'while the app waits for its next attempt') {
        await remove();
      } else if (moment === 'while a request hangs') {
        answer = 'never';
        await asksByItself(page);
        await remove(); // and does not wait for the end of the request, here an hour
      } else {
        answer = 'sent';
        await page.evaluate(() => {
          // eslint-disable-next-line @typescript-eslint/unbound-method -- called with its own `this`
          const { put } = Cache.prototype;
          const slow = new Promise<void>((resolve) => {
            Object.assign(window, { finishSaving: resolve });
          });
          Cache.prototype.put = async function (this: Cache, request, response) {
            document.documentElement.dataset.saving = 'yes';
            await slow;
            return put.call(this, request, response);
          };
        });
        await asksByItself(page);
        await expect(page.locator('html')).toHaveAttribute('data-saving', 'yes');
        await remove();
        await expect(removing).toBeVisible();
        await connectionReturns(page);
        await page.evaluate(() => {
          (window as unknown as { finishSaving: () => void }).finishSaving();
        });
      }
      await expect(notices(page)).toContainText('No data is installed on this device.');
      expect(await savedVersions(page)).toEqual([]);

      answer = 'sent';
      const before = traffic.seen.length;
      await connectionReturns(page);
      await page.clock.fastForward(600_000);
      // Whatever the app has asked for by now comes before the answer to this.
      await page.evaluate(() => fetch('data/manifest.json').then((response) => response.text()));
      expect(dataFiles(traffic.urls().slice(before))).toEqual([]);
      expect(await savedVersions(page)).toEqual([]);
      await expect(notices(page)).toContainText('No data is installed on this device.');
    });
  }

  test('are fetched again when the change of connection cut the download off', async ({ page }) => {
    await page.clock.install();
    const cut = await holdFirst(page, '**/asset-details.json.gz');
    await Promise.all([page.waitForRequest('**/asset-details.json.gz'), openApp(page)]);
    await page.clock.pauseAt(Date.now() + 10_000); // before the app gives the request up itself
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    cut();
    await expect.poll(() => savedVersions(page)).toHaveLength(1);
  });
});

test.describe('no data on the device', () => {
  test('a first visit without a connection says there is none, not that it is damaged', async ({
    page,
  }) => {
    await page.route('**/snapshot.bin.gz', (route) => route.abort());
    await openApp(page);
    await expect(notices(page)).toContainText('The data could not be downloaded.');
    await openScreen(page, 'Offline data');
    await expect(sheet(page)).toContainText('No data is installed on this device.');
    await expect(sheet(page)).not.toContainText('damaged');
    await expect(sheet(page).getByRole('button', { name: 'Remove data' })).toHaveCount(0);

    await page.unroute('**/snapshot.bin.gz');
    await sheet(page)
      .getByRole('button', { name: /^Download the data \(\d/ })
      .click();
    await expect(sheet(page).getByRole('heading', { name: 'Installed data' })).toBeVisible();
    await closeSheet(page);
    await expect(mp(page)).toHaveText(/11\.9\d{2}/);
  });

  test('the first download shows how far it has come', async ({ page }) => {
    const cut = await holdFirst(page, '**/asset-details.json.gz');
    await openApp(page);
    // The tracks are there, the smaller file with the asset details is not.
    await expect(mp(page)).toHaveText(/11\.9\d{2}/);
    await expect(notices(page)).toHaveText(/ [1-9]\d%$/);
    cut();
  });

  test('a failed first download starts again when the connection returns', async ({ page }) => {
    await page.route('**/snapshot.bin.gz', (route) => route.abort(), { times: 1 });
    await openApp(page);
    await expect(notices(page)).toContainText('The data could not be downloaded.');
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    await expect(mp(page)).toHaveText(/11\.9\d{2}/);
  });

  test('a first download that the change of connection cut off starts again', async ({ page }) => {
    const cut = await holdFirst(page, '**/snapshot.bin.gz');
    await Promise.all([page.waitForRequest('**/snapshot.bin.gz'), openApp(page)]);
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    cut();
    await expect(mp(page)).toHaveText(/11\.9\d{2}/);
  });

  test('a saved copy that cannot be used is named as such', async ({ page }) => {
    await openApp(page);
    await installData(page);
    await damageSavedCopy(page);
    await page.route('**/snapshot.bin.gz', (route) => route.abort());
    await page.reload();
    await expect(notices(page)).toContainText('stored on this device is damaged');
    await expect(notices(page)).toContainText('could not be downloaded');
    await openScreen(page, 'Offline data');
    await expect(sheet(page)).toContainText('stored on this device is damaged');
    await expect(sheet(page).getByRole('button', { name: 'Remove data' })).toBeVisible();
    await page.unroute('**/snapshot.bin.gz');
    await sheet(page)
      .getByRole('button', { name: /^Download the data again \(/ })
      .click();
    await expect(sheet(page).getByRole('heading', { name: 'Installed data' })).toBeVisible();
    await expect(sheet(page)).not.toContainText('damaged');
  });

  test('after Remove data every screen says that there is none', async ({ page, context }) => {
    await openApp(page);
    await installData(page);
    const spoken = page.locator('.spoken'); // what a screen reader finds
    await expect(spoken).toContainText('Alpha, MP 11.9');
    await openScreen(page, 'Offline data');
    await sheet(page).getByRole('button', { name: 'Remove data' }).click();
    const confirm = page.getByRole('alertdialog');
    await expect(confirm).toContainText('downloads it again the next time it opens');
    await confirm.getByRole('button', { name: 'Remove data' }).click();
    const none = 'No data is installed on this device.';
    await expect(notices(page)).toContainText(none);
    expect(await savedVersions(page)).toEqual([]);
    await expect(page.locator('#position-summary')).toHaveText(none);
    await expect(spoken).toHaveText('');
    await page.getByRole('button', { name: 'Menu', exact: true }).click();
    const menu = page.getByRole('navigation');
    const screens = ['Find a location', 'Choose route', 'Visible assets', 'Position details'];
    for (const name of screens) {
      await menu.getByRole('button', { name, exact: true }).click();
      await expect(sheet(page), name).toContainText(none);
      await expect(sheet(page), name).not.toContainText('Loading');
      await closeSheet(page);
      await page.getByRole('button', { name: 'Menu', exact: true }).click();
    }
    await closeSheet(page);
    await notices(page)
      .getByRole('button', { name: /^Download the data \(\d/ })
      .click();
    await moveTo(context, PLACES.chain); // the first fix can be out of date by now
    await expect(mp(page)).toHaveText(/11\.9\d{2}/);
    await expect(spoken).toContainText('Alpha, MP 11.9');
    await expect.poll(() => savedVersions(page)).toHaveLength(1); // a moment after the milepost
  });

  test('after Remove data without a signal, nothing old is left for a screen reader', async ({
    page,
  }) => {
    await page.clock.install();
    await openApp(page);
    await installData(page);
    const spoken = page.locator('.spoken');
    await expect(spoken).toContainText('Alpha, MP 11.9');
    await page.clock.fastForward(16_000);
    await expect(spoken).toHaveText(/^GPS signal lost\. Last known: Alpha MP 11\.9/);
    await openScreen(page, 'Offline data');
    await sheet(page).getByRole('button', { name: 'Remove data' }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Remove data' }).click();
    await expect(notices(page)).toContainText('No data is installed on this device.');
    await expect(async () => {
      await page.clock.fastForward(11_000); // it speaks at most once in 10 seconds
      await expect(spoken).toHaveText('GPS signal lost.', { timeout: 1_000 });
    }).toPass();
  });

  test('data in a newer format offers the newer app', async ({ page }) => {
    const future = { ...(JSON.parse(nextManifest) as object), snapshotFormat: 2 };
    await page.route('**/data/manifest.json', (route) =>
      route.fulfill({ contentType: 'application/json', body: JSON.stringify(future) }),
    );
    await openApp(page);
    await expect(notices(page)).toContainText('needs a newer version of CANTRE');
    await expect(notices(page)).toContainText('close every CANTRE tab and window');
    await page.evaluate(() => {
      document.documentElement.dataset['old'] = 'yes';
    });
    await notices(page).getByRole('button', { name: 'Update', exact: true }).click();
    await expect(page.locator('html')).not.toHaveAttribute('data-old', 'yes');
  });
});

test.describe('protecting the saved copy', () => {
  /** Replaces the browser's own answer, which depends on how the site has been used. */
  const answerPersist = (page: Page, granted: boolean) =>
    page.addInitScript((answer) => {
      let kept = false;
      StorageManager.prototype.persisted = () => Promise.resolve(kept);
      StorageManager.prototype.persist = () => {
        const { dataset } = document.documentElement;
        dataset['asked'] = String(Number(dataset['asked'] ?? 0) + 1);
        kept = answer;
        return Promise.resolve(answer);
      };
    }, granted);
  const asked = (page: Page) => page.locator('html');

  test('the browser is asked once to keep it, and the answer is shown', async ({ page }) => {
    await answerPersist(page, true);
    await openApp(page);
    await expect(asked(page)).toHaveAttribute('data-asked', '1');
    await openScreen(page, 'Offline data');
    await expect(sheet(page)).toContainText('The browser has agreed to keep this copy.');
    await expect(asked(page)).toHaveAttribute('data-asked', '1');
  });

  test('a refusal is explained, and the user can ask again', async ({ page }) => {
    await answerPersist(page, false);
    await openApp(page);
    await expect(asked(page)).toHaveAttribute('data-asked', '1');
    await openScreen(page, 'Offline data');
    await expect(sheet(page)).toContainText('The browser may delete this copy');
    await sheet(page).getByRole('button', { name: 'Ask the browser to keep it' }).click();
    await expect(asked(page)).toHaveAttribute('data-asked', '2');
    await expect(sheet(page).getByRole('status')).toHaveText(
      'The browser did not agree to keep it.',
    );
  });

  test('nothing is asked when there is no copy to keep', async ({ page }) => {
    await fillStorage(page);
    await answerPersist(page, true);
    await openApp(page);
    await expect(notices(page)).toContainText('Not saved for offline use');
    await expect(asked(page)).not.toHaveAttribute('data-asked', /./);
  });
});

test('data removed in another window is no longer called installed', async ({ page, context }) => {
  await openApp(page);
  await installData(page);
  const other = await context.newPage();
  await openApp(other);
  await openScreen(other, 'Offline data');
  await sheet(other).getByRole('button', { name: 'Remove data' }).click();
  await other.getByRole('alertdialog').getByRole('button', { name: 'Remove data' }).click();
  await expect(notices(other)).toContainText('No data is installed on this device.');

  await openScreen(page, 'Offline data');
  await expect(sheet(page)).toContainText('this browser did not keep the data');
  await expect(sheet(page).getByRole('button', { name: 'Remove data' })).toHaveCount(0);
  await sheet(page)
    .getByRole('button', { name: /^Save for offline use \(/ })
    .click();
  await expect(sheet(page).getByRole('heading', { name: 'Installed data' })).toBeVisible();
});

test('turning roads and places off in one window holds in the others', async ({
  page,
  context,
  traffic,
}) => {
  traffic.basemapConsented = true; // on at the start, as on a first visit; the host is blocked
  await context.addInitScript(() => {
    if (localStorage.getItem('second-visit') === null) {
      localStorage.setItem('second-visit', 'yes');
      localStorage.setItem('cantre.settings.v1', JSON.stringify({ basemap: true }));
    }
  });
  await context.route('https://tiles.openfreemap.org/**', (route) => route.abort());
  await openApp(page);
  const other = await context.newPage();
  await openApp(other);
  const basemap = (window: Page) =>
    window.evaluate(
      () =>
        (JSON.parse(localStorage.getItem('cantre.settings.v1') ?? '{}') as { basemap?: boolean })
          .basemap,
    );
  await openScreen(other, 'Settings');
  await other.getByRole('button', { name: /^Turn off/ }).click();
  expect(await basemap(other)).toBe(false);

  // The first window was open all along. Any change there used to write its old choices back.
  await openScreen(page, 'Settings');
  await expect(page.getByRole('button', { name: /^Turn on/ })).toBeVisible();
  await page.getByRole('radio', { name: /^Kilomet/ }).check();
  expect(await basemap(page)).toBe(false);
});
