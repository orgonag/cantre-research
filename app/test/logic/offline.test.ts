import { describe, expect, it, vi } from 'vitest';
import { CoreInputError } from '@cantre/core';
import { DataClientError, parseManifest } from '@cantre/data-client';
import type { InstalledSnapshot, LoadedNetwork, Manifest } from '@cantre/data-client';
import {
  DATA_BASE_URL,
  IDLE,
  cannotLayOut,
  dataClientDeps,
  dataNotice,
  downloadBytes,
  errorMessageKey,
  formatMegabytes,
  offlineReducer,
  readManifest,
  remedyFor,
  retryDelayMs,
  storedData,
  runDownload,
  updateAvailable,
  withRecordYears,
} from '../../src/logic/offline.js';
import type {
  DataSituation,
  OfflineDeps,
  OfflineEvent,
  OfflineState,
} from '../../src/logic/offline.js';
import { BASE, envOf, fakeServer, goldenBundle, memoryCaches } from './dataFakes.js';

const manifestOf = (over: Record<string, unknown> = {}): Manifest =>
  parseManifest({ ...goldenBundle().manifest, ...over });

/** What the device would report after installing the build of `manifest`. */
const installedFrom = (manifest: Manifest): InstalledSnapshot => ({
  datasetVersion: manifest.datasetVersion,
  snapshotDate: manifest.snapshotDate,
  bytes: downloadBytes(manifest),
  packageVersions: {},
  sha256: { snapshot: manifest.snapshot.sha256, assetDetails: manifest.assetDetails.sha256 },
});

describe('size of the download', () => {
  it('adds the two gzip sizes of the manifest', () => {
    const m = manifestOf();
    expect(downloadBytes(m)).toBe(m.snapshot.gzipBytes + m.assetDetails.gzipBytes);
  });

  it('shows megabytes (1 MB = 1,000,000 bytes) to one decimal, rounded UP', () => {
    expect(formatMegabytes(3_400_000, 'en')).toBe('3.4');
    expect(formatMegabytes(3_400_001, 'en')).toBe('3.5'); // never understates
    expect(formatMegabytes(3_399_999, 'en')).toBe('3.4');
    expect(formatMegabytes(12_000_000, 'en')).toBe('12.0');
  });

  it('never shows 0.0 MB for a real download, and uses the French decimal comma', () => {
    expect(formatMegabytes(1, 'en')).toBe('0.1');
    expect(formatMegabytes(0, 'en')).toBe('0.0');
    expect(formatMegabytes(3_400_001, 'fr')).toBe('3,5');
  });
});

