import type { Page } from '@playwright/test';
import type { Place } from './helpers';
import { BASEMAP_HOST, PLACES, closeSheet, expect, moveTo, openApp, test } from './helpers';

/**
 * The counter in windows that are too short for all of it, and with large text. A warning that
 * says whose milepost this is must never be the part that is cut off, no button may lie under
 * another one, and the position dot in the middle of the map stays free.
 */

test.use({ answersRequests: true });

type Size = readonly [width: number, height: number];
/** Phones, with the space that the browser's own bars leave. */
const UPRIGHT: readonly Size[] = [
  [320, 568],
  [360, 560],
  [375, 553],
  [390, 664],
  [390, 844],
];
const SIDEWAYS: readonly Size[] = [
  [568, 320],
  [640, 290],
  [667, 331],
  [800, 280],
  [844, 340],
  [844, 390],
];
const EVERY: readonly Size[] = [...UPRIGHT, ...SIDEWAYS];
/** A 4-inch phone inside the browser's bars. The last line of the card may need a scroll. */
const SMALLEST: Size = [320, 480];
/** Low windows on a computer. The map has free space beside the column with the counter. */
const WIDE: readonly Size[] = [
  [560, 520],
  [640, 501],
  [1024, 600],
];
/** A 1280 x 1024 screen at 400 % and 300 % browser zoom, 1440 x 960 at 300 %, a phone at 200 %. */
const ZOOMED: readonly Size[] = [
  [320, 256],
  [427, 320],
  [480, 320],
  [206, 366],
];

/** The height of the map's picture, when it is not that of its frame. It is late by 50 ms at most,
 *  except while the browser has taken the page's graphics memory away: then it keeps its height. */
const wrongPicture = (page: Page): Promise<string | null> =>
  page.evaluate(() => {
    const canvas = document.querySelector<HTMLCanvasElement>('.map__canvas canvas');
    const frame = canvas?.closest('.map__canvas');
    if (!canvas || !frame || canvas.getContext('webgl2')?.isContextLost()) return null;
    if (canvas.clientHeight === frame.clientHeight) return null;
    return `${String(canvas.clientHeight)} px in a frame of ${String(frame.clientHeight)} px`;
  });

/** Use this window and this text size (percent of the browser's default), and let it settle.
 *  With a new fix: the mocked one keeps its time, and the reading goes after 15 s. `null` sends
 *  none. */
async function resize(
  page: Page,
  [width, height]: Size,
  text = 100,
  place: Place | null = PLACES.unclear,
): Promise<void> {
  await page.setViewportSize({ width, height });
  if (place !== null) await moveTo(page.context(), place);
  await page.evaluate(async (percent) => {
    document.documentElement.style.fontSize = `${String(percent)}%`;
    for (let frame = 0; frame < 3; frame += 1)
      await new Promise((resolve) => requestAnimationFrame(resolve));
  }, text);
  await expect.poll(() => wrongPicture(page), 'the picture of the map').toBeNull();
}

/** How much of each of these parts of the card can be seen, 0 to 1: of its height or its width,
 *  whichever is less. */
const visible = <Part extends string>(
  page: Page,
  parts: readonly Part[],
): Promise<Record<Part, number>> =>
  page.evaluate((parts) => {
    const frame = document.querySelector('.rail-hud__body')?.getBoundingClientRect();
    const share = (selector: string): number => {
      const box = document.querySelector(selector)?.getBoundingClientRect();
      if (!frame || !box?.height) return 0;
      const height = Math.min(box.bottom, frame.bottom) - Math.max(box.top, frame.top);
      const width = Math.min(box.right, frame.right) - Math.max(box.left, frame.left);
      const least = Math.min(height / box.height, width / box.width);
      return Math.max(0, Math.round(100 * least) / 100);
    };
    return Object.fromEntries(parts.map((part) => [part, share(part)]));
  }, parts) as Promise<Record<Part, number>>;

/** Parts that reach over the side of the counter. Nothing shows that it could be moved sideways,
 * so a milepost would only look shorter. */
const overTheSide = (page: Page): Promise<string[]> =>
  page.evaluate(() => {
    const body = document.querySelector('.rail-hud__body');
    if (!body || body.scrollWidth <= body.clientWidth + 1) return [];
    const { right } = body.getBoundingClientRect();
    return [...body.querySelectorAll('*')]
      .filter((part) => !part.closest('.visually-hidden'))
      .filter((part) => part.getBoundingClientRect().right > right)
      .map((part) => `${part.className} reaches over the side`);
  });

/** Buttons that something else covers or whose label does not fit, and whatever lies over the
 * middle of the map. */
const covered = (page: Page): Promise<string[]> =>
  page.evaluate(() => {
    const found: string[] = [];
    for (const button of document.querySelectorAll(
      '.map-tools button, .hud-controls button, .maplibregl-ctrl-group button',
    )) {
      if (!button.checkVisibility({ visibilityProperty: true })) continue;
      const { x, y, width, height } = button.getBoundingClientRect();
      if (!button.contains(document.elementFromPoint(x + width / 2, y + height / 2)))
        found.push(button.className);
      // The words in the round buttons do not touch the rim. The others may be off by a rounding.
      const room = button.closest('.hud-controls') ? 4 : -1;
      const fits = [...button.children].every((part) => {
        const { left, right, top, bottom, width: wide } = part.getBoundingClientRect();
        if (wide <= 1) return true; // hidden, or for a screen reader only
        return (
          left > x + room && right < x + width - room && top > y - 1 && bottom < y + height + 1
        );
      });
      if (!fits) found.push(`${button.className} is too small for its label`);
    }
    const middle = document.elementFromPoint(innerWidth / 2, innerHeight / 2);
    if (!middle?.closest('.map__canvas')) found.push(`the middle, by ${middle?.className ?? ''}`);
    if (document.documentElement.scrollWidth > innerWidth) found.push('scrolls sideways');
    return found;
  });

