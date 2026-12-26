import { expect, test as base } from '@playwright/test';
import type { BrowserContext, Page } from '@playwright/test';

/**
 * Shared pieces of the end-to-end tests.
 *
 * Every test in this folder uses {@link test}, which records EVERY request the browser makes
 * (page, workers and map) and, when the test ends, asserts the privacy rules on them:
 * - each URL is one of the allowed files (the app's own files, the manifest, the snapshot and the
 *   asset-details file), with no query string or fragment; the basemap host only in a test that
 *   says the user consented;
 * - no URL, request body or request header holds a mocked latitude or longitude to 3 decimals;
 * - nothing the app did was refused by the page's own security policy (csp-plugin.ts).
 * So all flows double as privacy tests.
 */

/** The synthetic network's places. All data is invented (pipeline/tests/fixtures/synthetic.py). */
export type Place = { latitude: number; longitude: number; accuracy: number };

export const PLACES = {
  /** On the long Alpha main line, 3.4 km from the diamond: MATCHED, MP 11.91. */
  chain: { latitude: 52.1, longitude: -106.05, accuracy: 5 },
  /** On the golden diamond (a junction of kind Diamond): AMBIGUOUS_ROUTE / DIAMOND_NEARBY. */
  diamond: { latitude: 52.1, longitude: -106.0, accuracy: 5 },
  /** The shared border of the two fake provinces: the end of one chain, the start of the other. */
  border: { latitude: 52.1, longitude: -105.9, accuracy: 5 },
  /** On the second province's own chain, 3.4 km past the border: MATCHED, MP 201.06. */
  secondProvince: { latitude: 52.1, longitude: -105.85, accuracy: 5 },
  /** Near the snapshot's northern edge (coverage ends at 54.25 N), a 2 km search radius. */
  coverageEdge: { latitude: 54.21, longitude: -105.96, accuracy: 2000 },
  /** Two tracks of Epsilon fit and it has no mileage here: the counter shows Zeta's milepost with
   *  a warning in two parts and its longest mode label. MATCHED_SUBDIVISION. */
  unclear: { latitude: 53.0, longitude: -105.95, accuracy: 5 },
  /** Nowhere near any track, inside the coverage. */
  offNetwork: { latitude: 52.3, longitude: -106.3, accuracy: 5 },
  /** Outside Canada, where the matcher takes no position. */
  abroad: { latitude: 40.7, longitude: -74.0, accuracy: 5 },
} as const satisfies Record<string, Place>;

/** The host the optional basemap is fetched from (decision D2). */
export const BASEMAP_HOST = 'tiles.openfreemap.org';

const APP_FILES: readonly RegExp[] = [
  /^\/$/,
  /^\/index\.html$/,
  /^\/sw\.js$/,
  /^\/sw-cleanup\.js$/,
  /^\/manifest\.webmanifest$/,
  /^\/third-party-licenses\.txt$/,
  /^\/assets\/[\w.-]+\.(js|mjs|css)$/,
  /^\/icons\/[\w.-]+\.png$/,
];
const DATA_FILES: readonly RegExp[] = [
  /^\/data\/manifest\.json$/,
  /^\/data\/[\w.-]+\/(snapshot\.bin\.gz|asset-details\.json\.gz)$/,
];

/**
 * Why a request is not allowed, or null when it is. Only http(s) requests are network traffic.
 * `site` is the app's address, with its sub-path if it has one.
 */
export function disallowed(rawUrl: string, site: string, basemapAllowed: boolean): string | null {
  const url = new URL(rawUrl);
  const { origin, pathname: base } = new URL(site);
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return null; // data: and blob: URLs never leave the browser
  }
  if (url.host === BASEMAP_HOST) {
    return basemapAllowed ? null : 'basemap host requested without consent';
  }
  if (url.origin !== origin) {
    return 'other host';
  }
  if (url.search !== '' || url.hash !== '') {
    return 'query string or fragment';
  }
  const path = url.pathname.startsWith(base) ? `/${url.pathname.slice(base.length)}` : '';
  return [...APP_FILES, ...DATA_FILES].some((re) => re.test(path))
    ? null
    : 'path is not an app file or a data file';
}

/** The strings a mocked position would show up as: latitude and longitude to 3 decimals. */
export function coordinateStrings(places: Iterable<Place> = Object.values(PLACES)): string[] {
  const out = new Set<string>();
  for (const p of places) {
    out.add(p.latitude.toFixed(3));
    out.add(p.longitude.toFixed(3));
  }
  return [...out];
}