describe('the download state machine', () => {
  const run = (events: readonly OfflineEvent[], from: OfflineState = IDLE): OfflineState =>
    events.reduce(offlineReducer, from);

  it('goes idle, downloading, verifying, ready', () => {
    expect(IDLE).toEqual({ kind: 'idle' });
    const downloading = run([{ type: 'start', totalBytes: 1000 }]);
    expect(downloading).toEqual({ kind: 'downloading', receivedBytes: 0, totalBytes: 1000 });
    expect(run([{ type: 'progress', receivedBytes: 500, totalBytes: 1000 }], downloading)).toEqual({
      kind: 'downloading',
      receivedBytes: 500,
      totalBytes: 1000,
    });
    const verifying = run([{ type: 'verifying' }], downloading);
    expect(verifying).toEqual({ kind: 'verifying' });
    expect(
      run([{ type: 'done', datasetVersion: 'v1', snapshotDate: '2026-10-25' }], verifying),
    ).toEqual({ kind: 'ready', datasetVersion: 'v1', snapshotDate: '2026-10-25' });
  });

  it('moves to verifying when the last byte arrives', () => {
    const s = run([
      { type: 'start', totalBytes: 1000 },
      { type: 'progress', receivedBytes: 1000, totalBytes: 1000 },
    ]);
    expect(s).toEqual({ kind: 'verifying' });
  });

  it('keeps the same state object when the whole-percent progress has not changed', () => {
    const a = run([
      { type: 'start', totalBytes: 10_000 },
      { type: 'progress', receivedBytes: 150, totalBytes: 10_000 },
    ]);
    const b = offlineReducer(a, { type: 'progress', receivedBytes: 190, totalBytes: 10_000 });
    expect(b).toBe(a);
    const c = offlineReducer(a, { type: 'progress', receivedBytes: 250, totalBytes: 10_000 });
    expect(c).not.toBe(a);
  });

  it('ends in error with a code, and a retry starts again', () => {
    const failed = run([
      { type: 'start', totalBytes: 1000 },
      { type: 'fail', code: 'HASH_MISMATCH' },
    ]);
    expect(failed).toEqual({ kind: 'error', code: 'HASH_MISMATCH' });
    expect(run([{ type: 'start', totalBytes: 1000 }], failed).kind).toBe('downloading');
  });

  it('ignores events that do not fit the current state', () => {
    expect(offlineReducer(IDLE, { type: 'progress', receivedBytes: 1, totalBytes: 2 })).toBe(IDLE);
    expect(offlineReducer(IDLE, { type: 'verifying' })).toBe(IDLE);
    expect(offlineReducer(IDLE, { type: 'done', datasetVersion: 'v', snapshotDate: 'd' })).toBe(
      IDLE,
    );
    expect(offlineReducer(IDLE, { type: 'fail', code: 'FETCH_FAILED' })).toBe(IDLE);
    const busy = run([{ type: 'start', totalBytes: 10 }]);
    expect(offlineReducer(busy, { type: 'start', totalBytes: 10 })).toBe(busy);
    const ready: OfflineState = { kind: 'ready', datasetVersion: 'v', snapshotDate: 'd' };
    expect(offlineReducer(ready, { type: 'fail', code: 'FETCH_FAILED' })).toBe(ready);
    expect(run([{ type: 'start', totalBytes: 10 }], ready).kind).toBe('downloading');
  });

  it('can be reset to idle', () => {
    expect(offlineReducer({ kind: 'error', code: 'FETCH_FAILED' }, { type: 'reset' })).toBe(IDLE);
    const busy = run([{ type: 'start', totalBytes: 10 }]);
    expect(offlineReducer(busy, { type: 'reset' })).toBe(busy); // not while a download runs
  });
});

describe('error messages', () => {
  it('offers a button only when it can help', () => {
    expect(remedyFor('FETCH_FAILED')).toBe('retry');
    expect(remedyFor('UNSUPPORTED_FORMAT')).toBe('updateApp');
    expect(remedyFor('UNSUPPORTED_BROWSER')).toBe('none');
  });

  it('counts a browser without the unit dvh as too old', () => {
    const browser = (...units: string[]) => ({
      supports: (_property: string, value: string) => units.includes(value.replace(/^\d+/, '')),
    });
    expect(cannotLayOut(browser('px', 'vh', 'dvh'))).toBe(false);
    expect(cannotLayOut(browser('px', 'vh'))).toBe(true);
  });

  it('has a catalogue message for the data-client codes, INVALID_SNAPSHOT and a fallback', () => {
    expect(errorMessageKey('HASH_MISMATCH')).toBe('error.HASH_MISMATCH');
    expect(errorMessageKey('STORAGE_FAILED')).toBe('error.STORAGE_FAILED');
    expect(errorMessageKey('INVALID_SNAPSHOT')).toBe('error.INVALID_SNAPSHOT');
    expect(errorMessageKey('SOMETHING_ELSE')).toBe('error.UNEXPECTED');
  });
});

describe('storedData', () => {
  const installed = installedFrom(manifestOf());
  it('says damaged when a copy was found but could not be used', () => {
    expect(storedData(null, 'HASH_MISMATCH')).toEqual({ kind: 'damaged', code: 'HASH_MISMATCH' });
    expect(storedData(installed, 'INVALID_SNAPSHOT').kind).toBe('damaged');
  });
  it('says installed or none otherwise', () => {
    expect(storedData(installed, null)).toEqual({ kind: 'installed' });
    expect(storedData(null, null)).toEqual({ kind: 'none' });
  });
});