/** The message about the map: whether something covers it, its button or the milepost. */
const messageProblems = (page: Page, whole: boolean): Promise<string[]> =>
  page.evaluate((whole) => {
    const box = document.querySelector('.map__status');
    const button = box?.querySelector('button');
    if (!box || !button) return ['no message'];
    const free = (part: Element, x: number, y: number): boolean =>
      part.contains(document.elementFromPoint(x, y));
    const found: string[] = [];
    const { left, right, top, bottom } = box.getBoundingClientRect();
    const middle = (left + right) / 2;
    if (!free(box, middle, top + 3) || !free(box, middle, bottom - 3)) found.push('is covered');
    if (whole && box.scrollHeight > box.clientHeight + 1) found.push('is cut off');
    button.scrollIntoView({ block: 'nearest' });
    const at = button.getBoundingClientRect();
    if (!free(button, at.x + at.width / 2, at.y + at.height / 2)) found.push('Retry is covered');
    const card = document.querySelector('.rail-hud');
    const reading = card?.querySelector('.hud-mp')?.getBoundingClientRect();
    const seen = card?.querySelector('.rail-hud__body')?.getBoundingClientRect();
    if (card && reading && seen && reading.bottom <= seen.bottom && reading.top >= seen.top)
      if (!free(card, reading.x + reading.width / 2, reading.y + reading.height / 2))
        found.push('lies over the milepost');
    return found;
  }, whole);

/** Controls that cannot be brought into view, or that something else then covers. */
const unreachable = (page: Page): Promise<string[]> =>
  page.evaluate(() =>
    [
      ...document.querySelectorAll(
        '.map-tools button, .map__status button, .hud-controls button, .maplibregl-ctrl-group button, .hud-reading, .hud-route',
      ),
    ]
      .filter((button) => button.checkVisibility({ visibilityProperty: true }))
      .filter((button) => {
        button.scrollIntoView({ block: 'center' });
        const { x, y, width, height } = button.getBoundingClientRect();
        return !button.contains(document.elementFromPoint(x + width / 2, y + height / 2));
      })
      .map((button) => button.className || button.textContent),
  );

/** Parts that hold more than they show and that a finger cannot scroll. The hidden texts count
 *  too: for a screen reader the browser would scroll the whole app, and nobody could scroll it
 *  back. A map without graphics memory does not count (`wrongPicture`). */
const cutOff = (page: Page): Promise<string[]> =>
  page.evaluate(() => {
    const canvas = document.querySelector<HTMLCanvasElement>('.map__canvas canvas');
    const still = canvas?.getContext('webgl2')?.isContextLost() && canvas.closest('.map__canvas');
    return [...document.querySelectorAll('body, body *')]
      .filter((part) => part !== still && part.checkVisibility({ visibilityProperty: true }))
      .filter((part) => part.clientHeight > 1 && part.scrollHeight > part.clientHeight + 1)
      .filter((part) => ['hidden', 'clip'].includes(getComputedStyle(part).overflowY))
      .map((part) => `${part.className} cuts off ${String(part.scrollHeight - part.clientHeight)}`);
  });

/** Zoom buttons that something touches or that are too low for a finger, and zoom buttons that are
 *  missing although there is room for them. */
const zoomProblems = (page: Page): Promise<string[]> =>
  page.evaluate(() => {
    const shown = (selector: string): Element[] =>
      [...document.querySelectorAll(selector)].filter((part) =>
        part.checkVisibility({ visibilityProperty: true }),
      );
    const buttons = shown('.maplibregl-ctrl-group button');
    if (buttons.length === 0) {
      const above = document.querySelector('.hud-filter-label')?.getBoundingClientRect();
      const below = document.querySelector('.hud-recenter')?.getBoundingClientRect();
      const room = above && below ? below.top - above.bottom : 0;
      return room > 80 ? [`none, with ${String(Math.round(room))} px of room`] : [];
    }
    return buttons.flatMap((button) => {
      const a = button.getBoundingClientRect();
      const found = shown(
        '.search-bar, .layer-button, .hud-filter-label, .map__status, .hud-controls button, .rail-hud',
      )
        .filter((part) => {
          const b = part.getBoundingClientRect();
          return b.right > a.left && b.left < a.right && b.bottom > a.top && b.top < a.bottom;
        })
        .map((part) => `${part.className} touches ${button.className}`);
      if (a.height < 30) found.push(`${button.className} is only ${String(a.height)} px high`);
      return found;
    });
  });

