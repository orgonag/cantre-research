import { createHash } from 'node:crypto';
import { cpSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import {
  STORING,
  appStored,
  closeSheet,
  expect,
  installData,
  openApp,
  openScreen,
  startAgain,
  test as base,
  workers,
  works,
} from './helpers';
import { startServer } from './server.mjs';

/**
 * The app as people have it on a phone: installed from the public site, used without a
 * connection, and replaced by later releases. Each test publishes its own copy of the built app
 * under a sub-path, as on GitHub Pages, and can then deploy a new release, slow the host down or
 * drop a request.
 */

type Site = {
  readonly url: string;
  /** Milliseconds added before every answer. */
  delayMs: number;
  /** A request for a matching path (without the sub-path) gets no answer. */
  drop: RegExp | null;
  /**
   * Publishes the next release. `staleIndex` keeps the old index.html on the host, as a CDN can
   * for some minutes; `publishIndex` then brings the host up to date.
   */
  deploy(options?: { staleIndex?: boolean }): void;
  publishIndex(): void;
};

const DIST = new URL('../dist/', import.meta.url).pathname;
const digest = (algorithm: string, text: string, encoding: 'hex' | 'base64'): string =>
  createHash(algorithm).update(text).digest(encoding);

/**
 * Turns a built app into the release after it: each script and style gets a new name, as a
 * changed file would, and `<html>` says which release it is. The service worker's list gets the
 * new page's revision and integrity value. Returns the new index.html without writing it.
 */
function nextRelease(dir: string): string {
  const read = (name: string): string => readFileSync(join(dir, name), 'utf8');
  const renamed = readdirSync(join(dir, 'assets')).map(
    (name) => [name, name.replace(/(\.\w+)$/, '2$1')] as const,
  );
  const rename = (text: string): string =>
    renamed.reduce((out, [from, to]) => out.replaceAll(from, to), text);
  for (const [from, to] of renamed) {
    writeFileSync(join(dir, 'assets', to), rename(read(join('assets', from))));
    rmSync(join(dir, 'assets', from));
  }
  const oldPage = read('index.html');
  const newPage = rename(oldPage).replace('<html lang="en">', '<html lang="en" data-release="2">');
  writeFileSync(
    join(dir, 'sw.js'),
    rename(read('sw.js'))
      .replaceAll(digest('md5', oldPage, 'hex'), digest('md5', newPage, 'hex'))
      .replaceAll(digest('sha384', oldPage, 'base64'), digest('sha384', newPage, 'base64')),
  );
  return newPage;
}

const test = base.extend<{ site: Site }>({
  // eslint-disable-next-line no-empty-pattern -- Playwright requires a destructured argument.
  site: async ({}, use) => {
    const dir = mkdtempSync(join(tmpdir(), 'cantre-site-'));
    cpSync(DIST, dir, { recursive: true });
    let waitingPage: string | null = null;
    const server = await startServer({
      app: dir,
      base: '/cantre-research/',
      before: async (path) => {
        if (site.delayMs > 0) await new Promise((done) => setTimeout(done, site.delayMs));
        return site.drop?.test(path) !== true;
      },
    });
    const site: Site = {
      url: server.url,
      delayMs: 0,
      drop: null,
      deploy: ({ staleIndex = false } = {}) => {
        waitingPage = nextRelease(dir);
        if (!staleIndex) site.publishIndex();
      },
      publishIndex: () => {
        if (waitingPage !== null) writeFileSync(join(dir, 'index.html'), waitingPage);
      },
    };
    await use(site);
    await server.close();
    rmSync(dir, { recursive: true, force: true });
  },
  baseURL: async ({ site }, use) => {
    await use(site.url);
  },
});

// Each test installs the app once or twice, which takes a slow computer most of a minute.
test.describe.configure({ timeout: 120_000 });

const release = (page: Page): Promise<string> =>
  page.evaluate(() => document.documentElement.dataset['release'] ?? '1');

test('the installed app opens in its own folder and stays there', async ({ page, site }) => {
  await openApp(page);
  const address = await page
    .locator('link[rel="manifest"]')
    .evaluate((link: HTMLLinkElement) => link.href);
  const manifest = (await (await page.request.get(address)).json()) as Record<string, string>;
  // Every test also fails when anything outside the folder is requested (helpers.ts).
  expect(new URL(manifest['start_url'] ?? 'missing', address).href).toBe(site.url);
  expect(new URL(manifest['scope'] ?? 'missing', address).href).toBe(site.url);
});

test('one visit on a slow connection is enough to use the counter and the map offline', async ({
  page,
  context,
  site,
}) => {
  site.delayMs = 150;
  await openApp(page);
  await installData(page);
  await appStored(page);
  await context.setOffline(true);
  const offline = await startAgain(page, context);
  await works(offline, context);
});

test('the app runs, without offline use, when the browser refuses the service worker', async ({
  page,
  context,
}) => {
  // A browser with storage blocked refuses a moment after the app has started.
  await context.addInitScript(() => {
    ServiceWorkerContainer.prototype.register = () =>
      new Promise((_, reject) => {
        setTimeout(() => {
          document.documentElement.dataset['refused'] = 'yes';
          reject(new DOMException('storage is blocked', 'SecurityError'));
        }, 1000);
      });
  });
  await openApp(page);
  await expect(page.locator('html')).toHaveAttribute('data-refused', 'yes');
  await works(page, context);
  await expect(page.locator('.error-screen')).toHaveCount(0);
});

test('a request dropped during the first installation is made good at the next start', async ({
  page,
  context,
  site,
}) => {
  site.drop = /^(sw-cleanup|workbox-[\w-]+)\.js$/;
  await openApp(page);
  await installData(page);
  await page.waitForTimeout(1000);
  await expect(page.locator('.error-screen')).toHaveCount(0);
  site.drop = null;
  const second = await startAgain(page, context);
  await works(second, context);
  await appStored(second);
  await context.setOffline(true);
  const offline = await startAgain(second, context);
  await works(offline, context);
});

test('an app file that did not arrive is fetched again in the same visit', async ({
  page,
  context,
  site,
}) => {
  site.drop = /^third-party-licenses\.txt$/; // one missing file is enough: all are saved, or none
  await openApp(page);
  await installData(page);
  await closeSheet(page);
  const notice = page.locator('.hud-notice', { hasText: 'Not saved for offline use.' });
  await expect(notice).toBeVisible();
  await notice.getByRole('button', { name: 'Data and sources' }).click();
  const sheet = page.locator('.sheet-body');
  await expect(sheet).toContainText('This is the latest data set.'); // the rail data is saved
  await expect(sheet).toContainText('The app itself is not saved on this device yet');

  site.drop = null;
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await expect(sheet).toContainText('The app itself is saved on this device.');
  await closeSheet(page);
  await expect(notice).toHaveCount(0);
  await context.setOffline(true);
  const offline = await startAgain(page, context);
  await works(offline, context);
  await openScreen(offline, 'Offline data');
  await expect(offline.locator('.sheet-body')).toContainText('The app itself is saved');
});

test('a new release is offered, and only the tap on Update installs it', async ({
  page,
  context,
  site,
}) => {
  await openApp(page);
  await installData(page);
  await appStored(page);
  await expect(page.getByText('A new version of the app is ready.')).toHaveCount(0);

  site.deploy();
  await page.reload();
  const notice = page.getByText('A new version of the app is ready.');
  await expect(notice).toBeVisible(STORING);
  expect(await release(page)).toBe('1');
  await works(page, context);

  await page.getByRole('button', { name: 'Update', exact: true }).click();
  await expect.poll(() => release(page).catch(() => 'reloading')).toBe('2');
  await works(page, context);
  await expect(notice).toHaveCount(0);

  await context.setOffline(true);
  const offline = await startAgain(page, context);
  expect(await release(offline)).toBe('2');
  await works(offline, context);
});

test('a release stored in the background opens offline, with its map, at the next start', async ({
  page,
  context,
  site,
}) => {
  await openApp(page);
  await works(page, context);
  await appStored(page);
  site.deploy();
  await page.reload();
  await expect.poll(async () => (await workers(page)).waiting, STORING).toBe('installed');
  await context.setOffline(true);
  const offline = await startAgain(page, context);
  await works(offline, context);
  expect(await release(offline)).toBe('2');
});

test('a page from the old release next to the new service worker is never stored', async ({
  page,
  context,
  site,
}) => {
  await openApp(page);
  await installData(page);
  await appStored(page);

  site.deploy({ staleIndex: true });
  await page.reload();
  await expect
    .poll(() => workers(page), STORING)
    .toEqual({
      active: 'activated',
      waiting: null,
      installing: null,
    });
  await page.waitForTimeout(500);
  expect((await workers(page)).waiting).toBeNull();
  const second = await startAgain(page, context);
  await works(second, context); // still the release that was complete
  expect(await release(second)).toBe('1');

  site.publishIndex();
  await second.reload();
  await expect.poll(async () => (await workers(second)).waiting, STORING).toBe('installed');
  const third = await startAgain(second, context);
  await works(third, context);
  expect(await release(third)).toBe('2');
});