describe('updateAvailable', () => {
  const installed = installedFrom(manifestOf());
  it('is true when the manifest names another dataset version', () => {
    expect(updateAvailable(installed, manifestOf())).toBe(false);
    expect(updateAvailable(installed, manifestOf({ datasetVersion: 'v2' }))).toBe(true);
    expect(updateAvailable(null, manifestOf())).toBe(false); // nothing installed: first run, not an update
  });
  it('is true when either file was rebuilt under the same version', () => {
    const { snapshot, assetDetails } = manifestOf();
    const sha256 = 'f'.repeat(64);
    const rebuilt = [
      { snapshot: { ...snapshot, sha256 } },
      { assetDetails: { ...assetDetails, sha256 } },
    ];
    for (const file of rebuilt) expect(updateAvailable(installed, manifestOf(file))).toBe(true);
  });
});

describe('the years of the track records', () => {
  const trackRecordYears = { ab: { oldest: 2016, newest: 2016 } };
  const latest: Manifest = { ...manifestOf(), trackRecordYears };
  const saved = installedFrom(latest); // without them, as the app of the release before saved it

  it('come from the server when the saved copy of the same build lacks them', () => {
    expect(withRecordYears(saved, latest)).toEqual({ ...saved, trackRecordYears });
  });
  it('are not taken from another build, or made up', () => {
    expect(withRecordYears(saved, { ...latest, datasetVersion: 'v2' })).toBe(saved);
    expect(withRecordYears(saved, null)).toBe(saved);
    const provinces = { ab: { packageVersion: '2.0' } };
    expect(withRecordYears(saved, manifestOf({ provinces }))).toBe(saved);
    expect(withRecordYears(null, latest)).toBeNull();
  });
  it('stay as they were saved while the server is not heard', () => {
    const complete = { ...saved, trackRecordYears };
    expect(withRecordYears(complete, null)).toBe(complete);
  });
});

describe('what the main screen says about the data', () => {
  const installed = installedFrom(manifestOf());
  const settled: DataSituation = {
    phase: 'ready',
    code: null,
    rejected: null,
    details: 'ready',
    installed,
    latest: manifestOf(),
    app: 'saved',
    putOff: [],
  };
  const kind = (over: Partial<DataSituation>) => dataNotice({ ...settled, ...over })?.kind;

  it('nothing, when the data is in use, saved and the newest known', () => {
    expect(dataNotice(settled)).toBeNull();
    expect(dataNotice({ ...settled, latest: null })).toBeNull(); // not asked yet, or offline
  });
  it('that nothing is saved until the asset details have arrived too', () => {
    const inMemory = { installed: null, latest: null };
    expect(kind({ phase: 'loading', details: 'pending', ...inMemory })).toBe('loading');
    expect(kind({ details: 'pending', ...inMemory })).toBe('details');
    expect(kind({ details: 'failed', ...inMemory })).toBe('incomplete');
    expect(kind({ details: 'ready', ...inMemory })).toBe('notSaved'); // the browser refused
  });
  it('why there is none, and whether a saved copy was found but could not be used', () => {
    const none = { phase: 'unavailable', code: 'FETCH_FAILED', installed: null } as const;
    expect(dataNotice({ ...settled, ...none })).toEqual({
      kind: 'failed',
      code: 'FETCH_FAILED',
      rejected: null,
    });
    expect(dataNotice({ ...settled, ...none, rejected: 'HASH_MISMATCH' })).toEqual({
      kind: 'failed',
      code: 'FETCH_FAILED',
      rejected: 'HASH_MISMATCH',
    });
  });
  it('only that there is none, after the user removed it', () => {
    expect(kind({ phase: 'removed', installed: null, rejected: 'HASH_MISMATCH' })).toBe('removed');
  });
  it('that it is not saved for offline use when the app itself is not', () => {
    expect(kind({ app: 'failed' })).toBe('notSaved');
    expect(kind({ app: 'unavailable', latest: manifestOf({ datasetVersion: 'v2' }) })).toBe(
      'notSaved',
    );
    expect(kind({ app: 'pending' })).toBeUndefined(); // still being saved, as on every first visit
  });
  it('that newer data can be downloaded', () => {
    expect(kind({ latest: manifestOf({ datasetVersion: 'v2' }) })).toBe('newer');
  });
  it('nothing the user has put off, and then the next thing there is to say', () => {
    const both = { app: 'unavailable', latest: manifestOf({ datasetVersion: 'v2' }) } as const;
    const first = dataNotice({ ...settled, ...both });
    const topicOf = (notice: typeof first): string =>
      notice?.kind === 'notSaved' || notice?.kind === 'newer' ? notice.topic : '';
    expect(first?.kind).toBe('notSaved');
    const second = dataNotice({ ...settled, ...both, putOff: [topicOf(first)] });
    expect(second?.kind).toBe('newer');
    const putOff = [topicOf(first), topicOf(second)];
    expect(kind({ ...both, putOff })).toBeUndefined();

    // A build that is newer still is news again.
    const { snapshot } = manifestOf();
    const third = manifestOf({ snapshot: { ...snapshot, sha256: 'b'.repeat(64) } });
    expect(kind({ ...both, putOff, latest: third })).toBe('newer');
  });
});

