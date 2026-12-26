import AxeBuilder from '@axe-core/playwright';
import type { BrowserContext, Page } from '@playwright/test';
import {
  BASEMAP_HOST,
  GPS_RGB,
  PLACES,
  details,
  card,
  closeSheet,
  countColour,
  expect,
  headline,
  moveTo,
  nextControl,
  openApp,
  openAndInstall,
  openScreen,
  settled,
  test,
} from './helpers';

/**
 * Accessibility: axe-core with the WCAG 2.0, 2.1 and 2.2 level A and AA rule sets on the first-run
 * screen, the status card, the route chooser, Settings and About, in the light and the dark
 * theme (the browser's `prefers-color-scheme`), plus the Offline data screen and the open map
 * section. Zero violations are allowed and no rule is turned off.
 *
 * axe checks what a tool can check (names, roles, contrast, target size, landmarks). It does not
 * replace a keyboard and screen-reader pass; that is a manual check.
 */

// Each tag holds only the rules its version added, so 2.2 AA needs all of them (axe-core has no
// rule tagged wcag22a).
const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];
/** Level A, but off by default in axe-core: someone who says the words on a button must hit it. */
const EXTRA_RULES = { rules: { 'label-content-name-mismatch': { enabled: true } } };

async function expectNoViolations(page: Page): Promise<void> {
  const results = await new AxeBuilder({ page })
    .options({ ...EXTRA_RULES })
    .withTags(TAGS)
    .analyze();
  const summary = results.violations.map((v) => ({
    rule: v.id,
    impact: v.impact,
    help: v.help,
    nodes: v.nodes.map((n) => ({ target: n.target, summary: n.failureSummary })),
  }));
  expect(summary, 'axe violations').toEqual([]);
  // A scan that checked nothing would pass trivially.
  expect(results.passes.length).toBeGreaterThan(5);
}

test('the axe check does find a violation when one is seeded', async ({ page }) => {
  await openApp(page);
  await page.evaluate(() => {
    document.body.insertAdjacentHTML(
      'beforeend',
      '<img src="data:image/gif;base64,R0lGODlhAQABAAAAACw="><button></button>' +
        '<button aria-label="Something else">Seen words</button>',
    );
    // Colours set from a script: the page's security policy refuses a style attribute in HTML.
    const faint = document.createElement('p');
    faint.textContent = 'faint';
    faint.style.color = '#ccc';
    faint.style.background = '#fff';
    document.body.append(faint);
  });
  const results = await new AxeBuilder({ page })
    .options({ ...EXTRA_RULES })
    .withTags(TAGS)
    .analyze();
  const ids = results.violations.map((v) => v.id);
  expect(ids).toEqual(
    expect.arrayContaining([
      'image-alt',
      'button-name',
      'color-contrast',
      'label-content-name-mismatch',
    ]),
  );
});