/** The windows where the name of the chosen company lies on words of this part that can be seen. */
async function underName(page: Page, part: string, place: Place): Promise<string[]> {
  await expect(page.locator('.hud-filter-label')).toHaveText('CN · Canadian National');
  const wrong: string[] = [];
  for (const text of [100, 200]) {
    for (const size of EVERY) {
      await resize(page, size, text, place);
      await expect(page.locator(part)).toBeVisible();
      const covered = await page.evaluate((part) => {
        const words = document.querySelector(part);
        const name = document.querySelector('.hud-filter-label')?.getBoundingClientRect();
        if (!words || !name) return true;
        const frame = (words.closest('.rail-hud__body') ?? document.body).getBoundingClientRect();
        const range = document.createRange();
        range.selectNodeContents(words);
        return [...range.getClientRects()].some(
          ({ left, right, top, bottom }) =>
            Math.min(right, name.right) - Math.max(left, name.left) > 1 &&
            Math.min(bottom, name.bottom, frame.bottom) - Math.max(top, name.top, frame.top) > 1,
        );
      }, part);
      if (covered) wrong.push(`${size.join('x')} at ${String(text)} %`);
    }
  }
  return wrong;
}

const READING = ['.hud-warning', '.route-name', '.hud-mp', '.hud-exploring'] as const;

for (const lang of ['en', 'fr'] as const) {
  test.describe(`the counter with a warning in two parts, ${lang}`, () => {
    test.beforeEach(async ({ page, context }) => {
      await context.addInitScript((lang) => {
        localStorage.setItem('cantre.settings.v1', JSON.stringify({ basemap: false, lang }));
      }, lang);
      await context.setGeolocation(PLACES.unclear);
      await openApp(page);
      await expect(page.locator('.hud-warning')).toContainText(' · Epsilon (');
      await expect(page.locator('.map__canvas canvas')).toBeVisible();
      await expect(page.locator('.map__status')).toHaveCount(0);
    });

    test('is complete on every phone, upright and sideways', async ({ page }) => {
      const wrong: Record<string, unknown> = {};
      for (const size of [...EVERY, SMALLEST]) {
        await resize(page, size);
        const parts = READING.slice(0, size === SMALLEST ? 3 : 4);
        const shown = Object.entries(await visible(page, parts)).filter(([, part]) => part < 1);
        const problems = [...shown.map((part) => part.join(' ')), ...(await covered(page))];
        if (problems.length > 0) wrong[size.join('x')] = problems;
      }
      expect(wrong).toEqual({});
    });

    test('never shows the milepost without the warning, also with large text', async ({ page }) => {
      const wrong: Record<string, unknown> = {};
      for (const text of [125, 150, 200]) {
        for (const size of [...EVERY, SMALLEST]) {
          await resize(page, size, text);
          const shown = await visible(page, READING);
          const problems = await covered(page);
          // At 200 % the smaller phones have room for about three quarters of the warning.
          if (size !== SMALLEST && shown['.hud-warning'] < (shown['.hud-mp'] > 0 ? 1 : 0.75))
            problems.push(JSON.stringify(shown));
          problems.push(...(await cutOff(page)));
          if (problems.length > 0) wrong[`${size.join('x')} at ${String(text)} %`] = problems;
        }
      }
      expect(wrong).toEqual({});
      // A tall phone has room for the milepost too. (At 390 px that depends on the font.)
      await resize(page, [412, 915], 200);
      expect(await visible(page, ['.hud-warning', '.route-name', '.hud-mp'])).toEqual({
        '.hud-warning': 1,
        '.route-name': 1,
        '.hud-mp': 1,
      });
    });

    test('brings a new warning into view in a card that was scrolled', async ({
      page,
      context,
    }) => {
      await moveTo(context, PLACES.chain);
      await expect(page.locator('.hud-warning')).toHaveCount(0);
      await page.setViewportSize({ width: 568, height: 320 });
      await page.evaluate(() => {
        document.documentElement.style.fontSize = '150%';
      });
      const scrolled = () =>
        page.locator('.rail-hud__body').evaluate((body) => {
          body.scrollTop = 1000;
          return body.scrollTop;
        });
      await expect.poll(scrolled).toBeGreaterThan(20);
      const inView = async () => (await visible(page, ['.hud-warning']))['.hud-warning'];
      await moveTo(context, PLACES.unclear);
      await expect(page.locator('.hud-warning')).toHaveCount(1);
      await expect.poll(inView).toBe(1);

      // So does one that takes the place of another.
      const first = await page.locator('.hud-warning').innerText();
      await expect.poll(scrolled).toBeGreaterThan(20);
      await moveTo(context, PLACES.diamond);
      await expect(page.locator('.hud-warning')).not.toHaveText(first);
      await expect.poll(inView).toBe(1);
    });

    test('keeps the warning while the user explores the map', async ({ page }) => {
      await page.locator('.map__canvas canvas').press('ArrowUp');
      await expect(page.locator('.is-exploring')).toHaveCount(1);
      const wrong: Record<string, unknown> = {};
      for (const size of EVERY) {
        await resize(page, size);
        const shown = await visible(page, ['.hud-warning', '.hud-mp']);
        if (Object.values(shown).some((part) => part < 1)) wrong[size.join('x')] = shown;
      }
      expect(wrong).toEqual({});
    });
  });

  test(`the first download, and its failure with the button, are in view, ${lang}`, async ({
    page,
    context,
  }) => {
    await context.addInitScript((lang) => {
      localStorage.setItem('cantre.settings.v1', JSON.stringify({ basemap: false, lang }));
    }, lang);
    let fail = (): void => undefined;
    const failed = new Promise<void>((resolve) => {
      fail = resolve;
    });
    await page.route('**/snapshot.bin.gz', async (route) => {
      await failed;
      await route.abort();
    });
    await openApp(page);
    const wrong: Record<string, unknown> = {};
    const look = async (state: string, parts: readonly string[]): Promise<void> => {
      for (const size of EVERY) {
        await resize(page, size);
        const shown = await visible(page, parts);
        if (Object.values(shown).some((part) => part < 1))
          wrong[`${state} ${size.join('x')}`] = shown;
      }
    };
    await expect(page.locator('.hud-notice')).toBeVisible();
    await look('loading', ['.hud-notice']);
    fail();
    await expect(page.getByRole('alert')).toBeVisible();
    await look('failed', ['.hud-notice', '.hud-notice button']);
    expect(wrong).toEqual({});
  });

  test(`the credits of the map can be read on every phone, ${lang}`, async ({
    page,
    context,
    traffic,
  }) => {
    traffic.basemapConsented = true;
    await context.route(`**://${BASEMAP_HOST}/**`, (route) =>
      route.fulfill({ json: { version: 8, sources: {}, layers: [] } }),
    );
    // With roads and places the line is longest: it also names OpenStreetMap and OpenFreeMap.
    await context.addInitScript((lang) => {
      localStorage.setItem('cantre.settings.v1', JSON.stringify({ basemap: true, lang }));
    }, lang);
    await context.setGeolocation(PLACES.unclear);
    await openApp(page);
    await expect(page.locator('.hud-warning')).toContainText(' · Epsilon (');
    const credits = page.locator('.map__attribution');
    await expect(credits).toContainText('OpenStreetMap');
    const wrong: Record<string, unknown> = {};
    for (const size of [...EVERY, SMALLEST]) {
      await resize(page, size);
      const over = await credits.evaluate((line) => {
        const { top } = line.getBoundingClientRect();
        return [...document.querySelectorAll('.rail-hud, .hud-controls button')]
          .filter((part) => part.getBoundingClientRect().bottom > top + 0.5)
          .map((part) => part.className);
      });
      if (over.length > 0) wrong[size.join('x')] = over;
    }
    expect(wrong).toEqual({});
  });
}

