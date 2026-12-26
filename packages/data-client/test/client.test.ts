import { readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MATCH_CONFIG, findCandidates } from '@cantre/core';
import {
  CACHE_PREFIX,
  DataClientError,
  cacheName,
  downloadSnapshot,
  ensureNetwork,
  fetchManifest,
  installedSnapshot,
  loadNetwork,
  parseManifest,
  removeSnapshot,
} from '../src/index.js';
import type {
  ClientEnv,
  DownloadProgress,
  LoadedNetwork,
  Manifest,
  RetryDetails,
} from '../src/index.js';
import { install as storeInstall } from '../src/store.js';
import { BASE, FakeCacheStorage, bundleA, bundleB, fakeFetch, flipByte, serve } from './helpers.js';
import type { Bundle } from './helpers.js';

/**
 * Tests for the data client, with a fake `fetch` and a fake `CacheStorage` over the committed
 * golden bundles (pipeline/tests/golden/synthetic/). Review Focus 4: a snapshot that fails its
 * hash or is half-downloaded is rejected, never decoded, and the older install stays in use.
 */
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const failure = async (p: Promise<unknown>): Promise<{ code: string; message: string }> => {
  try {
    await p;
  } catch (e) {
    const err = e as { code: string; message: string };
    return { code: err.code, message: err.message };
  }
  throw new Error('expected a rejection');
};

/** Fetches the manifest of `bundle` the way the app does, then downloads and stores it. */
async function installBundle(bundle: Bundle, caches: FakeCacheStorage): Promise<Manifest> {
  const env: Partial<ClientEnv> = { fetch: fakeFetch(serve(bundle)), caches };
  const manifest = await fetchManifest(BASE, env);
  await downloadSnapshot(BASE, manifest, undefined, env);
  return manifest;
}

/** Values of `trackRecordYears` that are not a range of years. */
const BAD_YEARS: readonly unknown[] = [
  null,
  2014,
  '2011-2014',
  [2011, 2014],
  {},
  { oldest: 2011 },
  { oldest: '2011', newest: '2014' },
  { oldest: 2011.5, newest: 2014 },
  { oldest: -1, newest: 2014 },
  { oldest: 2014, newest: 2011 },
];

