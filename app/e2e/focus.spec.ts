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
 * A button that disappears takes the keyboard focus with it: the browser drops the focus to the
 * page, and the next Tab starts at the top again. These tests press every such button and look
 * where the focus is afterwards.
 */

test.use({ answersRequests: true });

/** The element with the focus: its tag, and its accessible words. */
const focus = (page: Page) =>
  page.evaluate(() => {
    const el = document.activeElement;
    return el === null || el === document.body
      ? 'the page'
      : `${el.tagName.toLowerCase()} ${el.getAttribute('aria-label') ?? el.textContent.trim()}`;
  });
/** Press it as a keyboard user does. */
async function press(page: Page, name: string | RegExp): Promise<void> {
  const button = page.getByRole('button', { name }).first();
  await button.focus();
  await page.keyboard.press('Enter');
}

test('each item of the menu moves the focus to the heading of its screen', async ({ page }) => {
  await openApp(page);
  await expect(page.locator('.hud-route')).toBeEnabled();
  for (const [item, heading] of [
    ['Choose route', 'Choose route'],
    ['Visible assets', 'Visible assets'],
    ['Position details', 'Position details'],
    ['Settings', 'Settings'],
    ['Data and sources', 'Data and sources'],
    ['About', 'About'],
  ] as const) {
    const choice = page.getByRole('navigation').getByRole('button', { name: item, exact: true });
    await press(page, 'Menu');
    await choice.focus();
    await page.keyboard.press('Enter');
    await expect.poll(() => focus(page)).toBe(`h2 ${heading}`);
    await closeSheet(page);
    await expect(page.getByRole('button', { name: 'Menu', exact: true })).toBeFocused();

    // A tap in Safari does not focus the button, but the whole sheet.
    await page.getByRole('button', { name: 'Menu', exact: true }).click();
    await choice.click();
    await expect.poll(() => focus(page)).toBe(`h2 ${heading}`);
    await closeSheet(page);
  }
  await press(page, 'Menu');
  await page.getByRole('navigation').getByRole('button', { name: 'Find a location' }).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('searchbox')).toBeFocused();
});

test('a sheet opened beside a tapped feature gives the focus back to its button', async ({
  page,
  stay,
}) => {
  await stay({ latitude: 52.1, longitude: -106.055, accuracy: 5 });
  await openApp(page);
  const canvas = page.locator('.map__canvas canvas');
  const panel = page.locator('.asset-panel');
  const tapTheFeature = async (): Promise<void> => {
    await expect(async () => {
      if (!(await panel.isVisible())) await canvas.click();
      await expect(panel).toBeVisible();
    }).toPass();
  };
  for (const name of ['Menu', 'Layers', 'Find subdivision or milepost', /Choose route$/]) {
    const button = page.getByRole('button', { name, exact: true }).first();
    await tapTheFeature();
    await button.click();
    await expect(page.locator('dialog')).toBeVisible();
    await closeSheet(page);
    await expect(button).toBeFocused();
    await tapTheFeature();
    await button.press('Enter');
    await expect(page.locator('dialog')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('dialog')).toHaveCount(0);
    await expect(button).toBeFocused();
  }
  // The panel itself was opened on the map, so its focus goes back there.
  await tapTheFeature();
  await page.keyboard.press('Escape');
  await expect(panel).toHaveCount(0);
  await expect(canvas).toBeFocused();
});

test('Escape empties a search field, and closes the sheet when it is empty', async ({
  page,
  browserName,
}) => {
  await openApp(page);
  await expect(page.locator('.hud-route')).toBeEnabled();
  for (const opener of [/^Find subdivision/, /Choose route$/]) {
    await page.getByRole('button', { name: opener }).first().click();
    const field = page.getByRole('searchbox');
    // Safari leaves an empty field to the app. The browser does nothing with an event from a
    // script, so here only the app can close the sheet.
    await field.fill('alp');
    await field.dispatchEvent('keydown', { key: 'Escape' });
    await expect(page.getByRole('dialog')).toBeVisible();
    await field.fill('');
    await field.dispatchEvent('keydown', { key: 'Escape' });
    await expect(page.getByRole('dialog')).toHaveCount(0);

    // Playwright's Escape in WebKit closes the sheet the first time already, a real one does not.
    if (browserName === 'webkit') continue;
    await page.getByRole('button', { name: opener }).first().click();
    await field.fill('alp');
    await field.press('Escape');
    await expect(field).toHaveValue('');
    await expect(page.getByRole('dialog')).toBeVisible();
    await field.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);
  }
});