test.describe('a part of the map that could not be loaded', () => {
  // Without the service worker the map's files come over the network, as on a first visit.
  test.use({ serviceWorkers: 'block', answersRequests: false });

  for (const [what, files] of [
    ['the map', /\/maplibre-gl-[\w-]+\.(m?js|css)$/],
    ['roads and places', `**://${BASEMAP_HOST}/**`],
  ] as const) {
    for (const lang of ['en', 'fr'] as const) {
      test(`${what}: the message lies free on every phone, ${lang}`, async ({
        page,
        context,
        traffic,
      }) => {
        const basemap = what !== 'the map';
        traffic.basemapConsented = basemap;
        await context.route(files, (route) => route.abort('failed'));
        await context.addInitScript((settings) => {
          localStorage.setItem('cantre.settings.v1', settings);
        }, JSON.stringify({ basemap, lang }));
        await context.setGeolocation(PLACES.unclear);
        await openApp(page);
        await expect(page.locator('.hud-warning')).toContainText(' · Epsilon (');
        await expect(page.locator('.map__status button')).toBeVisible();
        const wrong: Record<string, unknown> = {};
        for (const text of [100, 150, 200]) {
          for (const size of [...EVERY, SMALLEST]) {
            await resize(page, size, text);
            const problems = await messageProblems(page, text === 100 && size !== SMALLEST);
            if (text === 100 || size !== SMALLEST) problems.push(...(await covered(page)));
            problems.push(...(await cutOff(page)));
            if (problems.length > 0) wrong[`${size.join('x')} at ${String(text)} %`] = problems;
          }
        }
        for (const size of ZOOMED) {
          await resize(page, size);
          const problems = [...(await cutOff(page)), ...(await unreachable(page))];
          if (problems.length > 0) wrong[`${size.join('x')}, zoomed`] = problems;
        }
        expect(wrong).toEqual({});
      });
    }
  }

  for (const basemap of [true, false]) {
    for (const lang of ['en', 'fr'] as const) {
      test(`${basemap ? 'beside that message' : 'without one'} the zoom buttons lie free, also with large text, ${lang}`, async ({
        page,
        context,
        traffic,
      }) => {
        traffic.basemapConsented = basemap;
        await context.route(`**://${BASEMAP_HOST}/**`, (route) => route.abort('failed'));
        await context.addInitScript(
          (settings) => {
            localStorage.setItem('cantre.settings.v1', settings);
          },
          JSON.stringify({ basemap, lang, company: 'CN' }),
        );
        await openApp(page);
        await expect(page.locator('.map__canvas canvas')).toBeVisible();
        await expect(page.locator('.map__status button')).toHaveCount(basemap ? 1 : 0);
        const wrong: Record<string, unknown> = {};
        for (const text of [100, 125, 150, 200]) {
          for (const size of [...EVERY, SMALLEST, ...WIDE]) {
            await resize(page, size, text);
            const problems = await zoomProblems(page);
            const always = text === 100 || size[0] > 500;
            if (always && !(await page.locator('.maplibregl-ctrl-zoom-in').isVisible()))
              problems.push('none');
            if (problems.length > 0) wrong[`${size.join('x')} at ${String(text)} %`] = problems;
          }
        }
        expect(wrong).toEqual({});
      });
    }
  }

  for (const lang of ['en', 'fr'] as const) {
    test(`the name of the chosen company covers no word of the message, ${lang}`, async ({
      page,
      context,
    }) => {
      await context.route(/\/maplibre-gl-[\w-]+\.(m?js|css)$/, (route) => route.abort('failed'));
      await context.addInitScript(
        (settings) => {
          localStorage.setItem('cantre.settings.v1', settings);
        },
        JSON.stringify({ basemap: false, lang, company: 'CN' }),
      );
      await openApp(page);
      expect(await underName(page, '.map__status span', PLACES.chain)).toEqual([]);
    });
  }
});