/** What the script for WebKit below writes to the console, for the `traffic` fixture to read. */
const PICTURE = 'e2e: a picture is taken';
const NOTE = 'e2e: ';

export type Traffic = {
  /** Every request seen so far. */
  readonly seen: { readonly url: string; readonly method: string; readonly postData: string }[];
  /** Set by a test that has the user's consent to the basemap: its host is then allowed. */
  basemapConsented: boolean;
  /** Request URLs (http and https), in order. */
  urls(): string[];
  /** What the security policy refused, as the browser reports it in the console. */
  readonly refused: string[];
};

export const test = base.extend<{
  traffic: Traffic;
  freshBasemapDefault: boolean;
  /**
   * For a test that answers requests itself after the app's first start. In WebKit `page.route` gets
   * no request of a page that a service worker controls, so there the app gets none: it is told
   * that its worker is active, and goes on as if it were saved.
   */
  answersRequests: boolean;
  /** Keeps the mocked device at a place, for a test that looks at the live fix for a long time. */
  stay: (place: Place) => Promise<void>;
}>({
  freshBasemapDefault: [false, { option: true }],
  answersRequests: [false, { option: true }],
  // No test reaches another site, not even by a click on a link: the rule below stops such a
  // request, and the `traffic` fixture then fails the test. A test that needs the map service
  // answers for it with a rule of its own, which comes first.
  //
  // The rule has a second use. Chromium can miss that a test turns the interception of requests on
  // when the page sends one in the same 2 ms. It then intercepts nothing on that page any more:
  // `page.route` does nothing and no request is reported. The first `page.route` turns it on, and
  // so does the next one after a rule with `times` has run out. A rule made before the first page
  // is loaded keeps it on from start to end.
  //
  // The computers that run the tests have different system fonts, and in a wider one a warning
  // needs more lines. So Chromium always draws in Arial, which is about as wide as Android's own
  // font, or in Liberation Sans, which has the same widths and which Playwright installs on Linux.
  // WebKit keeps its system font: on macOS that is the font of the iPhone.
  //
  // The mocked device of WebKit 2370 (Playwright 1.64.0) gave the time of a position in
  // microseconds, although Playwright passes Date.now(). Only that unit is corrected here: the app
  // goes on refusing a position from the future.
  //
  // For each picture that Playwright takes in WebKit it adds a style to the page and takes it away
  // again. The page's own policy refuses it. The script tells `traffic`, which then drops that one
  // message. Every other refusal fails the test, and as WebKit's message does not say what was
  // refused, the script notes that too.
  page: async ({ page, context, browserName, answersRequests }, use) => {
    if (browserName === 'chromium') {
      await context.route(/^https?:\/\/(?!127\.0\.0\.1:)/, (route) => route.abort());
      await context.addInitScript(() => {
        const sheet = new CSSStyleSheet();
        sheet.replaceSync(
          'body, .maplibregl-map { font-family: Arial, "Liberation Sans" !important; }',
        );
        document.adoptedStyleSheets = [sheet];
      });
    }
    if (browserName === 'webkit')
      await context.addInitScript(
        ({ PICTURE, NOTE }) => {
          if ('e2e' in window) return; // It runs twice in a frame that the app adds.
          Object.assign(window, { e2e: true });
          new MutationObserver((changes) => {
            for (const { addedNodes } of changes)
              for (const { nodeName, textContent } of addedNodes)
                if (nodeName === 'STYLE' && textContent === 'body {}') console.debug(PICTURE);
          }).observe(document, { childList: true, subtree: true });
          document.addEventListener('securitypolicyviolation', (e) => {
            const where =
              e.target instanceof Element ? e.target.outerHTML.slice(0, 300) : 'document';
            const at = `${e.sourceFile}:${String(e.lineNumber)}:${String(e.columnNumber)}`;
            console.debug(`${NOTE}${e.effectiveDirective} ${e.blockedURI} at ${at} in ${where}`);
          });
          for (const name of ['webglcontextlost', 'webglcontextrestored'])
            document.addEventListener(
              name,
              () => {
                console.debug(`${NOTE}${name} after ${String(Math.round(performance.now()))} ms`);
              },
              true,
            );
          const original = navigator.geolocation.watchPosition.bind(navigator.geolocation);
          navigator.geolocation.watchPosition = (success, error, options) =>
            original(
              (p) => {
                success({
                  coords: p.coords,
                  timestamp: p.timestamp > 100 * Date.now() ? p.timestamp / 1000 : p.timestamp,
                  toJSON: () => ({}),
                });
              },
              error,
              options,
            );
        },
        { PICTURE, NOTE },
      );
    if (browserName === 'webkit' && answersRequests)
      await context.addInitScript(() => {
        const registration = { active: {}, installing: null, waiting: null };
        navigator.serviceWorker.register = () =>
          Promise.resolve(
            Object.assign(new EventTarget(), registration) as unknown as ServiceWorkerRegistration,
          );
      });
    await use(page);
  },
  // A phone reports its position about once a second, a mocked one only when it changes. After
  // 15 s the app calls that position lost, which a slow computer reaches in the middle of a test.
  stay: async ({ context }, use) => {
    let timer: ReturnType<typeof setInterval> | undefined;
    await use(async (place) => {
      clearInterval(timer);
      await context.setGeolocation(place);
      timer = setInterval(() => {
        context.setGeolocation(place).catch(() => undefined); // The test may just have ended.
      }, 3_000);
    });
    clearInterval(timer);
  },
  traffic: [
    async ({ context, baseURL, freshBasemapDefault }, use) => {
      // Existing opt-out/privacy cases explicitly start with a saved off choice.
      // Fresh-default cases opt out of this fixture and exercise the real startup default.
      if (!freshBasemapDefault)
        await context.addInitScript(() => {
          if (localStorage.getItem('cantre.settings.v1') === null)
            localStorage.setItem('cantre.settings.v1', JSON.stringify({ basemap: false }));
        });
      const site = baseURL ?? 'http://127.0.0.1/';
      const headers: Promise<Record<string, string> | null>[] = [];
      const traffic: Traffic = {
        seen: [],
        basemapConsented: false,
        urls: () => traffic.seen.map((r) => r.url).filter((u) => u.startsWith('http')),
        refused: [],
      };
      const notes = new Set<string>();
      context.on('console', (message) => {
        const text = message.text();
        if (text === PICTURE) {
          if (traffic.refused.at(-1)?.startsWith('Refused to apply a stylesheet'))
            traffic.refused.pop();
        } else if (text.startsWith(NOTE)) notes.add(text);
        else if (text.includes('Content Security Policy')) traffic.refused.push(text);
      });
      context.on('request', (request) => {
        traffic.seen.push({
          url: request.url(),
          method: request.method(),
          postData: request.postData() ?? '',
        });
        // A request that never finishes must not hold the test up: give each 2 s.
        headers.push(
          Promise.race([
            request.allHeaders().catch(() => null),
            new Promise<null>((resolve) =>
              setTimeout(() => {
                resolve(null);
              }, 2000),
            ),
          ]),
        );
      });
      await use(traffic);
      expect(traffic.refused, ['refused by the security policy', ...notes].join('\n')).toEqual([]);

      // The privacy rules, checked on everything the test made the browser send.
      const wanted = coordinateStrings();
      for (const request of traffic.seen) {
        expect(
          disallowed(request.url, site, traffic.basemapConsented),
          `request ${request.method} ${request.url}`,
        ).toBeNull();
        for (const text of wanted) {
          expect(request.url, 'a coordinate in a URL').not.toContain(text);
          expect(request.postData, 'a coordinate in a request body').not.toContain(text);
        }
      }
      for (const found of await Promise.all(headers)) {
        const flat = JSON.stringify(found ?? {});
        for (const text of wanted) {
          expect(flat, 'a coordinate in request headers').not.toContain(text);
        }
      }

      // GitHub's Macs have a virtual graphics chip. At times it takes the maps away from every
      // browser at once, and a browser can then lose each new map as well. A test proves nothing
      // there, so it fails, which also ends the browser. playwright.config.ts gives such a test
      // another try in a new one.
      const lost = [...notes].filter((note) => note.includes('webglcontext'));
      if (lost.length > 0) throw new Error(`The browser lost the map: ${lost.join(', ')}`);
    },
    { auto: true },
  ],
});