describe('automatic retries of the asset details', () => {
  it('wait longer each time, up to five minutes', () => {
    expect([1, 2, 3, 4].map(retryDelayMs)).toEqual([5_000, 10_000, 20_000, 40_000]);
    expect(retryDelayMs(50)).toBe(300_000);
  });
});

/** Fake deps; each can be overridden. `log` records calls in order. */
function fakeDeps(over: Partial<OfflineDeps> = {}): { deps: OfflineDeps; log: string[] } {
  const log: string[] = [];
  const loaded = { datasetVersion: 'v2', snapshotDate: '2026-12-01' } as unknown as LoadedNetwork;
  const deps: OfflineDeps = {
    baseUrl: DATA_BASE_URL,
    fetchManifest: () => {
      log.push('manifest');
      return Promise.resolve(manifestOf());
    },
    downloadSnapshot: (_base, _manifest, onProgress) => {
      log.push('download');
      onProgress?.({ file: 'snapshot', receivedBytes: 10, totalBytes: 100 });
      onProgress?.({ file: 'assetDetails', receivedBytes: 100, totalBytes: 100 });
      return Promise.resolve();
    },
    loadNetwork: () => {
      log.push('load');
      return Promise.resolve(loaded);
    },
    installedSnapshot: () => Promise.resolve(null),
    removeSnapshot: () => {
      log.push('remove');
      return Promise.resolve();
    },
    ...over,
  };
  return { deps, log };
}

/** Runs the download and returns the loaded network, every state reached and the last one. */
async function drive(deps: OfflineDeps, manifest: Manifest) {
  const states: OfflineState[] = [];
  let state: OfflineState = IDLE;
  const loaded = await runDownload(deps, manifest, (event) => {
    state = offlineReducer(state, event);
    states.push(state);
  });
  return { loaded, states, last: state };
}