for (const lang of ['en', 'fr'] as const) {
  test(`the name of the chosen company covers no word of a warning beside a panel, ${lang}`, async ({
    page,
    context,
  }) => {
    await context.addInitScript(
      (settings) => {
        localStorage.setItem('cantre.settings.v1', settings);
      },
      JSON.stringify({ basemap: false, lang, company: 'CN' }),
    );
    await context.setGeolocation(PLACES.unclear);
    await openApp(page);
    await expect(page.locator('.map__canvas canvas')).toBeVisible();
    await expect(async () => {
      await page.locator('.map__canvas').click({ position: { x: 30, y: 300 } });
      await expect(page.locator('.map__tap')).toBeVisible({ timeout: 1000 });
    }).toPass();
    expect(await underName(page, '.hud-warning', PLACES.unclear)).toEqual([]);
  });
}

test('a milepost from unverified reference points never stands without saying so', async ({
  page,
  context,
}) => {
  const place = { latitude: 52.1, longitude: -105.87, accuracy: 5 };
  await context.setGeolocation(place);
  await openApp(page);
  await expect(page.locator('.gps-panel .caution')).toHaveText('Unverified reference points');
  const wrong: Record<string, unknown> = {};
  for (const text of [100, 150, 200]) {
    for (const size of EVERY) {
      await resize(page, size, text, place);
      const shown = await visible(page, ['.gps-panel .caution', '.hud-mp']);
      if (shown['.gps-panel .caution'] < 1 || (text === 100 && shown['.hud-mp'] < 1))
        wrong[`${size.join('x')} at ${String(text)} %`] = shown;
    }
  }
  expect(wrong).toEqual({});
});

for (const [lang, longest] of [
  [
    'en',
    'Your position fits another track · Reference only · Closer line, no milepost here · Invented Harbour Line (0.20 mi)',
  ],
  [
    'fr',
    'Votre position correspond à une autre voie · À titre indicatif · Ligne plus proche, sans point milliaire ici · Invented Harbour Line (0,20 mi)',
  ],
] as const) {
  test(`above unverified reference points no warning cuts off the milepost, a short one nothing, ${lang}`, async ({
    page,
    context,
  }) => {
    // 3 km south of the second fake province's line, with no other track near.
    const place = { latitude: 52.071, longitude: -105.87, accuracy: 5 };
    await context.addInitScript((lang) => {
      localStorage.setItem('cantre.settings.v1', JSON.stringify({ basemap: false, lang }));
    }, lang);
    await context.setGeolocation(place);
    await openApp(page);
    await expect(page.locator('.hud-warning + .caution')).toBeVisible();
    const wrong: Record<string, unknown> = {};
    for (const size of EVERY) {
      await resize(page, size, 100, place);
      const parts = Object.entries(await visible(page, [...READING, '.accuracy']));
      const problems = parts.filter(([, part]) => part < 1).map((part) => part.join(' '));
      problems.push(...(await covered(page)));
      // A finger needs 44 px, also where the warning itself is lower.
      const missed = await page.locator('.hud-warning').evaluate((warning) => {
        const { left, top } = warning.getBoundingClientRect();
        const taps = [1, 15, 29, 43].map((below) =>
          document.elementFromPoint(left + 9, top + below),
        );
        return taps.filter((hit) => hit !== warning).map((hit) => hit?.className);
      });
      if (missed.length > 0) problems.push(`a tap on the warning hits ${missed.join(', ')}`);
      if (problems.length > 0) wrong[size.join('x')] = problems;
    }
    expect(wrong).toEqual({});
    // Three lines on a narrow card. The app does not write the same warning again.
    await page.locator('.hud-warning').evaluate((warning, text) => {
      warning.textContent = text;
    }, longest);
    const most = async (): Promise<void> => {
      for (const size of EVERY) {
        await resize(page, size, 100, place);
        const shown = await visible(page, ['.hud-warning', '.gps-panel .caution', '.hud-mp']);
        if (Object.values(shown).some((part) => part < 1)) wrong[size.join('x')] = shown;
      }
      await expect(page.locator('.hud-warning')).toHaveText(longest);
      expect(wrong).toEqual({});
    };
    await most();
    // A second company with a long name makes the row of the milepost higher.
    const companies = page.locator('.hud-company');
    await companies.evaluate((companies) => {
      const second = companies.firstElementChild?.cloneNode(true) as Element;
      second.lastElementChild?.replaceChildren('Invented Bay and Harbour Short Line Ltd.');
      companies.append(second);
    });
    await most();
    await expect(companies).toContainText('Invented Bay and Harbour Short Line Ltd.');
  });
}