export { expect };

/**
 * The key that goes to the next control. Safari on a Mac takes Tab to text fields only, unless the
 * user has chosen otherwise, and Option+Tab to every control.
 */
export const nextControl = (browserName: string): string =>
  browserName === 'webkit' ? 'Alt+Tab' : 'Tab';

/** Move the mocked device to a place. The page's `watchPosition` callback fires. */
export async function moveTo(context: BrowserContext, place: Place): Promise<void> {
  await context.setGeolocation(place);
}

/** Open the app. */
export async function openApp(page: Page): Promise<void> {
  await page.goto('./');
  await expect(page.getByRole('heading', { level: 1, name: 'CANTRE' })).toBeVisible();
}

/** First run: press the download button and wait until the data is installed and in use. */
export async function installData(page: Page): Promise<void> {
  await expect(page.locator('.hud-route')).toBeEnabled();
  await page.locator('.hud-reading').click(); // Position details
  await expect(page.locator('#card-headline')).toBeVisible();
}

/** Open the app, install the data (first run) and wait for the first status card. */
export async function openAndInstall(page: Page): Promise<void> {
  await openApp(page);
  await installData(page);
}

/** The browser stores the app and the data in the background, which takes a slow computer a while. */
export const STORING = { timeout: 30_000 };

/** What the browser knows about the app's service workers. */
export const workers = (page: Page) =>
  page.evaluate(async () => {
    const found = await navigator.serviceWorker.getRegistration();
    return {
      active: found?.active?.state ?? null,
      waiting: found?.waiting?.state ?? null,
      installing: found?.installing?.state ?? null,
    };
  });