describe('parseManifest and fetchManifest', () => {
  it('reads the national manifest, with or without a trailing slash on the base', async () => {
    const a = bundleA();
    for (const base of [BASE, BASE.slice(0, -1)]) {
      const f = fakeFetch(serve(a));
      const m = await fetchManifest(base, { fetch: f });
      expect(m.datasetVersion).toBe(a.manifest.datasetVersion);
      expect(m.snapshot.path).toBe('snapshot.bin.gz');
      expect(m.snapshotDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(m.packageVersions.ab).toBeTypeOf('string');
      expect(f.requests.map((r) => r.url)).toEqual([`${BASE}manifest.json`]);
    }
  });

  it('asks for no cookies and no referrer, and checks with the host before it uses a copy', async () => {
    const f = fakeFetch(serve(bundleA()));
    await fetchManifest(BASE, { fetch: f });
    expect(f.requests[0]?.init).toMatchObject({
      method: 'GET',
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      // Without it the browser may answer with an old manifest and hide a data update.
      cache: 'no-cache',
    });
  });

  it('rejects a manifest that is not a usable national manifest', () => {
    const good = bundleA().manifest;
    const bad = (over: Record<string, unknown>): void => {
      expect(() => parseManifest({ ...good, ...over })).toThrow(
        expect.objectContaining({ code: 'MANIFEST_INVALID' }),
      );
    };
    bad({ schema: 'cantre.manifest/2' });
    bad({ datasetVersion: '' });
    bad({ attribution: 3 });
    bad({ snapshotDate: 'yesterday' });
    bad({ snapshotDate: undefined });
    bad({ snapshot: undefined });
    bad({ assetDetails: 'x' });
    bad({ snapshot: { ...good.snapshot, sha256: 'ABC' } });
    bad({ snapshot: { ...good.snapshot, bytes: -1 } });
    bad({ snapshot: { ...good.snapshot, gzipBytes: 0 } });
    bad({ snapshot: { ...good.snapshot, path: 'https://evil.example/x.gz' } });
    bad({ snapshot: { ...good.snapshot, path: '../x.gz' } });
    bad({ snapshot: { ...good.snapshot, path: '/x.gz' } });
    bad({ snapshot: { ...good.snapshot, path: 'x.gz?lat=52' } });
    bad({ snapshot: { ...good.snapshot, path: 'a/./x.gz' } });
    bad({ provinces: { ab: {} } });
    bad({ provinces: 4 });
    for (const trackRecordYears of BAD_YEARS) {
      bad({ provinces: { ab: { packageVersion: '2.0', trackRecordYears } } });
    }
    bad({ snapshotFormat: '1' });
    bad({ snapshotFormat: 0 });
    bad({ snapshotFormat: 1.5 });
    bad({ snapshotFormat: null });
    expect(() => parseManifest(null)).toThrow(
      expect.objectContaining({ code: 'MANIFEST_INVALID' }),
    );
    expect(() => parseManifest([])).toThrow(expect.objectContaining({ code: 'MANIFEST_INVALID' }));
    expect(parseManifest({ ...good, provinces: undefined }).packageVersions).toEqual({});
    expect(parseManifest(good).snapshotFormat).toBe(1);
    // a manifest from before the field existed is layout 1, the only layout there was
    expect(parseManifest({ ...good, snapshotFormat: undefined }).snapshotFormat).toBe(1);
    expect(parseManifest({ ...good, snapshotFormat: 2 }).snapshotFormat).toBe(2);
    expect(
      parseManifest({ ...good, snapshot: { ...good.snapshot, path: 'v1/s.bin.gz' } }).snapshot.path,
    ).toBe('v1/s.bin.gz');
  });

  it('reads how old the track records of each province are, where the manifest says', () => {
    const good = bundleA().manifest;
    expect(parseManifest(good).trackRecordYears).toEqual({
      ab: { oldest: 2016, newest: 2016 },
      sk: { oldest: 2011, newest: 2014 },
    });
    const sk = { packageVersion: '2.0', trackRecordYears: { oldest: 2013, newest: 2015 } };
    const some = parseManifest({ ...good, provinces: { sk, yt: { packageVersion: '1.0' } } });
    expect(some.trackRecordYears).toEqual({ sk: { oldest: 2013, newest: 2015 } });
    // A build from before the field existed: absent, so the app can tell that it does not know.
    const old = parseManifest({ ...good, provinces: { yt: { packageVersion: '1.0' } } });
    expect(old).not.toHaveProperty('trackRecordYears');
  });

  it('turns a bad body or a bad answer into a typed error', async () => {
    const a = bundleA();
    const body = (text: string) =>
      fakeFetch({ [`${BASE}manifest.json`]: { body: new TextEncoder().encode(text) } });
    expect((await failure(fetchManifest(BASE, { fetch: body('not json') }))).code).toBe(
      'MANIFEST_INVALID',
    );
    expect((await failure(fetchManifest(BASE, { fetch: body('{}') }))).code).toBe(
      'MANIFEST_INVALID',
    );
    expect((await failure(fetchManifest(BASE, { fetch: fakeFetch({}) }))).code).toBe(
      'FETCH_FAILED',
    );
    const down = fakeFetch(serve(a, { manifest: { status: 503 } }));
    expect((await failure(fetchManifest(BASE, { fetch: down }))).code).toBe('FETCH_FAILED');
    const breaksOff = fakeFetch(serve(a, { manifest: { errorAfter: 50 } }));
    expect((await failure(fetchManifest(BASE, { fetch: breaksOff }))).code).toBe('FETCH_FAILED');
    const offline = (() =>
      Promise.reject(new TypeError('Failed to fetch'))) as unknown as typeof fetch;
    expect((await failure(fetchManifest(BASE, { fetch: offline }))).code).toBe('FETCH_FAILED');
  });

  it('rejects a base address that is not a URL', async () => {
    const f = fakeFetch({});
    expect((await failure(fetchManifest('::not a url::', { fetch: f }))).code).toBe('FETCH_FAILED');
    expect(f.requests).toEqual([]);
  });
});

describe('downloadSnapshot', () => {
  it('verifies, stores under cantre-data-<version>, and reports progress', async () => {
    const a = bundleA();
    const caches = new FakeCacheStorage();
    const f = fakeFetch(serve(a));
    const env: Partial<ClientEnv> = { fetch: f, caches };
    const manifest = await fetchManifest(BASE, env);
    const seen: DownloadProgress[] = [];
    await downloadSnapshot(BASE, manifest, (p) => seen.push(p), env);

    expect([...caches.stores.keys()]).toEqual([cacheName(a.manifest.datasetVersion)]);
    expect(await installedSnapshot(env)).toEqual({
      datasetVersion: a.manifest.datasetVersion,
      snapshotDate: a.manifest.snapshotDate,
      bytes: a.manifest.snapshot.gzipBytes + a.manifest.assetDetails.gzipBytes,
      packageVersions: parseManifest(a.manifest).packageVersions,
      trackRecordYears: { ab: { oldest: 2016, newest: 2016 }, sk: { oldest: 2011, newest: 2014 } },
      sha256: {
        snapshot: a.manifest.snapshot.sha256,
        assetDetails: a.manifest.assetDetails.sha256,
      },
    });
    const total = a.manifest.snapshot.gzipBytes + a.manifest.assetDetails.gzipBytes;
    expect(seen.length).toBeGreaterThan(1);
    expect(seen.every((p) => p.totalBytes === total)).toBe(true);
    expect(seen.map((p) => p.receivedBytes)).toEqual(
      [...seen.map((p) => p.receivedBytes)].sort((x, y) => x - y),
    );
    expect(seen.at(-1)?.receivedBytes).toBe(total);
    expect(seen[0]?.file).toBe('snapshot');
    expect(seen.at(-1)?.file).toBe('assetDetails');
  });

  it('makes only the three expected requests, with no query and nothing about the user', async () => {
    const a = bundleA();
    const f = fakeFetch(serve(a));
    const env: Partial<ClientEnv> = { fetch: f, caches: new FakeCacheStorage() };
    await downloadSnapshot(BASE, await fetchManifest(BASE, env), undefined, env);
    await loadNetwork(env);
    expect(f.requests.map((r) => r.url)).toEqual([
      `${BASE}manifest.json`,
      `${BASE}snapshot.bin.gz`,
      `${BASE}asset-details.json.gz`,
    ]);
    for (const r of f.requests) {
      expect(new URL(r.url).search).toBe('');
      expect(new URL(r.url).hash).toBe('');
      expect(r.init).toMatchObject({ credentials: 'omit', referrerPolicy: 'no-referrer' });
    }
  });

  it('refuses a file whose hash is wrong: nothing is stored, nothing is installed', async () => {
    const a = bundleA();
    const tampered = Uint8Array.from(a.snapshot);
    flipByte(tampered); // same length, different bytes
    const caches = new FakeCacheStorage();
    const f = fakeFetch(serve(a, { snapshot: { body: tampered } }));
    const env: Partial<ClientEnv> = { fetch: f, caches };
    const manifest = await fetchManifest(BASE, env);
    const err = await failure(downloadSnapshot(BASE, manifest, undefined, env));
    expect(err.code).toBe('HASH_MISMATCH');
    expect(caches.stores.size).toBe(0);
    expect(caches.puts).toBe(0);
    expect(await installedSnapshot(env)).toBeNull();
    // the details file was not even fetched after the snapshot failed
    expect(f.requests.map((r) => r.url)).toEqual([
      `${BASE}manifest.json`,
      `${BASE}snapshot.bin.gz`,
    ]);
  });

  it('refuses a bad asset-details file too, before storing the snapshot', async () => {
    const a = bundleA();
    const tampered = Uint8Array.from(a.assetDetails);
    flipByte(tampered);
    const caches = new FakeCacheStorage();
    const env: Partial<ClientEnv> = {
      fetch: fakeFetch(serve(a, { assetDetails: { body: tampered } })),
      caches,
    };
    const manifest = await fetchManifest(BASE, env);
    expect((await failure(downloadSnapshot(BASE, manifest, undefined, env))).code).toBe(
      'HASH_MISMATCH',
    );
    expect(caches.puts).toBe(0);
  });

  it('keeps the old version when the new download fails (404, 500, offline)', async () => {
    const caches = new FakeCacheStorage();
    const old = await installBundle(bundleA(), caches);
    const b = bundleB();
    for (const files of [
      serve(b, { snapshot: { status: 500 } }),
      serve(b, { assetDetails: { status: 404 } }),
    ]) {
      const env: Partial<ClientEnv> = { fetch: fakeFetch(files), caches };
      const err = await failure(downloadSnapshot(BASE, parseManifest(b.manifest), undefined, env));
      expect(err.code).toBe('FETCH_FAILED');
      expect((await installedSnapshot(env))?.datasetVersion).toBe(old.datasetVersion);
    }
    const offline: Partial<ClientEnv> = {
      fetch: () => Promise.reject(new TypeError('offline')),
      caches,
    };
    expect(
      (await failure(downloadSnapshot(BASE, parseManifest(b.manifest), undefined, offline))).code,
    ).toBe('FETCH_FAILED');
    expect([...caches.stores.keys()]).toEqual([cacheName(old.datasetVersion)]);
    expect((await loadNetwork({ caches })).datasetVersion).toBe(old.datasetVersion);
  });

  it('rejects a half-downloaded snapshot before hashing, and keeps the old one', async () => {
    const caches = new FakeCacheStorage();
    const old = await installBundle(bundleA(), caches);
    const b = bundleB();
    const digest = vi.spyOn(crypto.subtle, 'digest');
    for (const snapshot of [
      { truncateTo: Math.floor(b.snapshot.length / 2) }, // stream ends early, cleanly
      { truncateTo: b.snapshot.length - 1 },
      { errorAfter: 2000 }, // connection reset part-way
      { truncateTo: 0 },
    ]) {
      const env: Partial<ClientEnv> = { fetch: fakeFetch(serve(b, { snapshot })), caches };
      const err = await failure(downloadSnapshot(BASE, parseManifest(b.manifest), undefined, env));
      expect(err.code).toBe('FETCH_FAILED');
      expect((await installedSnapshot(env))?.datasetVersion).toBe(old.datasetVersion);
    }
    expect(digest).not.toHaveBeenCalled();
    expect([...caches.stores.keys()]).toEqual([cacheName(old.datasetVersion)]);
    expect((await loadNetwork({ caches })).datasetVersion).toBe(old.datasetVersion);
  });

  it('rejects a body longer than the manifest says', async () => {
    const b = bundleB();
    const caches = new FakeCacheStorage();
    const env: Partial<ClientEnv> = {
      fetch: fakeFetch(serve(b, { snapshot: { extra: 10 } })),
      caches,
    };
    expect(
      (await failure(downloadSnapshot(BASE, parseManifest(b.manifest), undefined, env))).code,
    ).toBe('FETCH_FAILED');
    expect(caches.stores.size).toBe(0);
  });

  it('stops a body that has no end as soon as it is longer than the manifest says', async () => {
    const b = bundleB();
    let sent = 0;
    const cancel = vi.fn();
    const endless = () => {
      const body = new ReadableStream<Uint8Array>({
        pull(controller) {
          sent += 1000;
          if (sent < 1_000_000) controller.enqueue(new Uint8Array(1000));
          else controller.error(new Error('read on and on'));
        },
        cancel,
      });
      return Promise.resolve(new Response(body));
    };
    const env: Partial<ClientEnv> = { fetch: endless, caches: new FakeCacheStorage() };
    const { code } = await failure(
      downloadSnapshot(BASE, parseManifest(b.manifest), undefined, env),
    );
    expect(code).toBe('FETCH_FAILED');
    expect(cancel).toHaveBeenCalledOnce();
    expect(sent).toBeLessThan(b.snapshot.length + 3000);
  });

  it('reads a response with no stream body in one piece', async () => {
    const b = bundleB();
    const files = serve(b);
    const noStream = ((input: Parameters<typeof fetch>[0]) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      const served = files[url];
      const res = new Response(served?.body as Uint8Array<ArrayBuffer>);
      Object.defineProperty(res, 'body', { value: null });
      return Promise.resolve(res);
    }) as typeof fetch;
    const caches = new FakeCacheStorage();
    await downloadSnapshot(BASE, parseManifest(b.manifest), undefined, { fetch: noStream, caches });
    expect((await installedSnapshot({ caches }))?.datasetVersion).toBe(b.manifest.datasetVersion);
  });

  it('replaces the old version only after the new one is stored', async () => {
    const caches = new FakeCacheStorage();
    const a = await installBundle(bundleA(), caches);
    const other = await caches.open('some-other-app-cache');
    await other.put('k', new Response('keep me'));
    const order: string[] = [];
    const del = caches.delete.bind(caches);
    caches.delete = (name: string) => {
      order.push(`delete ${name}; stored: ${[...caches.stores.keys()].join(',')}`);
      return del(name);
    };
    const b = await installBundle(bundleB(), caches);
    expect(order).toEqual([
      `delete ${cacheName(a.datasetVersion)}; stored: ${[
        cacheName(a.datasetVersion),
        'some-other-app-cache',
        cacheName(b.datasetVersion),
      ].join(',')}`,
    ]);
    expect([...caches.stores.keys()].sort()).toEqual(
      ['some-other-app-cache', cacheName(b.datasetVersion)].sort(),
    );
    expect((await installedSnapshot({ caches }))?.datasetVersion).toBe(b.datasetVersion);
    expect(CACHE_PREFIX).toBe('cantre-data-');
  });

  it('keeps the old version, and removes the new cache, when the browser refuses to store', async () => {
    const caches = new FakeCacheStorage();
    const a = await installBundle(bundleA(), caches);
    caches.failPutAfter = caches.puts + 1; // the snapshot fits, the next put fails
    const b = bundleB();
    const env: Partial<ClientEnv> = { fetch: fakeFetch(serve(b)), caches };
    const err = await failure(downloadSnapshot(BASE, parseManifest(b.manifest), undefined, env));
    // Not FETCH_FAILED: the download was fine, and trying it again would cost the same 14 MB.
    expect(err.code).toBe('STORAGE_FAILED');
    expect(err.message).toContain('store');
    expect([...caches.stores.keys()]).toEqual([cacheName(a.datasetVersion)]);
    expect((await installedSnapshot({ caches }))?.datasetVersion).toBe(a.datasetVersion);
  });

  it('re-installing the same intact version downloads nothing and writes nothing', async () => {
    const caches = new FakeCacheStorage();
    const a = bundleA();
    await installBundle(a, caches);
    const putsBefore = caches.puts;
    const deletes: string[] = [];
    const del = caches.delete.bind(caches);
    caches.delete = (name: string) => {
      deletes.push(name);
      return del(name);
    };
    const f = fakeFetch(serve(a));
    const env: Partial<ClientEnv> = { fetch: f, caches };
    const seen: DownloadProgress[] = [];
    await downloadSnapshot(BASE, parseManifest(a.manifest), (p) => seen.push(p), env);
    expect(f.requests).toEqual([]); // not even a request
    expect(seen).toEqual([]);
    expect(caches.puts).toBe(putsBefore);
    expect(deletes).toEqual([]);
    expect((await loadNetwork({ caches })).datasetVersion).toBe(a.manifest.datasetVersion);
  });

  it.each(['snapshot.bin.gz', 'asset-details.json.gz'])(
    're-installing the same version repairs a damaged %s instead of skipping it',
    async (file) => {
      const caches = new FakeCacheStorage();
      const a = bundleA();
      const m = await installBundle(a, caches);
      const stored = caches.stores.get(cacheName(m.datasetVersion));
      const hit = [...(stored?.entries() ?? [])].find(([k]) => k.endsWith(file));
      flipByte(hit?.[1].bytes ?? new Uint8Array());
      expect((await failure(loadNetwork({ caches }))).code).toBe('HASH_MISMATCH');
      const f = fakeFetch(serve(a));
      await downloadSnapshot(BASE, m, undefined, { fetch: f, caches });
      expect(f.requests.length).toBe(2); // downloaded again
      expect((await loadNetwork({ caches })).datasetVersion).toBe(m.datasetVersion);
    },
  );

  it('a different build under the same version overwrites it, and a failure then leaves nothing half-installed', async () => {
    const caches = new FakeCacheStorage();
    const a = bundleA();
    await installBundle(a, caches);
    const rebuilt = { ...a, manifest: { ...a.manifest, snapshotDate: '2027-01-01' } };
    await installBundle(rebuilt, caches); // fine: the manifest differs, so it is stored again
    expect([...caches.stores.keys()]).toHaveLength(1);
    expect((await installedSnapshot({ caches }))?.snapshotDate).toBe('2027-01-01');
    const later = { ...a, manifest: { ...a.manifest, snapshotDate: '2027-02-02' } };
    caches.failPutAfter = caches.puts + 1;
    const env: Partial<ClientEnv> = { fetch: fakeFetch(serve(later)), caches };
    expect(
      (await failure(downloadSnapshot(BASE, parseManifest(later.manifest), undefined, env))).code,
    ).toBe('STORAGE_FAILED');
    expect(await installedSnapshot({ caches })).toBeNull(); // no manifest: not installed, never decoded
    expect((await failure(loadNetwork({ caches }))).code).toBe('NOT_INSTALLED');
  });

  it('refuses a snapshot that hashes right but does not decode, and keeps the old install (Review Focus 4)', async () => {
    const sha = (b: Uint8Array): string => createHash('sha256').update(b).digest('hex');
    const caches = new FakeCacheStorage();
    const a = await installBundle(bundleA(), caches);
    const b = bundleB();
    const cases: [string, Uint8Array, Uint8Array, string][] = [
      [
        'not a snapshot',
        new Uint8Array(gzipSync(new TextEncoder().encode('hello'))),
        b.assetDetails,
        b.manifest.datasetVersion,
      ],
      [
        'not gzip',
        new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]),
        b.assetDetails,
        b.manifest.datasetVersion,
      ],
      ['another build', b.snapshot, b.assetDetails, 'some-other-build'],
      ...['{', 'null', '{"x":null}', '{"x":{"layer":"l"}}', '{"x":{"layer":"l","attrs":null}}'].map(
        (details): [string, Uint8Array, Uint8Array, string] => [
          `details ${details}`,
          b.snapshot,
          new Uint8Array(gzipSync(new TextEncoder().encode(details))),
          b.manifest.datasetVersion,
        ],
      ),
    ];
    for (const [what, snapshot, details, datasetVersion] of cases) {
      const manifest = {
        ...b.manifest,
        datasetVersion,
        snapshot: { ...b.manifest.snapshot, sha256: sha(snapshot), gzipBytes: snapshot.length },
        assetDetails: {
          ...b.manifest.assetDetails,
          sha256: sha(details),
          gzipBytes: details.length,
        },
      };
      const putsBefore = caches.puts;
      const env: Partial<ClientEnv> = {
        fetch: fakeFetch(serve({ manifest, snapshot, assetDetails: details })),
        caches,
      };
      const err = await failure(downloadSnapshot(BASE, parseManifest(manifest), undefined, env));
      expect(err.code, what).toBe('INVALID_SNAPSHOT');
      expect(caches.puts, what).toBe(putsBefore); // nothing was stored
      expect([...caches.stores.keys()], what).toEqual([cacheName(a.datasetVersion)]);
      expect((await installedSnapshot({ caches }))?.datasetVersion, what).toBe(a.datasetVersion);
      expect((await loadNetwork({ caches })).datasetVersion, what).toBe(a.datasetVersion);
    }
  });

  it('refuses a snapshot format it cannot decode before requesting anything', async () => {
    const caches = new FakeCacheStorage();
    const a = await installBundle(bundleA(), caches);
    const b = bundleB();
    const f = fakeFetch(serve(b));
    const putsBefore = caches.puts;
    const next = parseManifest({ ...b.manifest, snapshotFormat: 2 });
    const err = await failure(downloadSnapshot(BASE, next, undefined, { fetch: f, caches }));
    expect(err.code).toBe('UNSUPPORTED_FORMAT');
    expect(err.message).toContain('2');
    expect(f.requests).toEqual([]);
    expect(caches.puts).toBe(putsBefore);
    expect((await installedSnapshot({ caches }))?.datasetVersion).toBe(a.datasetVersion);
    // even with no Cache Storage the format error is the one reported
    expect(
      (await failure(downloadSnapshot(BASE, next, undefined, { fetch: f, caches: undefined })))
        .code,
    ).toBe('UNSUPPORTED_FORMAT');
  });

  it('needs Cache Storage and says so', async () => {
    const a = bundleA();
    const env: Partial<ClientEnv> = { fetch: fakeFetch(serve(a)), caches: undefined };
    expect(
      (await failure(downloadSnapshot(BASE, parseManifest(a.manifest), undefined, env))).code,
    ).toBe('STORAGE_FAILED');
    expect((await failure(loadNetwork(env))).code).toBe('STORAGE_FAILED');
    expect(await installedSnapshot(env)).toBeNull();
    await removeSnapshot(env); // nothing to do, no error
  });

  it('says so when SHA-256 is not available', async () => {
    const b = bundleB();
    vi.stubGlobal('crypto', {});
    try {
      const env: Partial<ClientEnv> = {
        fetch: fakeFetch(serve(b)),
        caches: new FakeCacheStorage(),
      };
      const err = await failure(downloadSnapshot(BASE, parseManifest(b.manifest), undefined, env));
      expect(err.code).toBe('FETCH_FAILED');
      expect(err.message).toContain('SHA-256');
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe('installedSnapshot and removeSnapshot', () => {
  it('is null when nothing is installed, or only a half-written cache exists', async () => {
    const caches = new FakeCacheStorage();
    expect(await installedSnapshot({ caches })).toBeNull();
    const half = await caches.open(cacheName('half'));
    await half.put('https://cantre.invalid/data/snapshot.bin.gz', new Response('x'));
    expect(await installedSnapshot({ caches })).toBeNull();
    const junk = await caches.open(cacheName('junk'));
    for (const key of ['manifest.json', 'snapshot.bin.gz', 'asset-details.json.gz']) {
      await junk.put(`https://cantre.invalid/data/${key}`, new Response('not json'));
    }
    expect(await installedSnapshot({ caches })).toBeNull();
  });

  it('is null when one of the three files is missing, or the cache has another name', async () => {
    const caches = new FakeCacheStorage();
    const { datasetVersion } = await installBundle(bundleA(), caches);
    const files = caches.stores.get(cacheName(datasetVersion));
    if (!files) throw new Error('nothing was installed');
    const found = (name: string, kept: typeof files) => {
      const copy = new FakeCacheStorage();
      copy.stores.set(name, kept);
      return installedSnapshot({ caches: copy });
    };
    expect(files.size).toBe(3);
    expect((await found(cacheName(datasetVersion), files))?.datasetVersion).toBe(datasetVersion);
    for (const missing of files.keys()) {
      const rest = new Map([...files].filter(([key]) => key !== missing));
      expect(await found(cacheName(datasetVersion), rest), missing).toBeNull();
    }
    expect(await found(cacheName('another-build'), files)).toBeNull();
  });

  it('uses the version installed last when the one before it could not be deleted', async () => {
    const a = bundleA(); // 2026-01-02
    const b = bundleB(); // 2026-12-31
    // Both ways round: a release can also go back to an earlier build.
    for (const [before, after] of [
      [a, b],
      [b, a],
    ] as const) {
      const caches = new FakeCacheStorage();
      await installBundle(before, caches);
      caches.deleteFails = true;
      await installBundle(after, caches); // the update itself has worked, so it reports no error
      expect(caches.stores.size).toBe(2);
      const wanted = after.manifest.datasetVersion;
      expect((await installedSnapshot({ caches }))?.datasetVersion).toBe(wanted);
      expect((await loadNetwork({ caches })).datasetVersion).toBe(wanted);
    }
  });

  it('never goes back to a copy that an update has replaced and the browser would not delete', async () => {
    const a = bundleA();
    const b = bundleB();
    const caches = new FakeCacheStorage();
    caches.deleteFails = true;
    // The releases go back and forth between two builds, and the copies of both stay.
    for (const bundle of [a, b, a, b]) {
      await installBundle(bundle, caches);
      expect((await loadNetwork({ caches })).datasetVersion).toBe(bundle.manifest.datasetVersion);
    }
  });

  it('two builds of the same day do not depend on how their names sort', async () => {
    const a = bundleA();
    // The files are A's, so they would not decode under these made-up versions. Only the store's
    // choice is under test here.
    const files = { snapshotGz: a.snapshot, assetDetailsGz: a.assetDetails };
    const caches = new FakeCacheStorage();
    caches.deleteFails = true;
    for (const datasetVersion of ['nrwn-c4+cantre.0.1.1', 'nrwn-41+cantre.0.2.0']) {
      await storeInstall(caches, parseManifest({ ...a.manifest, datasetVersion }), files);
      expect((await installedSnapshot({ caches }))?.datasetVersion).toBe(datasetVersion);
    }
  });

  it('removes every cantre cache and nothing else', async () => {
    const caches = new FakeCacheStorage();
    await installBundle(bundleA(), caches);
    await (await caches.open('someone-elses')).put('k', new Response('x'));
    await removeSnapshot({ caches });
    expect([...caches.stores.keys()]).toEqual(['someone-elses']);
    expect(await installedSnapshot({ caches })).toBeNull();
  });
});

describe('loadNetwork', () => {
  it('decodes the installed national snapshot into a NetworkView and the asset details', async () => {
    const caches = new FakeCacheStorage();
    const a = bundleA();
    await installBundle(a, caches);
    const loaded = await loadNetwork({ caches });
    expect(loaded.datasetVersion).toBe(a.manifest.datasetVersion);
    expect(loaded.net.datasetVersion).toBe(a.manifest.datasetVersion);
    expect(loaded.build).toBe(a.manifest.snapshot.sha256);
    expect(loaded.snapshotDate).toBe(a.manifest.snapshotDate);
    expect(loaded.attribution).toContain('Open Government Licence');
    expect(loaded.net.chains.length).toBeGreaterThan(10);
    expect(loaded.decodeMs).toBeGreaterThanOrEqual(0);
    expect(Number.isFinite(loaded.decodeMs)).toBe(true);
    expect(loaded.gunzipMs).toBeGreaterThanOrEqual(0);
    // every asset has its source attributes, with no network request
    expect(loaded.net.assets.length).toBeGreaterThan(0);
    for (const asset of loaded.net.assets) {
      const d = loaded.details[asset.id];
      expect(d?.layer).toBeTypeOf('string');
      expect(typeof d?.attrs).toBe('object');
    }
  });

  it('gives candidates on both chains at a province border, with no bridging (Review Focus 1)', async () => {
    const caches = new FakeCacheStorage();
    await installBundle(bundleA(), caches);
    const { net } = await loadNetwork({ caches });
    const sk = net.chains.find((c) => c.subdivisionNid === 'S1');
    const ab = net.chains.find((c) => c.subdivisionNid === 'S20');
    expect(sk).toBeDefined();
    expect(ab).toBeDefined();
    expect(sk?.id).not.toBe(ab?.id);
    // the chains end and start at the same point: the border
    const border = sk?.pts.at(-1);
    expect(border).toEqual(ab?.pts[0]);
    const found = findCandidates(
      net,
      { lat: border?.lat ?? 0, lon: border?.lon ?? 0, timestampMs: 0, accuracyM: 5 },
      MATCH_CONFIG,
    );
    const ids = found.map((c) => c.chainId);
    expect(ids).toContain(sk?.id);
    expect(ids).toContain(ab?.id);
    // not joined: each chain keeps its own subdivision and its own length
    expect(sk?.sM.at(-1)).not.toBe(ab?.sM.at(-1));
  });

  it('says NOT_INSTALLED when nothing is installed', async () => {
    expect((await failure(loadNetwork({ caches: new FakeCacheStorage() }))).code).toBe(
      'NOT_INSTALLED',
    );
  });

  it('refuses stored bytes that no longer match the manifest, and never decodes them', async () => {
    const caches = new FakeCacheStorage();
    const a = await installBundle(bundleA(), caches);
    const store = caches.stores.get(cacheName(a.datasetVersion));
    const snap = store?.get('https://cantre.invalid/data/snapshot.bin.gz');
    if (snap === undefined) {
      throw new Error('snapshot not stored');
    }
    flipByte(snap.bytes);
    expect((await failure(loadNetwork({ caches }))).code).toBe('HASH_MISMATCH');
    flipByte(snap.bytes); // restored
    const det = store?.get('https://cantre.invalid/data/asset-details.json.gz');
    if (det === undefined) {
      throw new Error('details not stored');
    }
    flipByte(det.bytes);
    expect((await failure(loadNetwork({ caches }))).code).toBe('HASH_MISMATCH');
  });

  it('turns bytes that hash right but do not decode into INVALID_SNAPSHOT', async () => {
    const sha = (b: Uint8Array): string => createHash('sha256').update(b).digest('hex');
    const a = bundleA();
    const install = async (snapshot: Uint8Array, details: Uint8Array, datasetVersion: string) => {
      const caches = new FakeCacheStorage();
      const manifest = {
        ...a.manifest,
        datasetVersion,
        snapshot: { ...a.manifest.snapshot, sha256: sha(snapshot), gzipBytes: snapshot.length },
        assetDetails: {
          ...a.manifest.assetDetails,
          sha256: sha(details),
          gzipBytes: details.length,
        },
      };
      // Stored directly, as an older app would have stored them: downloadSnapshot itself now
      // refuses files that do not decode, so this is the only way such files reach the cache.
      await storeInstall(caches, parseManifest(manifest), {
        snapshotGz: snapshot,
        assetDetailsGz: details,
      });
      return caches;
    };
    const text = (s: string): Uint8Array => new Uint8Array(gzipSync(new TextEncoder().encode(s)));
    // a gzip file whose content is not a snapshot
    const notSnapshot = await install(text('hello'), a.assetDetails, a.manifest.datasetVersion);
    expect((await failure(loadNetwork({ caches: notSnapshot }))).code).toBe('INVALID_SNAPSHOT');
    // not gzip at all
    const notGzip = await install(
      new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]),
      a.assetDetails,
      a.manifest.datasetVersion,
    );
    expect((await failure(loadNetwork({ caches: notGzip }))).code).toBe('INVALID_SNAPSHOT');
    // a good snapshot of a different build than the manifest names
    const wrongVersion = await install(a.snapshot, a.assetDetails, 'some-other-build');
    const err = await failure(loadNetwork({ caches: wrongVersion }));
    expect(err.code).toBe('INVALID_SNAPSHOT');
    expect(err.message).toContain('some-other-build');
    // details that are not JSON, not an object, or the wrong shape
    for (const body of [
      'not json',
      '[]',
      '{"X":{"layer":3,"attrs":{}}}',
      '{"X":{"layer":"A","attrs":{"k":1}}}',
      '{"X":null}',
      '{"X":{"layer":"A","attrs":[]}}',
    ]) {
      const bad = await install(a.snapshot, text(body), a.manifest.datasetVersion);
      expect((await failure(loadNetwork({ caches: bad }))).code).toBe('INVALID_SNAPSHOT');
    }
  });

  it('uses the global fetch and caches when no environment is given', async () => {
    const a = bundleA();
    const caches = new FakeCacheStorage();
    vi.stubGlobal('fetch', fakeFetch(serve(a)));
    vi.stubGlobal('caches', caches);
    try {
      const manifest = await fetchManifest(BASE);
      await downloadSnapshot(BASE, manifest);
      expect((await installedSnapshot())?.datasetVersion).toBe(a.manifest.datasetVersion);
      expect((await loadNetwork()).net.chains.length).toBeGreaterThan(0);
      await removeSnapshot();
      expect(await installedSnapshot()).toBeNull();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('resolves a relative base address against the page address', async () => {
    const a = bundleA();
    const f = fakeFetch(serve(a));
    vi.stubGlobal('location', { href: 'https://data.example.test/cantre/app/index.html' });
    try {
      await fetchManifest('../', { fetch: f });
      expect(f.requests[0]?.url).toBe(`${BASE}manifest.json`);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('exposes DataClientError with its code', () => {
    const e = new DataClientError('HASH_MISMATCH');
    expect(e.message).toBe('HASH_MISMATCH');
    expect(e.name).toBe('DataClientError');
    expect(new DataClientError('FETCH_FAILED', 'detail').message).toBe('detail');
  });
});

describe('error reporting', () => {
  it('reports a value that is not an Error, and survives a failed clean-up', async () => {
    const strange = (() => Promise.reject('boom')) as unknown as typeof fetch; // eslint-disable-line @typescript-eslint/prefer-promise-reject-errors
    const err = await failure(fetchManifest(BASE, { fetch: strange }));
    expect(err).toEqual({ code: 'FETCH_FAILED', message: 'request failed: boom' });

    // storing fails AND removing the half-made cache fails: still one typed error
    const caches = new FakeCacheStorage();
    caches.failPutAfter = 0;
    caches.deleteFails = true;
    const b = bundleB();
    const env: Partial<ClientEnv> = { fetch: fakeFetch(serve(b)), caches };
    expect(
      (await failure(downloadSnapshot(BASE, parseManifest(b.manifest), undefined, env))).code,
    ).toBe('STORAGE_FAILED');
  });

  it('turns an asset-details file that is not gzip into INVALID_SNAPSHOT', async () => {
    const sha = (b: Uint8Array): string => createHash('sha256').update(b).digest('hex');
    const a = bundleA();
    const details = new Uint8Array([9, 9, 9, 9, 9, 9, 9, 9, 9, 9]);
    const manifest = {
      ...a.manifest,
      assetDetails: { ...a.manifest.assetDetails, sha256: sha(details), gzipBytes: details.length },
    };
    const caches = new FakeCacheStorage();
    await storeInstall(caches, parseManifest(manifest), {
      snapshotGz: a.snapshot,
      assetDetailsGz: details,
    });
    expect((await failure(loadNetwork({ caches }))).code).toBe('INVALID_SNAPSHOT');
  });
});

describe('automatic browser startup', () => {
  it('exposes verified tracks before fetching details and reuses them for the complete install', async () => {
    const a = bundleA();
    const fetch = fakeFetch(serve(a));
    const caches = new FakeCacheStorage();
    const progress: DownloadProgress[] = [];
    const onTracks = vi.fn((early: LoadedNetwork) => {
      expect(early.net.datasetVersion).toBe(a.manifest.datasetVersion);
      expect(early.net.chains.length).toBeGreaterThan(0);
      expect(early.details).toEqual({});
      expect(early.installed).toBeNull();
      expect(caches.puts).toBe(0);
      expect(fetch.requests.map((r) => r.url)).toEqual([
        `${BASE}manifest.json`,
        `${BASE}snapshot.bin.gz`,
      ]);
      expect(progress.at(-1)).toMatchObject({ file: 'snapshot', receivedBytes: a.snapshot.length });
    });
    const hooks = { onTracks, onProgress: (p: DownloadProgress) => progress.push(p) };
    const loaded = await ensureNetwork(BASE, { fetch, caches }, hooks);
    expect(onTracks).toHaveBeenCalledTimes(1);
    expect(loaded.net).toBe(onTracks.mock.calls[0]?.[0].net);
    expect(Object.keys(loaded.details).length).toBeGreaterThan(0);
    expect(loaded.installed?.datasetVersion).toBe(a.manifest.datasetVersion);
    const totalBytes = a.snapshot.length + a.assetDetails.length;
    expect(progress.at(-1)).toEqual({
      file: 'assetDetails',
      receivedBytes: totalBytes,
      totalBytes,
    });

    // A cache hit must never briefly present an incomplete or unverified local copy.
    progress.length = 0;
    const offline = await ensureNetwork(BASE, { fetch, caches }, hooks);
    expect(offline.details).toEqual(loaded.details);
    expect(fetch.requests).toHaveLength(3);
    expect(onTracks).toHaveBeenCalledTimes(1);
    expect(progress).toEqual([]);
  });

  it('refuses a snapshot format it cannot decode before downloading it', async () => {
    const a = bundleA();
    const newer = { ...a, manifest: { ...a.manifest, snapshotFormat: 2 } };
    const fetch = fakeFetch(serve(newer));
    const err = await failure(ensureNetwork(BASE, { fetch, caches: new FakeCacheStorage() }));
    expect(err.code).toBe('UNSUPPORTED_FORMAT');
    expect(fetch.requests.map((r) => r.url)).toEqual([`${BASE}manifest.json`]);
  });

  // Safari before 16.4 cannot decompress the files. That is no fault of the data or the connection.
  it('tells an old browser before it downloads the data', async () => {
    vi.stubGlobal('DecompressionStream', undefined);
    try {
      const a = bundleA();
      const fetch = fakeFetch(serve(a));
      const caches = new FakeCacheStorage();
      const start = await failure(ensureNetwork(BASE, { fetch, caches }));
      expect(start.code).toBe('UNSUPPORTED_BROWSER');
      expect(fetch.requests.map((r) => r.url)).toEqual([`${BASE}manifest.json`]);

      const manifest = parseManifest(a.manifest);
      const update = await failure(downloadSnapshot(BASE, manifest, undefined, { fetch, caches }));
      expect(update.code).toBe('UNSUPPORTED_BROWSER');
      expect(fetch.requests).toHaveLength(1);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('never exposes damaged or mismatched tracks to the early callback', async () => {
    const damaged = bundleA();
    flipByte(damaged.snapshot);
    const wrongVersion = bundleA();
    wrongVersion.manifest.datasetVersion = 'another-build';
    const onTracks = vi.fn();
    const onDetailsFailed = vi.fn();
    for (const bundle of [damaged, wrongVersion]) {
      const fetch = fakeFetch(serve(bundle));
      const caches = new FakeCacheStorage();
      await expect(
        ensureNetwork(BASE, { fetch, caches }, { onTracks, onDetailsFailed }),
      ).rejects.toMatchObject({
        code: bundle === damaged ? 'HASH_MISMATCH' : 'INVALID_SNAPSHOT',
      });
      expect(fetch.requests).toHaveLength(2);
      expect(onTracks).not.toHaveBeenCalled();
      expect(onDetailsFailed).not.toHaveBeenCalled();
      expect(caches.puts).toBe(0);
    }
  });

  it('keeps verified tracks usable in memory but never installs a partial download', async () => {
    const a = bundleA();
    const damaged = a.assetDetails.slice();
    flipByte(damaged);
    for (const assetDetails of [{ status: 503 }, { body: damaged }]) {
      const fetch = fakeFetch(serve(a, { assetDetails }));
      const caches = new FakeCacheStorage();
      const onTracks = vi.fn<(early: LoadedNetwork) => void>();
      await expect(ensureNetwork(BASE, { fetch, caches }, { onTracks })).rejects.toMatchObject({
        code: 'status' in assetDetails ? 'FETCH_FAILED' : 'HASH_MISMATCH',
      });
      expect(onTracks).toHaveBeenCalledTimes(1);
      expect(onTracks.mock.calls[0]?.[0].net.chains.length).toBeGreaterThan(0);
      expect(caches.puts).toBe(0);
      expect(await installedSnapshot({ caches })).toBeNull();
    }
  });

  it('retries only details against the original manifest, rechecking integrity and progress', async () => {
    const a = bundleA();
    const detailsUrl = BASE + a.manifest.assetDetails.path;
    const files = serve(a, { assetDetails: { status: 503 } });
    const fetch = fakeFetch(files);
    const caches = new FakeCacheStorage();
    const onTracks = vi.fn<(early: LoadedNetwork) => void>();
    const onDetailsFailed = vi.fn<(retry: RetryDetails) => void>();
    const progress: DownloadProgress[] = [];
    await expect(
      ensureNetwork(
        BASE,
        { fetch, caches },
        {
          onTracks,
          onDetailsFailed,
          onProgress: (p) => progress.push(p),
        },
      ),
    ).rejects.toMatchObject({ code: 'FETCH_FAILED' });
    const retry = onDetailsFailed.mock.calls[0]?.[0];
    if (!retry) throw new Error('missing details retry');

    const damaged = a.assetDetails.slice();
    flipByte(damaged);
    files[detailsUrl] = { body: damaged };
    await expect(retry(true)).rejects.toMatchObject({ code: 'HASH_MISMATCH' });
    expect(caches.puts).toBe(0);
    files[detailsUrl] = { body: a.assetDetails };
    const loaded = await retry(true);
    expect(onDetailsFailed).toHaveBeenCalledTimes(1);
    expect(onTracks).toHaveBeenCalledTimes(1);
    expect(loaded.net).toBe(onTracks.mock.calls[0]?.[0].net);
    expect(loaded.installed?.datasetVersion).toBe(a.manifest.datasetVersion);
    expect((await loadNetwork({ caches })).details).toEqual(loaded.details);
    // The failed retry also looked whether a newer build had replaced this one. It had not.
    expect(fetch.requests.slice(3).map((r) => r.url)).toEqual([
      detailsUrl,
      `${BASE}manifest.json`,
      detailsUrl,
    ]);
    const total = a.snapshot.length + a.assetDetails.length;
    expect(progress.at(-1)?.receivedBytes).toBe(total);
    expect(progress.every((p) => p.receivedBytes <= total)).toBe(true);
  });

  it('after a new release, loads the build that replaced this one only when asked to', async () => {
    const a = bundleA();
    const files = serve(a, { assetDetails: { status: 503 } });
    const caches = new FakeCacheStorage();
    const onTracks = vi.fn<(early: LoadedNetwork) => void>();
    const onDetailsFailed = vi.fn<(retry: RetryDetails) => void>();
    const fetch = fakeFetch(files);
    await failure(ensureNetwork(BASE, { fetch, caches }, { onTracks, onDetailsFailed }));
    const retry = onDetailsFailed.mock.calls[0]?.[0];
    if (!retry) throw new Error('missing details retry');

    // As on the live site: each build has a folder of its own, and a release removes the old one.
    const b = bundleB();
    b.manifest.snapshot.path = 'next/snapshot.bin.gz';
    b.manifest.assetDetails.path = 'next/asset-details.json.gz';
    for (const url of Object.keys(files)) files[url] = { body: new Uint8Array(), status: 404 };
    Object.assign(files, serve(b));

    // By itself a retry asks for the small file only. The whole new build is a large download.
    const before = fetch.requests.length;
    expect((await failure(retry())).code).toBe('FETCH_FAILED');
    expect(fetch.requests.slice(before).map((r) => r.url)).toEqual([
      BASE + a.manifest.assetDetails.path,
    ]);
    expect(onTracks).toHaveBeenCalledTimes(1);

    const loaded = await retry(true);
    expect(loaded.datasetVersion).toBe(b.manifest.datasetVersion);
    expect(onTracks).toHaveBeenCalledTimes(2);
    expect((await installedSnapshot({ caches }))?.datasetVersion).toBe(b.manifest.datasetVersion);
  });

  it('a retry that cannot ask for a newer build reports its own failure, and can be repeated', async () => {
    const a = bundleA();
    flipByte(a.assetDetails);
    const files = serve(a);
    const onDetailsFailed = vi.fn<(retry: RetryDetails) => void>();
    const env = { fetch: fakeFetch(files), caches: new FakeCacheStorage() };
    await failure(ensureNetwork(BASE, env, { onTracks: vi.fn(), onDetailsFailed }));
    const retry = onDetailsFailed.mock.calls[0]?.[0];
    if (!retry) throw new Error('missing details retry');

    files[`${BASE}manifest.json`] = { body: new Uint8Array(), status: 503 };
    expect((await failure(retry(true))).code).toBe('HASH_MISMATCH');
    Object.assign(files, serve(bundleA()));
    expect((await retry(true)).installed).not.toBeNull();
  });

  it('gives up a retry at once when told to, and it can be repeated', async () => {
    const a = bundleA();
    const files = serve(a, { assetDetails: { status: 503 } });
    const server = fakeFetch(files);
    let silent = false;
    const fetch: typeof globalThis.fetch = (url, options) =>
      silent
        ? new Promise((_resolve, reject) => {
            const stop = (): void => {
              reject(new Error('aborted'));
            };
            if (options?.signal?.aborted) stop();
            options?.signal?.addEventListener('abort', stop);
          })
        : server(url, options);
    const onDetailsFailed = vi.fn<(retry: RetryDetails) => void>();
    const caches = new FakeCacheStorage();
    await failure(ensureNetwork(BASE, { fetch, caches }, { onTracks: vi.fn(), onDetailsFailed }));
    const retry = onDetailsFailed.mock.calls[0]?.[0];
    if (!retry) throw new Error('missing details retry');

    vi.useFakeTimers(); // no time passes here, so nothing below ends because it has stalled
    silent = true;
    const stop = new AbortController();
    const running = failure(retry(false, stop.signal));
    stop.abort();
    expect(await running).toEqual({ code: 'FETCH_FAILED', message: 'the download was stopped' });
    // Nor does it go on to ask for a newer build.
    expect((await failure(retry(true, stop.signal))).code).toBe('FETCH_FAILED');
    expect(caches.puts).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
    vi.useRealTimers();

    silent = false;
    Object.assign(files, serve(a));
    const other = new AbortController();
    expect((await retry(false, other.signal)).installed).not.toBeNull();
  });

  it('tells a stored copy that cannot be used from no stored copy', async () => {
    const offline = fakeFetch({});
    const rejected = async (caches: FakeCacheStorage): Promise<unknown[]> => {
      const onStoredRejected = vi.fn<(code: string) => void>();
      const err = await failure(
        ensureNetwork(BASE, { fetch: offline, caches }, { onStoredRejected }),
      );
      expect(err.code).toBe('FETCH_FAILED');
      return onStoredRejected.mock.calls.flat();
    };
    expect(await rejected(new FakeCacheStorage())).toEqual([]);

    const damaged = new FakeCacheStorage();
    await installBundle(bundleA(), damaged);
    for (const entry of [...damaged.stores.values()].flatMap((store) => [...store.values()])) {
      if (entry.type === 'application/gzip') flipByte(entry.bytes);
    }
    expect(await rejected(damaged)).toEqual(['HASH_MISMATCH']);

    const a = bundleA();
    const otherFormat = new FakeCacheStorage();
    await storeInstall(otherFormat, parseManifest({ ...a.manifest, snapshotFormat: 2 }), {
      snapshotGz: a.snapshot,
      assetDetailsGz: a.assetDetails,
    });
    expect(await rejected(otherFormat)).toEqual(['UNSUPPORTED_FORMAT']);
  });

  /**
   * A release rule (docs/RELEASING.md). The app updates itself in the background, and its next
   * start may be out of coverage, with only the data that the previous release saved. So a release
   * that raises SNAPSHOT_FORMAT_VERSION, or adds a field the manifest must have, has to go on
   * reading what the release before it saved. `fixtures/format-1` is such a copy, never
   * regenerated: replace it with one in the new format only when a release that reads both has
   * been out long enough for phones to have moved to it.
   */
  it('opens the data that the previous release saved, with no connection', async () => {
    const at = new URL('./fixtures/format-1/', import.meta.url);
    const read = (name: string) => new Uint8Array(readFileSync(new URL(name, at)));
    const caches = new FakeCacheStorage();
    const manifest = parseManifest(JSON.parse(readFileSync(new URL('manifest.json', at), 'utf8')));
    await storeInstall(caches, manifest, {
      snapshotGz: read('snapshot.bin.gz'),
      assetDetailsGz: read('asset-details.json.gz'),
    });
    const loaded = await ensureNetwork(BASE, { fetch: fakeFetch({}), caches });
    expect(loaded.datasetVersion).toBe('nrwn-national-4ecefe56+cantre.0.1.1');
    expect(loaded.net.chains.length).toBeGreaterThan(0);
    // That release did not record how old the track records are.
    expect(loaded.installed).not.toHaveProperty('trackRecordYears');
  });

  it('opens saved data whose record years it cannot read, with no connection', async () => {
    const a = bundleA();
    for (const trackRecordYears of BAD_YEARS) {
      const caches = new FakeCacheStorage();
      const manifest = await installBundle(a, caches);
      const cache = await caches.open(cacheName(manifest.datasetVersion));
      const stored = {
        ...a.manifest,
        provinces: {
          ab: { packageVersion: '2.0', trackRecordYears },
          sk: { packageVersion: '2.0', trackRecordYears: { oldest: 2013, newest: 2015 } },
        },
      };
      await cache.put('https://cantre.invalid/data/manifest.json', Response.json(stored));
      const loaded = await ensureNetwork(BASE, { fetch: fakeFetch({}), caches });
      expect(loaded.installed?.packageVersions).toEqual({ ab: '2.0', sk: '2.0' });
      expect(loaded.installed?.trackRecordYears).toEqual({ sk: { oldest: 2013, newest: 2015 } });
    }
  });

  it('abandons a stalled manifest request so the app can offer Retry', async () => {
    vi.useFakeTimers();
    const fetch: typeof globalThis.fetch = (_url, options) =>
      new Promise((_resolve, reject) => {
        options?.signal?.addEventListener('abort', () => {
          reject(new Error('aborted'));
        });
      });
    const pending = failure(ensureNetwork(BASE, { fetch, caches: undefined }));
    await vi.advanceTimersByTimeAsync(30_000);
    expect(await pending).toMatchObject({ code: 'FETCH_FAILED' });
    expect(vi.getTimerCount()).toBe(0);
  });

  it('resets the stall timeout on progress and never installs a stalled transfer', async () => {
    vi.useFakeTimers();
    const caches = new FakeCacheStorage();
    const a = bundleA();
    const server = fakeFetch(serve(a));
    const aborted = vi.fn();
    const fetch: typeof globalThis.fetch = (url, options) => {
      if (url === BASE + 'manifest.json') return server(url, options);
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          setTimeout(() => {
            controller.enqueue(a.snapshot.slice(0, 5));
          }, 25_000);
          options?.signal?.addEventListener('abort', () => {
            aborted();
            controller.error(new Error('aborted'));
          });
        },
      });
      return Promise.resolve(new Response(stream));
    };
    const pending = failure(ensureNetwork(BASE, { fetch, caches }));
    await vi.advanceTimersByTimeAsync(50_000);
    expect(aborted).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(await pending).toMatchObject({ code: 'FETCH_FAILED' });
    expect(caches.puts).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('opens a working offline copy even when another version cannot be opened', async () => {
    const caches = new FakeCacheStorage();
    const good = await installBundle(bundleA(), caches);
    const broken = cacheName('unreadable');
    await caches.open(broken);
    const open = caches.open.bind(caches);
    vi.spyOn(caches, 'open').mockImplementation((name) =>
      name === broken ? Promise.reject(new Error('storage failure')) : open(name),
    );
    const fetch = fakeFetch({});
    expect((await ensureNetwork(BASE, { fetch, caches })).datasetVersion).toBe(good.datasetVersion);
    expect(fetch.requests).toEqual([]);
  });

  it('skips an unsupported cached format before decoding and tries an older copy', async () => {
    const caches = new FakeCacheStorage();
    const a = await installBundle(bundleA(), caches);
    const newer = new FakeCacheStorage();
    const b = bundleB();
    await storeInstall(newer, parseManifest({ ...b.manifest, snapshotFormat: 2 }), {
      snapshotGz: b.snapshot,
      assetDetailsGz: b.assetDetails,
    });
    caches.adopt(newer);
    await expect(loadNetwork({ caches })).rejects.toMatchObject({ code: 'UNSUPPORTED_FORMAT' });
    const fetch = fakeFetch({});
    expect((await ensureNetwork(BASE, { fetch, caches })).datasetVersion).toBe(a.datasetVersion);
    expect(fetch.requests).toEqual([]);
  });

  it('fetches and verifies on first visit, then reuses the cache without network', async () => {
    const f = fakeFetch(serve(bundleA()));
    const caches = new FakeCacheStorage();
    const loaded = await ensureNetwork(BASE, { fetch: f, caches });
    expect(loaded.net.chains.length).toBeGreaterThan(0);
    expect(loaded.installed).toEqual(await installedSnapshot({ caches }));
    expect(f.requests).toHaveLength(3);
    const offline = fakeFetch({});
    expect((await ensureNetwork(BASE, { fetch: offline, caches })).datasetVersion).toBe(
      loaded.datasetVersion,
    );
    expect(offline.requests).toHaveLength(0);
  });
  it('works online when cache storage is unavailable or writes exceed quota', async () => {
    const caches = new FakeCacheStorage();
    caches.failPutAfter = 0;
    for (const storage of [undefined, caches]) {
      const f = fakeFetch(serve(bundleA()));
      const loaded = await ensureNetwork(BASE, { fetch: f, caches: storage });
      expect(loaded.net.chains.length).toBeGreaterThan(0);
      expect(loaded.installed).toBeNull();
      expect(f.requests).toHaveLength(3);
    }
  });
  it('works online in a browser that forbids even looking at cache storage', async () => {
    vi.stubGlobal('fetch', fakeFetch(serve(bundleA())));
    Object.defineProperty(globalThis, 'caches', {
      configurable: true,
      get: () => {
        throw new DOMException('The operation is insecure.', 'SecurityError');
      },
    });
    try {
      const loaded = await ensureNetwork(BASE);
      expect(loaded.net.chains.length).toBeGreaterThan(0);
      expect(loaded.installed).toBeNull();
    } finally {
      Reflect.deleteProperty(globalThis, 'caches');
      vi.unstubAllGlobals();
    }
  });
  it('still refuses tampered bytes when running without storage', async () => {
    const a = bundleA();
    const files = serve(a);
    flipByte(a.snapshot);
    files[`${BASE}${a.manifest.snapshot.path}`] = { body: a.snapshot };
    await expect(
      ensureNetwork(BASE, { fetch: fakeFetch(files), caches: undefined }),
    ).rejects.toMatchObject({ code: 'HASH_MISMATCH' });
  });
});

it('automatic startup tolerates a present but blocked storage API', async () => {
  const caches = new FakeCacheStorage();
  vi.spyOn(caches, 'keys').mockRejectedValue(new DOMException('blocked', 'SecurityError'));
  const f = fakeFetch(serve(bundleA()));
  expect((await ensureNetwork(BASE, { fetch: f, caches })).net.chains.length).toBeGreaterThan(0);
});

it('automatic startup falls back to an older intact cache when the newest is corrupt and offline', async () => {
  const old = new FakeCacheStorage();
  const a = bundleA();
  await installBundle(a, old);
  const recent = new FakeCacheStorage();
  const b = bundleB();
  await installBundle(b, recent);
  const entry = [...(recent.stores.get(cacheName(b.manifest.datasetVersion))?.values() ?? [])].find(
    (x) => x.bytes.length === b.snapshot.length,
  );
  if (!entry) throw new Error('missing fixture snapshot');
  flipByte(entry.bytes);
  old.adopt(recent);
  const f = fakeFetch({});
  const loaded = await ensureNetwork(BASE, { fetch: f, caches: old });
  expect(loaded.datasetVersion).toBe(a.manifest.datasetVersion);
  // The offline screen must identify the usable copy, not the newer damaged one.
  expect(loaded.installed?.datasetVersion).toBe(a.manifest.datasetVersion);
  expect(f.requests).toHaveLength(0);
});