/** What the button beside the route name does wrong: it lies on the GPS status, it breaks a word
 * of its own, or it shows neither words nor a sign. */
const modeProblems = (page: Page): Promise<string[]> =>
  page.evaluate(() => {
    const button = document.querySelector('.route-mode');
    if (!button) return ['no button'];
    const box = button.getBoundingClientRect();
    const linesOf = (node: Node, from = 0, to = node.textContent?.length ?? 0): DOMRect[] => {
      const range = document.createRange();
      if (node instanceof Text) {
        range.setStart(node, from);
        range.setEnd(node, to);
      } else range.selectNodeContents(node);
      return [...range.getClientRects()];
    };
    const found = [...document.querySelectorAll('.hud-stats > span')]
      .filter((part) =>
        linesOf(part).some(
          ({ left, right, top, bottom }) =>
            Math.min(right, box.right) - Math.max(left, box.left) > 1 &&
            Math.min(bottom, box.bottom) - Math.max(top, box.top) > 1,
        ),
      )
      .map((part) => `the button lies on "${part.textContent}"`);
    const words = button.querySelector('.hud-lock span');
    const text = words?.firstChild;
    if (!words || !text) return [...found, 'no words'];
    if (words.getBoundingClientRect().width > 1) {
      for (const word of (text.textContent ?? '').matchAll(/\S+/g))
        if (linesOf(text, word.index, word.index + word[0].length).length > 1)
          found.push(`"${word[0]}" is broken`);
    } else if (!button.querySelector('.hud-lock svg')?.checkVisibility()) found.push('no sign');
    return found;
  });

/** Opens the app and locks the Alpha line. */
async function openLocked(page: Page, lang: 'en' | 'fr'): Promise<void> {
  await page.addInitScript((lang) => {
    localStorage.setItem('cantre.settings.v1', JSON.stringify({ basemap: false, lang }));
  }, lang);
  await openApp(page);
  await page.locator('.hud-route').click();
  await page.locator('#subdivision-query').fill('Alpha');
  await page.locator('.subdivision-results button').first().click();
  await expect(page.locator('.hud-lock')).toBeVisible();
}

/** The windows where a part of the card with a locked route cannot be read. */
async function unreadable(page: Page, place: Place | null): Promise<Record<string, unknown>> {
  const wrong: Record<string, unknown> = {};
  for (const text of [100, 150, 200]) {
    for (const size of [...EVERY, SMALLEST]) {
      await resize(page, size, text, place);
      const problems = [...(await modeProblems(page)), ...(await overTheSide(page))];
      const milepost = await page.locator('.hud-mp').innerText();
      const parts = ['.route-name', ...(/\d/.test(milepost) ? ['.hud-mp'] : [])];
      const shown = await visible(page, parts);
      if (text === 100 && Object.values(shown).some((part) => part < 1))
        problems.push(JSON.stringify(shown));
      if (problems.length > 0) wrong[`${size.join('x')} at ${String(text)} %`] = problems;
    }
  }
  // The last window shows only the padlock. A screen reader still hears the words.
  await expect(page.locator('.hud-lock svg')).toBeVisible();
  const words = await page.locator('.hud-lock span').textContent();
  await expect(page.locator('.hud-route')).toHaveAccessibleName(new RegExp(words ?? 'the words'));
  return wrong;
}

for (const [when, key] of [
  ['', null],
  [' while the user explores', 'ArrowUp'],
] as const) {
  test(`a long milepost is never cut off at the side${when}, also with large text`, async ({
    page,
    context,
  }) => {
    await context.setGeolocation(PLACES.secondProvince);
    await openApp(page);
    await expect(page.locator('.hud-mp')).toHaveText(/^201\.06\d$/);
    if (key !== null) {
      await page.locator('.map__canvas canvas').press(key);
      await expect(page.locator('.is-exploring')).toHaveCount(1);
    }
    const wrong: Record<string, unknown> = {};
    for (const text of [100, 150, 200]) {
      for (const size of [...EVERY, SMALLEST, ...WIDE, ...ZOOMED]) {
        await resize(page, size, text, PLACES.secondProvince);
        const problems = await overTheSide(page);
        if (problems.length > 0) wrong[`${size.join('x')} at ${String(text)} %`] = problems;
      }
    }
    expect(wrong).toEqual({});
  });
}

