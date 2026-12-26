import type { RequestListener } from 'node:http';
import { describe, expect, it } from 'vitest';
import { MANIFEST, goodSite, run, serve } from './helpers.js';

const json =
  (body: unknown): RequestListener =>
  (_, response) => {
    response.end(JSON.stringify(body));
  };
/** The live site has this manifest, and the good site is about to be published. */
const against = async (live: RequestListener, ...options: readonly string[]) =>
  run('check-version.mjs', await serve(live), goodSite(), '--pause', '0', ...options);

const other = { sha256: 'f'.repeat(64) };

describe('check-version', () => {
  it('passes the same data under the same version', async () => {
    const { code, out } = await against(json(MANIFEST));
    expect(out).toContain(MANIFEST.datasetVersion);
    expect(code).toBe(0);
  });

  it('passes other data under another version', async () => {
    const live = { ...MANIFEST, datasetVersion: 'older', snapshot: other, assetDetails: other };
    expect((await against(json(live))).code).toBe(0);
  });

  it.each(['snapshot', 'assetDetails'])(
    'refuses another %s under the same version',
    async (name) => {
      const { code, err } = await against(json({ ...MANIFEST, [name]: other }));
      expect(err).toContain(MANIFEST.datasetVersion);
      expect(err).toContain(name);
      expect(err).toContain('docs/RELEASING.md');
      expect(code).toBe(1);
    },
  );

  it('passes the first deployment, when there is no live data yet', async () => {
    const asked: (string | undefined)[] = [];
    const { code, out } = await against((request, response) => {
      asked.push(request.url);
      response.writeHead(404).end();
    });
    expect(asked).toEqual(['/data/manifest.json']);
    expect(out).toContain('404');
    expect(code).toBe(0);
  });

  it('asks again after a failure', async () => {
    let calls = 0;
    const { code } = await against((request, response) => {
      calls += 1;
      if (calls < 3) response.writeHead(503).end();
      else json({ ...MANIFEST, snapshot: other })(request, response);
    });
    expect(calls).toBe(3);
    expect(code).toBe(1);
  });

  it.each<[string, RequestListener, RegExp]>([
    [
      'answers with an error',
      (_, response) => {
        response.writeHead(503).end();
      },
      /the server answered 503/,
    ],
    [
      'closes the connection',
      (request) => {
        request.destroy();
      },
      /no answer \(/,
    ],
    [
      'sends a web page',
      (_, response) => {
        response.end('<!doctype html>');
      },
      /not a manifest/,
    ],
    ['sends a manifest without hashes', json({ ...MANIFEST, snapshot: {} }), /not a manifest/],
  ])('gives up after some tries when the live site %s', async (_, answer, reason) => {
    let calls = 0;
    const { code, err } = await against((request, response) => {
      calls += 1;
      answer(request, response);
    });
    expect(err).toMatch(reason);
    expect(calls).toBe(5);
    expect(code).toBe(1);
  });

  it('gives up a request that hangs', async () => {
    const { code, err } = await against(() => undefined, '--tries', '1', '--timeout', '1');
    expect(err).toMatch(/no answer \(.*timeout\)/);
    expect(code).toBe(1);
  });

  it('says how it is used when an argument is wrong', async () => {
    const site = goodSite();
    const calls = [
      [],
      ['http://127.0.0.1:1/'],
      ['not an address', site],
      ['http://127.0.0.1:1/', `${site}/nothing`],
      ['http://127.0.0.1:1/', site, 'more'],
      ['http://127.0.0.1:1/', site, '--tries', '0'],
      ['http://127.0.0.1:1/', site, '--pause', 'long'],
      ['http://127.0.0.1:1/', site, '--other'],
    ];
    for (const args of calls) {
      const { code, err } = await run('check-version.mjs', ...args);
      expect(err).toContain('usage: node scripts/check-version.mjs BASE_URL SITE_DIR');
      expect(code).toBe(2);
    }
  });
});