/** Wait until the rail data are stored. The counter works before that, and the manifest comes last. */
export async function dataStored(page: Page): Promise<void> {
  const manifest = () =>
    page.evaluate(async () => {
      for (const name of await caches.keys()) {
        if (!name.startsWith('cantre-data-')) continue;
        const files = await (await caches.open(name)).keys();
        if (files.some(({ url }) => url.endsWith('/manifest.json'))) return true;
      }
      return false;
    });
  await expect.poll(manifest, STORING).toBe(true);
}

/** Wait until the app and its data are stored for offline use. */
export async function appStored(page: Page): Promise<void> {
  await expect.poll(async () => (await workers(page)).active, STORING).toBe('activated');
  await dataStored(page);
}

/**
 * Wait until the main screen has all that it will show. The buttons over the map stand on the card
 * with the counter, which grows and shrinks as the data, the reading and the notices arrive.
 */
export async function settled(page: Page): Promise<void> {
  await expect(page.locator('.hud-mp')).toHaveText(/^\d/, STORING);
  await expect(page.locator('.hud-notice, .map__status')).toHaveCount(0, STORING);
  await expect(page.locator('.map__canvas canvas')).toBeVisible(STORING);
}

/** The counter shows a milepost and the map draws the GPS dot. */
export async function works(
  page: Page,
  context: BrowserContext,
  wait: { timeout?: number } = {},
): Promise<void> {
  await moveTo(context, PLACES.chain); // the mocked fix keeps its time, and is stale after 15 s
  await expect(page.locator('.hud-mp')).toHaveText(/^\d/, wait);
  await closeSheet(page);
  await expect(page.locator('.map__canvas canvas')).toBeVisible(wait);
  await expect.poll(() => dotInTheMiddle(page, context), wait).toBeGreaterThan(100);
}

/** Whether an app release waits until no window uses the one before it any more. */
const releaseWaits = async (context: BrowserContext): Promise<boolean> => {
  const answers = context.serviceWorkers().map(
    (worker) =>
      worker
        .evaluate(() => {
          const scope = self as unknown as { readonly registration: ServiceWorkerRegistration };
          return scope.registration.waiting !== null;
        })
        .catch(() => false), // An old worker can end while it is asked.
  );
  return (await Promise.all(answers)).includes(true);
};

/** Close every window of the app and start it again, as on a phone. */
export async function startAgain(page: Page, context: BrowserContext): Promise<Page> {
  await page.close();
  // The browser changes to a waiting release some 15 ms after the last window is gone, and until
  // then it would open the old one. Nobody starts an app again that fast.
  await expect.poll(() => releaseWaits(context), 'a release is still waiting').toBe(false);
  const next = await context.newPage();
  await next.goto('./');
  return next;
}

/** The status card's headline element. */
export const headline = (page: Page) => page.locator('#card-headline');

/** The status card section. */
export const card = (page: Page) => page.locator('section.card');