for (const lang of ['en', 'fr'] as const) {
  test.describe(`with a locked route the GPS status and the milepost can be read, ${lang}`, () => {
    for (const [where, place, milepost] of [
      ['on the locked line', PLACES.chain, /11[.,]9\d{2}/],
      ['far from it', PLACES.unclear, /16[.,]1\d{2}/],
      ['where it has no mileposts', PLACES.secondProvince, '—'],
    ] as const) {
      test(where, async ({ page, context }) => {
        await openLocked(page, lang);
        await moveTo(context, place);
        await expect(page.locator('.hud-mp')).toHaveText(milepost);
        expect(await unreadable(page, place)).toEqual({});
      });
    }

    test('beside a name of several lines the lock stays in view', async ({ page, context }) => {
      await openLocked(page, lang);
      await moveTo(context, PLACES.chain);
      // As long as the longest name in the national data. The app does not write it again.
      await page.evaluate(() => {
        const name = document.querySelector('.route-name')?.firstChild;
        if (name) name.textContent = 'Invented Harbour Line North Extension';
      });
      const wrong: Record<string, unknown> = {};
      for (const text of [100, 150, 200]) {
        for (const size of [...EVERY, SMALLEST]) {
          await resize(page, size, text, PLACES.chain);
          const part = (await page.locator('.hud-lock svg').isVisible()) ? 'svg' : 'span';
          const shown = await visible(page, [`.hud-lock ${part}`]);
          if (Object.values(shown)[0] !== 1)
            wrong[`${size.join('x')} at ${String(text)} %`] = shown;
        }
      }
      await expect(page.locator('.route-name')).toContainText('North Extension');
      expect(wrong).toEqual({});
    });

    test('while the user explores the map', async ({ page }) => {
      await openLocked(page, lang);
      await page.locator('.map__canvas canvas').press('ArrowUp');
      await expect(page.locator('.is-exploring')).toHaveCount(1);
      expect(await unreadable(page, PLACES.unclear)).toEqual({});
    });

    test('without a signal', async ({ page }) => {
      await page.clock.install();
      await openLocked(page, lang);
      await page.clock.fastForward(16_000);
      await expect(page.locator('.hud-wait')).toBeVisible();
      expect(await unreadable(page, null)).toEqual({});
    });
  });
}

for (const company of ['', 'CN']) {
  const which = company ? 'with' : 'without';
  test(`a zoomed page ${which} a chosen company shows the milepost and has every button in reach`, async ({
    page,
    context,
  }) => {
    await context.addInitScript(
      (settings) => {
        localStorage.setItem('cantre.settings.v1', settings);
      },
      JSON.stringify({ basemap: false, ...(company && { company }) }),
    );
    await openApp(page);
    await expect(page.locator('.hud-warning')).toHaveCount(0);
    await expect(page.locator('.map__canvas canvas')).toBeVisible();
    const wrong: Record<string, unknown> = {};
    for (const size of ZOOMED) {
      await resize(page, size);
      const problems = [...(await cutOff(page)), ...(await unreachable(page))];
      // Where the route is clear, the milepost shows without a scroll.
      await resize(page, size, 100, PLACES.chain);
      await expect(page.locator('.hud-warning')).toHaveCount(0);
      await page.locator('.rail-hud__body').evaluate((body) => {
        body.scrollTo(0, 0);
      });
      const shown = await visible(page, ['.hud-mp']);
      if (shown['.hud-mp'] < 0.9) problems.push(`milepost: ${String(shown['.hud-mp'])}`);
      if (problems.length > 0) wrong[size.join('x')] = problems;
    }
    expect(wrong).toEqual({});
  });
}

test('every sheet can be scrolled to its end in a short window, also with large text', async ({
  page,
}) => {
  await openApp(page);
  await expect(page.locator('.hud-route')).toBeEnabled();
  const wrong: Record<string, unknown> = {};
  for (const name of [
    'Find a location',
    'Choose route',
    'Visible assets',
    'Position details',
    'Settings',
    'Data and sources',
    'About',
  ]) {
    await resize(page, [390, 844], 100, PLACES.unclear);
    await page.getByRole('button', { name: 'Menu', exact: true }).click();
    await page.getByRole('navigation').getByRole('button', { name, exact: true }).click();
    const sheet = page.locator('.hud-sheet');
    await expect(sheet.getByRole('heading', { level: 2, name }).first()).toBeVisible();
    for (const [size, text] of [
      [SMALLEST, 100],
      [SMALLEST, 200],
      [[568, 320], 200],
      [[320, 256], 100],
    ] as const) {
      await resize(page, size, text);
      const problems = await cutOff(page);
      const hidden = await sheet.evaluate((box) => {
        const end = [...box.querySelectorAll('*')].reduce(
          (last, part) => Math.max(last, part.getBoundingClientRect().bottom),
          0,
        );
        const { bottom } = box.getBoundingClientRect();
        // How far below its own edge the text goes, and how far the user can scroll it.
        return Math.round(end - bottom - (box.scrollHeight - box.clientHeight - box.scrollTop));
      });
      if (hidden > 1) problems.push(`its last ${String(hidden)} px are out of reach`);
      if (problems.length > 0) wrong[`${name}, ${size.join('x')} at ${String(text)} %`] = problems;
    }
    await closeSheet(page);
  }
  expect(wrong).toEqual({});
});