for (const scheme of ['light', 'dark'] as const) {
  test.describe(`axe, ${scheme} theme`, () => {
    test.use({ colorScheme: scheme });

    /**
     * The axe check, after proving the requested theme is really in effect: the media query
     * matches, and the page background is dark (or light) as computed by the browser.
     */
    const check = async (page: Page): Promise<void> => {
      const seen = await page.evaluate(() => {
        const [r = 0, g = 0, b = 0] = getComputedStyle(document.body)
          .backgroundColor.match(/\d+(\.\d+)?/g)
          ?.map(Number) ?? [255, 255, 255];
        return {
          dark: matchMedia('(prefers-color-scheme: dark)').matches,
          luminance: (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255,
        };
      });
      expect(seen.dark, 'prefers-color-scheme: dark').toBe(scheme === 'dark');
      if (scheme === 'dark') {
        expect(seen.luminance, 'page background is dark').toBeLessThan(0.3);
      } else {
        expect(seen.luminance, 'page background is light').toBeGreaterThan(0.7);
      }
      await expectNoViolations(page);
    };

    test('first-run screen', async ({ page }) => {
      await openApp(page);
      await expect(page.locator('.hud-route')).toBeEnabled();
      await check(page);
    });

    test('first-run screen with a download error', async ({ page }) => {
      await page.route('**/snapshot.bin.gz', (route) => route.abort('failed'));
      await openApp(page);
      await expect(page.getByRole('alert')).toBeVisible();
      await check(page);
    });

    test.describe('without the map', () => {
      // Without the service worker the map's files come over the network, as on a first visit.
      test.use({ serviceWorkers: 'block' });

      test('the message about the map, with its Retry', async ({ page, context }) => {
        await context.route(/\/maplibre-gl-[\w-]+\.(m?js|css)$/, (route) => route.abort('failed'));
        await openApp(page);
        await expect(page.locator('.map__status button')).toBeVisible();
        await check(page);
      });
    });

    test('a sheet that says why there is no data', async ({ page }) => {
      await page.route('**/snapshot.bin.gz', (route) => route.abort('failed'));
      await openApp(page);
      await expect(page.getByRole('alert')).toBeVisible();
      await openScreen(page, 'Visible assets');
      await expect(page.getByRole('dialog').getByRole('button', { name: 'Retry' })).toBeVisible();
      await check(page);
    });

    test('status card with a milepost, assets and the research footer', async ({
      page,
      context,
    }) => {
      await openAndInstall(page);
      await moveTo(context, PLACES.chain);
      await expect(card(page).locator('.card__mp')).toHaveText('MP 11.91');
      await check(page);
    });

    test('status card with an unverified milepost', async ({ page, context }) => {
      await openAndInstall(page);
      await moveTo(context, PLACES.secondProvince);
      await expect(card(page).locator('.badge--unverified')).toBeVisible();
      await check(page);
    });

    test('status card, historical (stale)', async ({ page, context }) => {
      await page.clock.install();
      await openAndInstall(page);
      await moveTo(context, PLACES.chain);
      await expect(card(page).locator('.card__mp')).toBeVisible();
      await page.clock.fastForward(16_000);
      await expect(card(page)).toHaveClass(/card--historical/);
      await check(page);
    });

    test('status card without permission', async ({ page, context }) => {
      await context.clearPermissions();
      await openAndInstall(page);
      await expect(headline(page)).toHaveText('Location permission is off');
      await check(page);
    });

    test('route chooser', async ({ page }) => {
      await openAndInstall(page);
      await moveTo(page.context(), PLACES.diamond);
      await expect(page.locator('section.chooser')).toBeVisible();
      await check(page);
    });

    // Seen first at the border there is no earlier match, so two routes are offered.
    test.describe('starting at the border', () => {
      test.use({ geolocation: PLACES.border });

      test('route chooser with two routes, then locked, then in conflict', async ({
        page,
        stay,
      }) => {
        await stay(PLACES.border); // one check took 10 s in WebKit on GitHub's Mac
        await openAndInstall(page);
        await expect(page.locator('section.chooser li')).toHaveCount(2);
        await check(page);
        await page.getByRole('button', { name: /^Choose this route: Border East,/ }).click();
        await expect(page.locator('.chip--locked')).toBeVisible();
        await check(page);
        await stay(PLACES.chain);
        await expect(headline(page)).toHaveText('Your chosen route does not fit this fix');
        await check(page);
      });
    });

    test('settings', async ({ page }) => {
      await openAndInstall(page);
      await openScreen(page, 'Settings');
      await expect(page.getByRole('heading', { level: 2, name: 'Settings' })).toBeVisible();
      await check(page);
    });

    test('settings with the notice about roads and places open', async ({ page }) => {
      await openAndInstall(page);
      await openScreen(page, 'Settings');
      await page.getByRole('button', { name: 'Turn on roads and places' }).click();
      await expect(page.getByRole('alertdialog')).toBeVisible();
      await check(page);
    });

    test('about', async ({ page }) => {
      await openAndInstall(page);
      await openScreen(page, 'About');
      await expect(page.getByRole('heading', { level: 3, name: 'About CANTRE' })).toBeVisible();
      await check(page);
    });

    test('about before any data is installed', async ({ page }) => {
      await openApp(page);
      await openScreen(page, 'About');
      await expect(page.getByRole('heading', { level: 3, name: 'About CANTRE' })).toBeVisible();
      await check(page);
    });

    test('offline data', async ({ page }) => {
      await openAndInstall(page);
      await openScreen(page, 'Offline data');
      await expect(page.getByRole('heading', { level: 3, name: 'Offline data' })).toBeVisible();
      await check(page);
    });

    test('find a location with a result, and the open map', async ({ page }) => {
      await openAndInstall(page);
      await openScreen(page, 'Find a location');
      const find = page.locator('section.find');
      const query = find.getByRole('searchbox', { name: 'Search subdivisions or coordinates' });
      await query.fill('Alpha');
      await expect(find.locator('.find__options button')).toHaveCount(1);
      await check(page);
      await query.fill('Alpha 12');
      await expect(find.locator('.find__result li')).toHaveCount(1);
      await find.getByRole('button', { name: 'Show on map' }).click();
      await expect(page.locator('.map__canvas canvas')).toBeVisible();
      await check(page);
    });

    test('French text', async ({ page, stay }) => {
      await stay(PLACES.chain);
      await openAndInstall(page);
      await expect(headline(page)).toHaveText('Matched to a track');
      await openScreen(page, 'Settings');
      await page.getByRole('radio', { name: 'Français' }).check();
      await check(page);
      await details(page);
      await expect(headline(page)).toHaveText('Associé à une voie');
      await check(page);
    });
  });
}

/** CSS pixels of one colour in a part of the page. */
async function painted(
  page: Page,
  context: BrowserContext,
  clip: { x: number; y: number; width: number; height: number },
  rgb: readonly [number, number, number],
): Promise<number> {
  const shot = await page.screenshot({ clip, scale: 'css' });
  return countColour(context, shot, rgb, 24);
}

/** How well two colours can be told apart, 1 to 21 (WCAG 2.2, "contrast ratio"). */
function contrast(...colours: readonly (readonly number[])[]): number {
  const [light = 0, dark = 0] = colours
    .map((rgb) => {
      const [r = 0, g = 0, b = 0] = rgb.map((value) => {
        const share = value / 255;
        return share <= 0.04045 ? share / 12.92 : ((share + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    })
    .sort((a, b) => b - a);
  return (light + 0.05) / (dark + 0.05);
}

const PALE = [0xf8, 0xf4, 0xf0] as const;
/** Turns on roads and places in the pale colour of the real ones, which no theme changes. */
async function paleRoads(page: Page, traffic: { basemapConsented: boolean }): Promise<void> {
  traffic.basemapConsented = true;
  const paint = { 'background-color': '#f8f4f0' };
  const layers = [{ id: 'bg', type: 'background', paint }];
  await page.route(`**://${BASEMAP_HOST}/**`, (route) =>
    route.fulfill({ json: { version: 8, sources: {}, layers } }),
  );
  await page.addInitScript(() => {
    localStorage.setItem('cantre.settings.v1', JSON.stringify({ basemap: true }));
  });
}

test.describe('what a user has to see', () => {
  test.use({ answersRequests: true });

  test('the keyboard focus shows on the map and on its zoom buttons', async ({
    page,
    context,
    browserName,
    stay,
  }) => {
    // The accent colour of the light theme is the colour of the GPS dot.
    const accent = GPS_RGB;
    await stay(PLACES.chain);
    await openApp(page);
    await settled(page);
    const edge = { x: 0, y: 200, width: 8, height: 100 };
    expect(await painted(page, context, edge, accent)).toBe(0);
    await page.keyboard.press(nextControl(browserName)); // the first stop is the map
    await expect(page.locator('.map__canvas canvas')).toBeFocused();
    expect(await painted(page, context, edge, accent)).toBeGreaterThan(200);
    for (const name of ['Zoom in', 'Zoom out']) {
      const button = page.getByRole('button', { name, exact: true });
      const box = await button.boundingBox();
      if (!box) throw new Error('no button');
      expect(await painted(page, context, box, accent), name).toBe(0);
      await page.keyboard.press(nextControl(browserName));
      await expect(button).toBeFocused();
      // A ring all round: 3 px wide on four sides of about 40 px.
      expect(await painted(page, context, box, accent), name).toBeGreaterThan(300);
      await expect(button).toHaveCSS('box-shadow', 'none'); // not the map library's own glow as well
    }
  });

  test('the focus stands out in the dark theme, where roads and places stay pale', async ({
    page,
    context,
    traffic,
    stay,
  }) => {
    const dark = [0x19, 0x25, 0x2c] as const;
    await paleRoads(page, traffic);
    await page.emulateMedia({ colorScheme: 'dark' });
    await stay(PLACES.chain);
    await openApp(page);
    await settled(page);
    const free = { x: 20, y: 200, width: 100, height: 60 };
    await expect.poll(() => painted(page, context, free, PALE)).toBeGreaterThan(1000);
    // The zoom buttons are white: a dark blue ring. The others lie on the map itself: their light
    // ring has a dark band on both sides.
    for (const [selector, rgb] of [
      ['.maplibregl-ctrl-zoom-in', GPS_RGB],
      ['.layer-button', dark],
      ['.hud-controls .hud-icon', dark],
      ['.hud-recenter', dark],
    ] as const) {
      const button = page.locator(selector);
      const box = await button.boundingBox();
      if (!box) throw new Error('no button');
      const { x, y, width, height } = box;
      const around = { x: x - 7, y: y - 7, width: width + 14, height: height + 14 };
      const before = await painted(page, context, around, rgb);
      await button.focus();
      const after = await painted(page, context, around, rgb);
      expect(after - before, selector).toBeGreaterThan(300);
    }
  });

  test('the company list grows with the text and is easy to tap', async ({ page }) => {
    await openApp(page);
    await expect(page.locator('.hud-route')).toBeEnabled();
    await page.getByRole('button', { name: /^Layers/ }).click();
    const list = page.getByRole('combobox');
    const height = async (): Promise<number> => (await list.boundingBox())?.height ?? 0;
    expect(await height()).toBeGreaterThanOrEqual(44);
    await page.evaluate(() => {
      document.documentElement.style.fontSize = '200%';
    });
    expect(await height()).toBeGreaterThanOrEqual(80);
  });

  test('the company list keeps an arrow, also in high-contrast mode', async ({ page }) => {
    await openApp(page);
    await expect(page.locator('.hud-route')).toBeEnabled();
    await page.getByRole('button', { name: /^Layers/ }).click();
    const list = page.getByRole('combobox');
    // The page draws the arrow itself, but not where the browser would leave it out.
    await expect(list).toHaveCSS('appearance', 'none');
    await expect(list).toHaveCSS('background-image', /gradient/);
    if (/iphone|safari/.test(test.info().project.name)) return; // Safari has no forced colours
    await page.emulateMedia({ forcedColors: 'active' });
    await expect(list).toHaveCSS('appearance', 'auto');
  });

  for (const colorScheme of ['light', 'dark'] as const) {
    test(`the focus on the map shows over pale roads in a ${colorScheme} high-contrast theme`, async ({
      page,
      context,
      traffic,
    }) => {
      test.skip(/iphone|safari/.test(test.info().project.name), 'Safari has no forced colours');
      await paleRoads(page, traffic);
      await page.emulateMedia({ forcedColors: 'active', colorScheme });
      await openApp(page);
      const edge = { x: 0, y: 200, width: 12, height: 100 };
      await expect.poll(() => painted(page, context, edge, PALE)).toBeGreaterThan(1000);
      await page.locator('.map__canvas canvas').focus();
      // The theme gives the colours: a ring, and below and inside it a band that sets it off from
      // any map. The colour of the ring can let the one below it through.
      const [above = [], band = []] = await page.locator('.map__canvas').evaluate((map) => {
        const { outlineColor, borderLeftColor } = getComputedStyle(map, '::after');
        return [outlineColor, borderLeftColor].map((c) => (c.match(/[\d.]+/g) ?? []).map(Number));
      });
      const [, , , cover = 1] = above;
      const ring = band.map((below, i) =>
        Math.round(cover * (above[i] ?? 0) + (1 - cover) * below),
      );
      for (const [r = 0, g = 0, b = 0] of [ring, band])
        expect(await painted(page, context, edge, [r, g, b])).toBeGreaterThan(200);
      expect(contrast(ring, band)).toBeGreaterThan(3);
    });
  }

  test('the lit button shows in high-contrast mode', async ({ page, context, stay }) => {
    test.skip(/iphone|safari/.test(test.info().project.name), 'Safari has no forced colours');
    // The phone need not support it: this is about how the button looks when it is on.
    await page.addInitScript(() => {
      const lock = Object.assign(new EventTarget(), { release: () => Promise.resolve() });
      const request = () => Promise.resolve(lock);
      Object.defineProperty(navigator, 'wakeLock', { value: { request } });
    });
    await page.emulateMedia({ forcedColors: 'active' });
    await stay(PLACES.chain);
    await openApp(page);
    await settled(page);
    const wake = page.getByRole('button', { name: 'Keep screen awake', exact: true });
    const box = await wake.boundingBox();
    if (!box) throw new Error('no button');
    const inside = { x: box.x + 9, y: box.y + 9, width: 26, height: 26 };
    const [r = 0, g = 0, b = 0] = await wake.evaluate((button) =>
      (getComputedStyle(button).backgroundColor.match(/\d+/g) ?? []).map(Number),
    );
    const unlit = await painted(page, context, inside, [r, g, b]);
    expect(unlit).toBeGreaterThan(400);
    await wake.press('Enter');
    await expect(wake).toHaveAttribute('aria-pressed', 'true');
    expect(await painted(page, context, inside, [r, g, b])).toBeLessThan(unlit / 2);
    // The colour of the ring is the one of the lit button itself, so here it takes the icon's.
    const [icon, ring] = await wake.evaluate((button) => {
      const { color, outlineColor } = getComputedStyle(button);
      return [color, outlineColor];
    });
    expect(ring).toBe(icon);
  });

  for (const colorScheme of ['light', 'dark'] as const) {
    test(`the focus shows on the buttons over the map in a ${colorScheme} high-contrast theme`, async ({
      page,
      context,
      stay,
    }) => {
      test.skip(/iphone|safari/.test(test.info().project.name), 'Safari has no forced colours');
      await page.emulateMedia({ forcedColors: 'active', colorScheme });
      await stay(PLACES.chain);
      await openApp(page);
      await settled(page);
      // The map keeps its pale colours, on which the light ring of a dark theme is hard to see.
      for (const selector of ['.layer-button', '.hud-controls .hud-icon', '.hud-recenter']) {
        const button = page.locator(selector);
        const box = await button.boundingBox();
        if (!box) throw new Error('no button');
        const [r = 0, g = 0, b = 0] = await button.evaluate((el) =>
          (getComputedStyle(el).backgroundColor.match(/\d+/g) ?? []).map(Number),
        );
        const before = await painted(page, context, box, [r, g, b]);
        await button.focus();
        const after = await painted(page, context, box, [r, g, b]);
        expect(before - after, selector).toBeGreaterThan(200); // 3 px all round, inside the button
      }
    });
  }

  test('the legend keeps its colours in high-contrast mode', async ({ page, context }) => {
    test.skip(/iphone|safari/.test(test.info().project.name), 'Safari has no forced colours');
    await page.emulateMedia({ forcedColors: 'active' });
    await openApp(page);
    await expect(page.locator('.hud-route')).toBeEnabled();
    await page.getByRole('button', { name: /^Layers/ }).click();
    await page.locator('.company-legend summary').click();
    const swatches = page.locator('.company-legend .company-swatch');
    for (const swatch of [swatches.first(), swatches.last()]) {
      await swatch.scrollIntoViewIfNeeded();
      const hex = await swatch.evaluate((el) =>
        getComputedStyle(el).getPropertyValue('--company-light').trim(),
      );
      const [r = 0, g = 0, b = 0] = [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16));
      expect(await countColour(context, await swatch.screenshot(), [r, g, b], 24)).toBeGreaterThan(
        30,
      );
    }
  });
});

test.describe('what a screen reader hears', () => {
  const spoken = (page: Page) => page.locator('.spoken');

  test('the counter: the line, its milepost and the distance', async ({ page, context }) => {
    await openApp(page);
    // Text that changes is read out only in a live region. The messages of the map are in one too.
    await expect(spoken(page)).toHaveAttribute('aria-live', 'polite');
    await expect(page.locator('.map-notices')).toHaveRole('status');
    await expect(spoken(page)).toHaveText(
      /^Alpha, MP 11\.9\d{2}, \d+ ft from this line\. Unverified reference points\.$|^Alpha, MP 11\.9\d{2}, \d+ ft from this line\.$/,
    );
    await expect(page.locator('.hud-reading')).toHaveAccessibleName(
      /^MP 11\.9\d{2} .+ Position details$/,
    );
    await expect(page.locator('.hud-route')).toHaveAccessibleName(/^Alpha .*Auto Choose route$/);
    await moveTo(context, PLACES.secondProvince);
    await expect(spoken(page)).toHaveText(/^\S.*, MP 201\.0\d{2}, /, { timeout: 15_000 });
  });

  test('no old distance is left for those who browse the page', async ({ page, context }) => {
    await page.clock.install();
    await openApp(page);
    await expect(spoken(page)).toContainText('from this line');
    // The jump leaves a position 4 of its 15 s, so it needs a fresh one. A step of 7 m is not said.
    const shown = page.locator('.hud-mp');
    const before = await shown.innerText();
    await moveTo(context, { ...PLACES.chain, longitude: PLACES.chain.longitude + 0.0001 });
    await expect(shown).not.toHaveText(before);
    await page.clock.fastForward(11_000);
    await expect(spoken(page)).toHaveText('');
    await expect(page.locator('#position-summary')).toContainText('from this line');
    // The next change is said all the same.
    await moveTo(context, PLACES.secondProvince);
    await expect(spoken(page)).toContainText('MP 201.0');
  });

  test('that a reading is only a reference, with the reason', async ({ page, context }) => {
    await context.setGeolocation({ ...PLACES.chain, latitude: PLACES.chain.latitude - 0.029 });
    await openApp(page);
    await expect(spoken(page)).toHaveText(
      /^Alpha, Reference MP 11\.9\d{2}, 2\.0\d mi from this line\. No close track match\. Reference only\./,
    );
  });

  test('an uncertain route', async ({ page, context }) => {
    await context.setGeolocation(PLACES.diamond);
    await openApp(page);
    await expect(spoken(page)).toContainText('Route uncertain. Choose route.');
    await expect(spoken(page)).toContainText('Reference MP');
  });

  test('a blocked location, and what to do', async ({ page, context }) => {
    await context.clearPermissions();
    await openApp(page);
    await expect(spoken(page)).toHaveText(
      'Location off. Allow location for this site in your browser or phone settings. You can still browse the map.',
    );
  });

  test('a lost signal, with the last known milepost', async ({ page }) => {
    await page.clock.install();
    await openApp(page);
    await expect(spoken(page)).toContainText('Alpha, MP');
    await page.clock.fastForward(16_000);
    await expect(spoken(page)).toHaveText(
      'GPS signal lost. Last known: Alpha MP 11.91 (historical).',
    );
  });

  test('the counter in another language or other units, as soon as they are chosen', async ({
    page,
  }) => {
    await openApp(page);
    await expect(spoken(page)).toHaveText(/^Alpha, MP 11\.9\d{2}, \d+ ft from this line\./);
    await openScreen(page, 'Settings');
    await page.getByRole('radio', { name: 'Kilometres' }).check();
    await expect(spoken(page)).toHaveText(/^Alpha, MP 11\.9\d{2}, \d+ m from this line\./);
    await page.getByRole('radio', { name: 'Français' }).check();
    await expect(spoken(page)).toHaveText(/^Alpha, PM 11,9\d{2}, À \d+ m de cette ligne\./);
  });

  test('how many results a search has', async ({ page }) => {
    await openApp(page);
    await expect(page.locator('.hud-route')).toBeEnabled();
    await page.getByRole('button', { name: 'Find subdivision or milepost' }).click();
    await page.getByRole('searchbox').fill('Theta');
    await expect(page.locator('.find > [role=status]')).toHaveText('Results: 2');
    await closeSheet(page);
    await page.locator('.hud-route').click();
    await page.getByRole('searchbox').fill('Theta');
    const found = page.locator('.mainline-chooser > [role=status]');
    await expect(found).toHaveText('Results: 2');
    await page.getByRole('searchbox').fill('nowhere');
    await expect(found).toHaveText('No mainline subdivisions match your search.');
  });

  test('in French', async ({ page, context }) => {
    await page.addInitScript(() => {
      localStorage.setItem('cantre.settings.v1', JSON.stringify({ basemap: false, lang: 'fr' }));
    });
    await context.setGeolocation(PLACES.diamond);
    await openApp(page);
    await expect(spoken(page)).toContainText('PM de référence');
    await expect(spoken(page)).toContainText('Itinéraire incertain. Choisir un itinéraire.');
  });
});

test.describe('keyboard', () => {
  test('the keyboard goes through the main screen in the order in which it is read', async ({
    page,
    browserName,
  }) => {
    await openApp(page);
    await expect(page.locator('.hud-mp')).toHaveText(/11\.9\d{2}/);
    await expect(page.locator('.map__status')).toHaveCount(0);
    const stops: string[] = [];
    for (;;) {
      await page.keyboard.press(nextControl(browserName));
      const stop = await page.evaluate(() => {
        const el = document.activeElement;
        return el === null || el === document.body
          ? ''
          : (el.getAttribute('aria-label') ?? el.textContent.trim());
      });
      if (stop === '' || stops.length > 20) break;
      stops.push(stop);
    }
    expect(stops).toEqual([
      'Map',
      'Zoom in',
      'Zoom out',
      expect.stringMatching(/Open Government Licence – Canada$/),
      'Menu',
      'Find subdivision or milepost',
      'Layers',
      'Keep screen awake',
      'Show roads and places',
      'My location',
      expect.stringMatching(/^Alpha/),
      expect.stringMatching(/^MP/),
    ]);
  });

  test('the keyboard reaches every control of Position details, and a choice works', async ({
    page,
    context,
    browserName,
  }) => {
    await openAndInstall(page);
    await moveTo(context, PLACES.diamond);
    await expect(page.locator('section.chooser')).toBeVisible();
    const stops = new Set<string>();
    for (let i = 0; i < 40; i += 1) {
      await page.keyboard.press(nextControl(browserName));
      stops.add(
        await page.evaluate(() => {
          const el = document.activeElement;
          return el === null ? '' : `${el.tagName}:${el.textContent.trim().slice(0, 30)}`;
        }),
      );
    }
    expect([...stops].some((s) => s.includes('Choose this route'))).toBe(true);
    expect([...stops].some((s) => s.includes('×'))).toBe(true);
    expect(
      await page.evaluate(() => document.querySelector('dialog')?.contains(document.activeElement)),
    ).toBe(true);
    // And a choice made from the keyboard works.
    await page.getByRole('button', { name: /^Choose this route: Alpha,/ }).focus();
    await page.keyboard.press('Enter');
    await expect(card(page).locator('.chip--locked')).toBeVisible();
  });
});