describe('runDownload', () => {
  it('downloads, then verifies by loading, then is ready, in that order', async () => {
    const { deps, log } = fakeDeps();
    const { loaded, states, last } = await drive(deps, manifestOf());
    expect(log).toEqual(['download', 'load']);
    expect(states.map((s) => s.kind)).toEqual([
      'downloading', // start
      'downloading', // 10%
      'verifying', // all bytes in
      'verifying', // loading (verify event)
      'ready',
    ]);
    expect(last).toEqual({ kind: 'ready', datasetVersion: 'v2', snapshotDate: '2026-12-01' });
    expect(loaded?.datasetVersion).toBe('v2');
  });

  it('reports a failed download as error(code), loads nothing and removes nothing', async () => {
    const { deps, log } = fakeDeps({
      downloadSnapshot: () => Promise.reject(new DataClientError('FETCH_FAILED')),
    });
    const { loaded, last } = await drive(deps, manifestOf());
    expect(last).toEqual({ kind: 'error', code: 'FETCH_FAILED' });
    expect(loaded).toBeNull();
    expect(log).toEqual([]);
  });

  it('HASH_MISMATCH is an error, the old version stays loaded and installed (Review Focus 4)', async () => {
    const { deps, log } = fakeDeps({
      downloadSnapshot: () => Promise.reject(new DataClientError('HASH_MISMATCH')),
    });
    const { loaded, last } = await drive(deps, manifestOf());
    expect(last).toEqual({ kind: 'error', code: 'HASH_MISMATCH' });
    expect(loaded).toBeNull(); // the caller keeps its current network and session
    expect(log).not.toContain('load'); // never decoded
    expect(log).not.toContain('remove'); // never deleted
  });

  it('names an undecodable snapshot INVALID_SNAPSHOT and anything else UNEXPECTED', async () => {
    const bad = fakeDeps({
      loadNetwork: () => Promise.reject(new CoreInputError('INVALID_SNAPSHOT', 'byte 0: bad')),
    });
    expect((await drive(bad.deps, manifestOf())).last).toEqual({
      kind: 'error',
      code: 'INVALID_SNAPSHOT',
    });
    const odd = fakeDeps({ downloadSnapshot: () => Promise.reject(new Error('boom')) });
    expect((await drive(odd.deps, manifestOf())).last).toEqual({
      kind: 'error',
      code: 'UNEXPECTED',
    });
  });
});

describe('readManifest', () => {
  it('returns the manifest, or the error code', async () => {
    const ok = await readManifest(fakeDeps().deps);
    expect(ok.kind).toBe('manifest');
    const bad = await readManifest(
      fakeDeps({ fetchManifest: () => Promise.reject(new DataClientError('MANIFEST_INVALID')) })
        .deps,
    );
    expect(bad).toEqual({ kind: 'error', code: 'MANIFEST_INVALID' });
  });
});