/** Menu buttons ("Settings", "About", "Offline data") and "Back to position". */
export async function openScreen(
  page: Page,
  name: 'Settings' | 'About' | 'Offline data' | 'Find a location' | 'Visible assets',
): Promise<void> {
  await closeSheet(page);
  await page.getByRole('button', { name: /^(Menu|RailHUD menu)$/, exact: true }).click();
  await page
    .getByRole('navigation')
    .getByRole('button', {
      name:
        name === 'Offline data'
          ? 'Data and sources'
          : name === 'Find a location'
            ? /^(Find a location|Trouver un emplacement)$/
            : name === 'Visible assets'
              ? /^(Visible assets|Éléments visibles)$/
              : name,
      exact: true,
    })
    .click();
}
export async function backToPosition(page: Page): Promise<void> {
  await details(page);
}

/**
 * Counts the pixels of a PNG screenshot that are within `tolerance` (per channel, 0-255) of an
 * RGB colour, optionally only inside `box` (fractions of the image: x, y, width, height). The
 * image is decoded by the browser, in a blank helper page of the same context (no network).
 */
export async function countColour(
  context: BrowserContext,
  png: Buffer,
  rgb: readonly [number, number, number],
  tolerance: number,
  box: { x: number; y: number; w: number; h: number } = { x: 0, y: 0, w: 1, h: 1 },
): Promise<number> {
  const helper = await context.newPage();
  try {
    return await helper.evaluate(
      async (input) => {
        const image = new Image();
        image.src = `data:image/png;base64,${input.base64}`;
        await image.decode();
        const canvas = document.createElement('canvas');
        canvas.width = image.width;
        canvas.height = image.height;
        const ctx = canvas.getContext('2d');
        if (ctx === null) {
          throw new Error('no 2d canvas');
        }
        ctx.drawImage(image, 0, 0);
        const { x, y, w, h } = input.box;
        const data = ctx.getImageData(
          Math.floor(x * image.width),
          Math.floor(y * image.height),
          Math.max(1, Math.floor(w * image.width)),
          Math.max(1, Math.floor(h * image.height)),
        ).data;
        let count = 0;
        for (let i = 0; i < data.length; i += 4) {
          if (
            Math.abs((data[i] ?? 0) - input.rgb[0]) <= input.tolerance &&
            Math.abs((data[i + 1] ?? 0) - input.rgb[1]) <= input.tolerance &&
            Math.abs((data[i + 2] ?? 0) - input.rgb[2]) <= input.tolerance
          ) {
            count += 1;
          }
        }
        return count;
      },
      { base64: png.toString('base64'), rgb, tolerance, box },
    );
  } finally {
    await helper.close();
  }
}

/** CN's display colour in the light theme; the GPS dot stays a separate blue. */
export const TRACK_RGB = [0xc0, 0x39, 0x35] as const;
export const GPS_RGB = [0x0b, 0x4f, 0x9e] as const;

/** Pixels of one colour within `reach` CSS pixels of the middle of the map. */
export async function inTheMiddle(
  page: Page,
  context: BrowserContext,
  rgb: readonly [number, number, number],
  tolerance: number,
  reach: number,
): Promise<number> {
  const map = page.locator('.map__canvas');
  const box = await map.boundingBox();
  if (!box) throw new Error('no map');
  return countColour(context, await map.screenshot(), rgb, tolerance, {
    x: 0.5 - reach / box.width,
    y: 0.5 - reach / box.height,
    w: (2 * reach) / box.width,
    h: (2 * reach) / box.height,
  });
}

/** Pixels of the GPS dot, while the map follows it. Only the middle counts: the location button,
 *  which lies over the map and is in its pictures, has the same blue. */
export const dotInTheMiddle = (page: Page, context: BrowserContext): Promise<number> =>
  inTheMiddle(page, context, GPS_RGB, 24, 15);

export async function closeSheet(page: Page): Promise<void> {
  // The card with a tapped reading has a close button of its own.
  const close = page.locator('dialog').getByRole('button', { name: /^(Close|Fermer)$/ });
  if (await close.isVisible()) {
    await close.click();
    await expect(page.locator('dialog')).toHaveCount(0);
  }
}
export async function details(page: Page): Promise<void> {
  await closeSheet(page);
  await page.locator('.hud-reading').click();
  await expect(page.locator('dialog')).toBeVisible();
}