test('a question takes the focus without an answer under it, and gives it back', async ({
  page,
  traffic,
}) => {
  traffic.basemapConsented = true;
  await page.route('**://tiles.openfreemap.org/**', (route) => route.abort());
  await openApp(page);
  await installData(page);
  await openScreen(page, 'Settings');
  await press(page, 'Turn on roads and places');
  const question = page.getByRole('alertdialog');
  await expect(question).toBeFocused();
  await press(page, 'Cancel');
  await expect(page.getByRole('button', { name: 'Turn on roads and places' })).toBeFocused();
  await press(page, 'Turn on roads and places');
  await question.getByRole('button', { name: 'Turn on roads and places' }).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'Turn off roads and places' })).toBeFocused();

  await openScreen(page, 'Offline data');
  await press(page, 'Remove data');
  await expect(question).toBeFocused();
  await press(page, 'Keep data');
  await expect(page.getByRole('button', { name: 'Remove data' })).toBeFocused();
});

test('"Show roads and places" on the map opens its question', async ({ page }) => {
  await openApp(page);
  await page.getByRole('button', { name: 'Show roads and places' }).click();
  const question = page.getByRole('alertdialog');
  await expect(question).toBeFocused();
  await expect(question).toBeInViewport();
  await closeSheet(page);
  await page.getByRole('button', { name: 'Layers', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Turn on roads and places' })).toBeVisible();
  await expect(question).toHaveCount(0);
});

test.describe('at the border', () => {
  test.use({ geolocation: PLACES.border });

  test('a route chosen from the warning leaves the focus on the route', async ({ page }) => {
    await openApp(page);
    await expect(page.locator('.hud-warning')).toBeVisible();
    await page.locator('.hud-warning').focus();
    await page.keyboard.press('Enter');
    await press(page, /^Lock section Border East/);
    await expect(page.locator('dialog')).toHaveCount(0);
    await expect(page.locator('.hud-warning')).toHaveCount(0);
    await expect(page.locator('.hud-route')).toBeFocused();
  });

  test('choosing and unlocking in Position details stays in the sheet', async ({ page }) => {
    await openApp(page);
    await installData(page);
    const sheet = page.locator('dialog');
    await press(page, /^Choose this route: Border East/);
    await expect(sheet.locator('.chip--locked')).toBeVisible();
    await expect(sheet.locator(':focus')).toHaveCount(1);
    await press(page, 'Unlock');
    await expect(sheet.locator('.chip--auto')).toBeVisible();
    await expect(sheet.locator(':focus')).toHaveCount(1);
  });
});

test('a search result keeps the focus on the card until it is cleared', async ({ page }) => {
  await openApp(page);
  await expect(page.locator('.hud-route')).toBeEnabled();
  await press(page, 'Find subdivision or milepost');
  await page.getByRole('searchbox').fill('Alpha');
  await press(page, /^Alpha/);
  const result = page.getByRole('region', { name: 'Search result' });
  await result.getByRole('textbox').fill('12');
  await press(page, 'Go to MP');
  await expect(result).toContainText('Calculated pin');
  await expect(result.locator(':focus')).toHaveCount(1);
  await press(page, 'View subdivision');
  await expect(result).toContainText('Subdivision map');
  await expect(result.locator(':focus')).toHaveCount(1);
  await press(page, 'Clear search result');
  await expect(result).toHaveCount(0);
  await expect(page.locator('.gps-panel :focus')).toHaveCount(1);
});

test('"Retry GPS" hands the focus to the reading it brought', async ({ page, context }) => {
  await context.clearPermissions();
  await openApp(page);
  const retry = page.getByRole('button', { name: 'Retry GPS' });
  await retry.focus();
  await context.grantPermissions(['geolocation']);
  await page.keyboard.press('Enter');
  await moveTo(context, PLACES.chain);
  await expect(page.locator('.hud-mp')).toHaveText(/11\.9\d{2}/);
  await expect(retry).toHaveCount(0);
  await expect(page.locator('.hud-reading')).toBeFocused();
});

test.describe('without the map', () => {
  // Without the service worker the map's files come over the network, as on a first visit.
  test.use({ serviceWorkers: 'block' });

  test('"Retry" for the map hands the focus to the controls beside it', async ({
    page,
    context,
  }) => {
    const files = /\/maplibre-gl-[\w-]+\.(m?js|css)$/;
    let asked = 0;
    await context.route(files, (route) => (asked++ < 3 ? route.abort('failed') : undefined));
    await openApp(page);
    await expect(page.locator('.map__status button')).toBeVisible();
    await press(page, 'Retry');
    await expect(page.locator('.map__status')).toHaveText('Loading the map');
    await expect(page.getByRole('button', { name: 'Menu', exact: true })).toBeFocused();
  });
});

test('the focus is not taken from someone who has left the button', async ({ page, context }) => {
  await context.setGeolocation(null);
  await openApp(page);
  const retry = page.getByRole('button', { name: 'Retry GPS' });
  await retry.focus();
  await page.keyboard.press('Enter');
  await expect(retry).toBeFocused();
  await page.locator('.hud-value').click(); // its middle, where there is no control
  await expect.poll(() => focus(page)).toBe('the page');
  await moveTo(context, PLACES.chain);
  await expect(page.locator('.hud-mp')).toHaveText(/11\.9\d{2}/);
  await expect(retry).toHaveCount(0);
  expect(await focus(page)).toBe('the page');
});