describe('with the real data client (golden national bundle)', () => {
  const served = (g: ReturnType<typeof goldenBundle>, manifest: unknown) =>
    fakeServer(manifest, {
      [g.manifest.snapshot.path]: g.snapshot,
      [g.manifest.assetDetails.path]: g.assetDetails,
    });

  it('first run: the real DATA_BASE_URL reaches the fetched URLs, one download, then loaded', async () => {
    expect(DATA_BASE_URL).toBe('data/');
    const g = goldenBundle();
    const server = served(g, g.manifest);
    // No base override: the default constant must be what the data client resolves, against the
    // page address, into the fetched URLs.
    vi.stubGlobal('location', { href: 'https://app.example.test/index.html' });
    const deps = dataClientDeps(envOf(server.fetch, memoryCaches()));
    expect(deps.baseUrl).toBe(DATA_BASE_URL);
    const read = await readManifest(deps);
    expect(read.kind).toBe('manifest');
    if (read.kind !== 'manifest') {
      return;
    }
    const { loaded, last } = await drive(deps, read.manifest);
    expect(last.kind).toBe('ready');
    expect(loaded?.datasetVersion).toBe(g.manifest.datasetVersion);
    vi.unstubAllGlobals();
    expect(server.urls).toEqual([
      `${BASE}manifest.json`,
      `${BASE}${g.manifest.snapshot.path}`,
      `${BASE}${g.manifest.assetDetails.path}`,
    ]);
  });

  it('a tampered update fails with HASH_MISMATCH and the installed version still loads', async () => {
    const g = goldenBundle();
    const caches = memoryCaches();
    const first = await drive(
      dataClientDeps(envOf(served(g, g.manifest).fetch, caches), BASE),
      parseManifest(g.manifest),
    );
    expect(first.last.kind).toBe('ready');

    // A newer build whose snapshot file arrives altered (one byte changed).
    const next = { ...g.manifest, datasetVersion: 'newer', snapshotDate: '2027-01-01' };
    const tampered = g.snapshot.slice();
    tampered[tampered.length - 9] = (tampered[tampered.length - 9] ?? 0) ^ 0xff;
    const bad = fakeServer(next, {
      [g.manifest.snapshot.path]: tampered,
      [g.manifest.assetDetails.path]: g.assetDetails,
    });
    const deps = dataClientDeps(envOf(bad.fetch, caches), BASE);
    const second = await drive(deps, parseManifest(next));
    expect(second.last).toEqual({ kind: 'error', code: 'HASH_MISMATCH' });
    expect(second.loaded).toBeNull();
    expect((await deps.installedSnapshot())?.datasetVersion).toBe(g.manifest.datasetVersion);
    expect((await deps.loadNetwork()).datasetVersion).toBe(g.manifest.datasetVersion);

    // The same version offered again downloads nothing: an intact install is never rewritten.
    const again = fakeServer(g.manifest, {});
    const third = await drive(
      dataClientDeps(envOf(again.fetch, caches), BASE),
      parseManifest(g.manifest),
    );
    expect(third.last.kind).toBe('ready');
    expect(again.urls).toEqual([]);
  });

  it('an update that hashes right but does not decode fails and the installed version stays', async () => {
    const g = goldenBundle();
    const caches = memoryCaches();
    await drive(
      dataClientDeps(envOf(served(g, g.manifest).fetch, caches), BASE),
      parseManifest(g.manifest),
    );

    // The files hash as the manifest says, but the snapshot inside is another build's, so it
    // cannot be this one: the data client decodes before storing and refuses it.
    const next = { ...g.manifest, datasetVersion: 'newer', snapshotDate: '2027-01-01' };
    const deps = dataClientDeps(envOf(served(g, next).fetch, caches), BASE);
    const second = await drive(deps, parseManifest(next));
    expect(second.last).toEqual({ kind: 'error', code: 'INVALID_SNAPSHOT' });
    expect(second.loaded).toBeNull();
    expect((await deps.installedSnapshot())?.datasetVersion).toBe(g.manifest.datasetVersion);
    expect((await deps.loadNetwork()).datasetVersion).toBe(g.manifest.datasetVersion);
  });

  it('an update in a snapshot format this app cannot read downloads nothing', async () => {
    const g = goldenBundle();
    const caches = memoryCaches();
    await drive(
      dataClientDeps(envOf(served(g, g.manifest).fetch, caches), BASE),
      parseManifest(g.manifest),
    );
    const next = { ...g.manifest, datasetVersion: 'newer', snapshotFormat: 2 };
    const server = served(g, next);
    const deps = dataClientDeps(envOf(server.fetch, caches), BASE);
    const second = await drive(deps, parseManifest(next));
    expect(second.last).toEqual({ kind: 'error', code: 'UNSUPPORTED_FORMAT' });
    expect(errorMessageKey('UNSUPPORTED_FORMAT')).toBe('error.UNSUPPORTED_FORMAT');
    expect(server.urls).toEqual([]);
    expect((await deps.loadNetwork()).datasetVersion).toBe(g.manifest.datasetVersion);
  });

  it('removeSnapshot returns to nothing installed', async () => {
    const g = goldenBundle();
    const deps = dataClientDeps(envOf(served(g, g.manifest).fetch, memoryCaches()), BASE);
    await drive(deps, parseManifest(g.manifest));
    expect(await deps.installedSnapshot()).not.toBeNull();
    await deps.removeSnapshot();
    expect(await deps.installedSnapshot()).toBeNull();
  });
});