test('on a phone with a notch every control keeps clear of it and of the round corners', async ({
  page,
  context,
  traffic,
  browserName,
}) => {
  test.skip(browserName !== 'chromium', 'only Chromium can pretend to have a notch');
  traffic.basemapConsented = true;
  await context.route(`**://${BASEMAP_HOST}/**`, (route) => route.abort('failed'));
  await context.addInitScript(() => {
    const settings = { basemap: true, company: 'CN' };
    localStorage.setItem('cantre.settings.v1', JSON.stringify(settings));
  });
  const phone = await context.newCDPSession(page);
  await openApp(page);
  await expect(page.locator('.map__canvas canvas')).toBeVisible();
  await expect(page.locator('.map__status button')).toBeVisible();
  const wrong: Record<string, unknown> = {};
  for (const [size, insets] of [
    [[390, 844], { top: 47, bottom: 34 }],
    [[844, 390], { left: 47, right: 47, bottom: 21 }],
    [[932, 430], { left: 59, right: 59, bottom: 21 }],
  ] as const) {
    await phone.send('Emulation.setSafeAreaInsetsOverride', { insets });
    await resize(page, size);
    const outside = await page.evaluate((insets) => {
      const { top = 0, bottom = 0, left = 0, right = 0 } = insets as Record<string, number>;
      return [
        ...document.querySelectorAll(
          '.search-bar, .layer-button, .hud-filter-label, .map__status, .hud-controls button, .maplibregl-ctrl-group button, .rail-hud, .map__attribution a',
        ),
      ]
        .filter((part) => {
          const box = part.getBoundingClientRect();
          return (
            box.top < top ||
            box.left < left ||
            box.right > innerWidth - right ||
            box.bottom > innerHeight - bottom
          );
        })
        .map((part) => part.className || part.textContent);
    }, insets);
    if (outside.length > 0) wrong[size.join('x')] = outside;
  }
  expect(wrong).toEqual({});
});

for (const { what, place, left, panel, close, body } of [
  {
    what: 'an asset',
    place: { latitude: 52.1, longitude: -106.055, accuracy: 5 },
    left: 0,
    panel: '.asset-panel',
    close: '.asset-panel .sheet-header button',
    body: '.asset-panel .sheet-body',
  },
  {
    what: 'a track',
    place: PLACES.unclear,
    left: 100,
    panel: '.map__tap',
    close: '.map__tap > button',
    body: '.map__tap-body',
  },
]) {
  test(`${what} tapped on the map can be read and closed on every screen`, async ({
    page,
    context,
  }) => {
    await context.setGeolocation(place);
    await openApp(page);
    const canvas = page.locator('.map__canvas canvas');
    await expect(canvas).toBeVisible();
    await expect(page.locator('.map__status')).toHaveCount(0);
    await expect(async () => {
      const box = await canvas.boundingBox();
      if (box && !(await page.locator(panel).isVisible()))
        await page.mouse.click(box.width / 2 - left, box.height / 2);
      await expect(page.locator(panel)).toBeVisible();
    }).toPass();
    const wrong: Record<string, unknown> = {};
    for (const [size, large] of [
      ...[...EVERY, SMALLEST, ...ZOOMED].map((size) => [size, 100] as const),
      ...EVERY.map((size) => [size, 200] as const),
    ]) {
      await resize(page, size, large);
      const problems = ZOOMED.includes(size) ? [] : await covered(page);
      problems.push(...(await cutOff(page)));
      const text = await page.locator(body).boundingBox();
      // Three lines of text, and two on a page of 256 px: the rest scrolls.
      const least = size[1] < 300 ? 40 : 60;
      if (!text || text.height < least || text.y < 0 || text.y + text.height > size[1])
        problems.push(`text ${JSON.stringify(text)}`);
      const inReach = await page.locator(close).evaluate((button) => {
        const { x, y, width, height } = button.getBoundingClientRect();
        return button.contains(document.elementFromPoint(x + width / 2, y + height / 2));
      });
      if (!inReach) problems.push('the close button is covered');
      // With large text it may lie over the edge of the search bar, which is higher then.
      const overlaps = await page.evaluate((panel) => {
        const a = document.querySelector(panel)?.getBoundingClientRect();
        return [...document.querySelectorAll('.map-tools button, .hud-controls button')]
          .filter((button) => button.checkVisibility({ visibilityProperty: true }))
          .filter((button) => {
            const b = button.getBoundingClientRect();
            return (
              a && b.right > a.left && b.left < a.right && b.bottom > a.top && b.top < a.bottom
            );
          })
          .map((button) => `it lies over ${button.className}`);
      }, panel);
      if (large === 100) problems.push(...overlaps);
      if (problems.length > 0) wrong[`${size.join('x')} at ${String(large)} %`] = problems;
    }
    expect(wrong).toEqual({});
  });
}

for (const lang of ['en', 'fr'] as const) {
  test(`the search fields show their whole hint on a narrow phone, ${lang}`, async ({
    page,
    context,
  }) => {
    await context.addInitScript((lang) => {
      localStorage.setItem('cantre.settings.v1', JSON.stringify({ basemap: false, lang }));
    }, lang);
    await page.setViewportSize({ width: 320, height: 568 });
    await openApp(page);
    for (const [opener, field] of [
      ['.quick-find', '#find-query'],
      ['.hud-route', '#subdivision-query'],
    ] as const) {
      await page.locator(opener).click();
      const spare = await page.locator(field).evaluate((input: HTMLInputElement) => {
        const style = getComputedStyle(input);
        const pen = document.createElement('canvas').getContext('2d');
        if (!pen) throw new Error('no canvas');
        pen.font = style.font;
        const room =
          input.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
        return room - pen.measureText(input.placeholder).width;
      });
      expect(spare, field).toBeGreaterThan(0);
      await closeSheet(page);
    }
  });
}
