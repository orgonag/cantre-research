import { CoreInputError, SNAPSHOT_FORMAT_VERSION, networkFromSnapshot } from '@cantre/core';
import type { NetworkView } from '@cantre/core';
import { DataClientError, errorText } from './errors.js';
import { parseManifest } from './manifest.js';
import type { FileRef, Manifest, RecordYears } from './manifest.js';
import { stallGuard } from './stall.js';
import { cacheName, findInstalled, install, readFiles, removeAll } from './store.js';
import type { CacheStorageLike, Installed, InstalledFiles } from './store.js';

/**
 * Downloads, verifies, caches and loads the national snapshot (M4 decision D1).
 *
 * Privacy: the client makes exactly three kinds of request, all GET, with no cookies, no
 * referrer and no query string: the manifest, the snapshot and the asset-details file, at
 * `baseUrl` + the manifest's file paths. The URLs contain nothing about the user or where they
 * are; the same files go to everyone. No fix, position or trace is read, sent or stored here.
 *
 * Integrity: a file is checked against the manifest's size and SHA-256 BEFORE it is stored and
 * before it is decoded. A short, long, interrupted or tampered download is rejected and the
 * previously installed version stays in use. A download that hashes correctly is then decoded
 * in full, still before it is stored, so a build this app cannot decode never replaces a
 * working install (Review Focus 4). Order: format check, download, hash, decode, store (manifest
 * last), delete the older versions.
 */

/** The browser (or test) services the client uses. Defaults to the globals at call time. */
export type ClientEnv = {
  readonly fetch: typeof fetch;
  readonly caches: CacheStorageLike | undefined;
};

/** Download progress: bytes received so far over both files, and the total to receive. */
export type DownloadProgress = {
  readonly file: 'snapshot' | 'assetDetails';
  readonly receivedBytes: number;
  readonly totalBytes: number;
};

/** Source attributes of every asset, by asset id, for display when an asset is tapped. */
export type AssetDetails = Readonly<
  Record<string, { readonly layer: string; readonly attrs: Readonly<Record<string, string>> }>
>;

/** What `installedSnapshot` reports. `bytes` is the gzip size stored on the device (both files). */
export type InstalledSnapshot = {
  readonly datasetVersion: string;
  readonly snapshotDate: string;
  readonly bytes: number;
  /** NRWN package version of each province, by lower-case province code, as the manifest lists them. */
  readonly packageVersions: Readonly<Record<string, string>>;
  /** How old the track records are, by lower-case province code (`Manifest.trackRecordYears`).
   * Also absent when an older release of the app, which did not read the field, saved the data. */
  readonly trackRecordYears?: Readonly<Record<string, RecordYears>>;
  /** SHA-256 of the two stored files, as the manifest gives them. */
  readonly sha256: { readonly snapshot: string; readonly assetDetails: string };
};

/** The loaded data. Times are milliseconds. */
export type LoadedNetwork = {
  readonly net: NetworkView;
  readonly details: AssetDetails;
  /** The verified copy actually used at load time, or null for an in-memory-only session. */
  readonly installed: InstalledSnapshot | null;
  readonly datasetVersion: string;
  /** Names the build exactly: SHA-256 of its snapshot file. A dataset version could be built twice. */
  readonly build: string;
  readonly snapshotDate: string;
  readonly attribution: string;
  /** Time to gunzip the snapshot. */
  readonly gunzipMs: number;
  /** Time spent in `networkFromSnapshot`. */
  readonly decodeMs: number;
};

/** A cached load returns the complete result directly. These callbacks apply only to downloads,
 * except the first. */
export type StartupHooks = {
  /** A stored copy was found but cannot be used, with the reason's code. Another copy or a
   * download may still succeed. Never called when nothing is stored. */
  readonly onStoredRejected?: (code: string) => void;
  /** Verified rail geometry and calibration, before the detail request. No offline copy yet. */
  readonly onTracks?: (loaded: LoadedNetwork) => void;
  /** Cumulative compressed bytes received across the two national files. */
  readonly onProgress?: (progress: DownloadProgress) => void;
  /** After onTracks, a failed detail request or decode leaves a retry.
   * Release it after success or on leaving the session to free the compressed snapshot. */
  readonly onDetailsFailed?: (retry: RetryDetails) => void;
};

/**
 * Asks again for the asset details of the same build. A release removes the files of the build
 * before it, so a page that was open meanwhile can never get them. With `orNewer` a failed
 * attempt then loads the build that the server has now, from the start. That is a whole download,
 * and it replaces the network in use, so set it only when the user has asked for the retry.
 * `signal` breaks the request for the details off (`FETCH_FAILED`). What has arrived by then is
 * still decoded and stored, so wait for the promise in either case.
 */
export type RetryDetails = (orNewer?: boolean, signal?: AbortSignal) => Promise<LoadedNetwork>;

const REQUEST_INIT: RequestInit = {
  method: 'GET',
  cache: 'no-cache', // revalidate, so a rebuilt file is seen
  credentials: 'omit',
  referrerPolicy: 'no-referrer',
};

function envOf(env: Partial<ClientEnv> | undefined): ClientEnv {
  const g = globalThis as { caches?: CacheStorageLike };
  let caches: CacheStorageLike | undefined;
  try {
    caches = env !== undefined && 'caches' in env ? env.caches : g.caches;
  } catch {
    caches = undefined;
  }
  return {
    fetch: env?.fetch ?? globalThis.fetch.bind(globalThis),
    caches,
  };
}

function storageOf(env: ClientEnv): CacheStorageLike {
  if (env.caches === undefined) {
    throw new DataClientError('STORAGE_FAILED', 'this browser has no Cache Storage');
  }
  return env.caches;
}

/** `baseUrl` + `path`, as one URL. `baseUrl` may lack a trailing slash. */
function urlFor(baseUrl: string, path: string): string {
  const base = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`;
  const page = (globalThis as { location?: { href?: string } }).location?.href;
  try {
    return new URL(path, new URL(base, page)).href;
  } catch {
    throw new DataClientError('FETCH_FAILED', 'the data address is not a valid URL');
  }
}

async function get<T>(
  env: ClientEnv,
  url: string,
  read: (res: Response, progress: () => void) => Promise<T>,
  signal?: AbortSignal,
): Promise<T> {
  const guard = stallGuard(signal);
  try {
    const res = await env.fetch(url, { ...REQUEST_INIT, signal: guard.signal });
    if (!res.ok) {
      throw new DataClientError('FETCH_FAILED', `the server answered ${String(res.status)}`);
    }
    guard.progress();
    return await read(res, guard.progress);
  } catch (e) {
    if (guard.signal.aborted) {
      const why = signal?.aborted ? 'was stopped' : 'stalled';
      throw new DataClientError('FETCH_FAILED', `the download ${why}`);
    }
    if (e instanceof DataClientError) throw e;
    throw new DataClientError('FETCH_FAILED', `request failed: ${errorText(e)}`);
  } finally {
    guard.end();
  }
}

/**
 * Fetches and validates the manifest at `<baseUrl>/manifest.json`.
 * Throws `FETCH_FAILED` (no answer, or not a success status) or `MANIFEST_INVALID`.
 */
export async function fetchManifest(baseUrl: string, env?: Partial<ClientEnv>): Promise<Manifest> {
  return get(envOf(env), urlFor(baseUrl, 'manifest.json'), async (res) => {
    let json: unknown;
    try {
      json = await res.json();
    } catch (e) {
      if (!(e instanceof SyntaxError)) throw e;
      throw new DataClientError('MANIFEST_INVALID', 'manifest: not valid JSON');
    }
    return parseManifest(json);
  });
}

/**
 * Reads a response body to the end, counting bytes, and rejects it unless it is exactly
 * `ref.gzipBytes` long. A stream that errors, ends early or runs long throws `FETCH_FAILED`
 * here, before anything is hashed or stored.
 */
async function readBody(
  res: Response,
  ref: FileRef,
  onChunk: (n: number) => void,
): Promise<Uint8Array> {
  const chunks: Uint8Array[] = [];
  let received = 0;
  const take = (chunk: Uint8Array): void => {
    received += chunk.length;
    if (received > ref.gzipBytes) {
      throw new DataClientError('FETCH_FAILED', `${ref.path} is longer than the manifest says`);
    }
    chunks.push(chunk);
    onChunk(chunk.length);
  };
  try {
    if (res.body === null) {
      take(new Uint8Array(await res.arrayBuffer()));
    } else {
      const reader = res.body.getReader();
      for (;;) {
        const chunk = (await reader.read()) as ReadResult;
        if (chunk.done) {
          break;
        }
        try {
          take(chunk.value);
        } catch (e) {
          await reader.cancel(); // stop the download; the error below is what the caller sees
          throw e;
        }
      }
    }
  } catch (e) {
    if (e instanceof DataClientError) {
      throw e;
    }
    throw new DataClientError(
      'FETCH_FAILED',
      `download of ${ref.path} was interrupted: ${errorText(e)}`,
    );
  }
  if (received !== ref.gzipBytes) {
    throw new DataClientError(
      'FETCH_FAILED',
      `${ref.path} is incomplete: ${String(received)} of ${String(ref.gzipBytes)} bytes`,
    );
  }
  const out = new Uint8Array(received);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.length;
  }
  return out;
}

/** One `reader.read()` result: a chunk, or the end. */
type ReadResult = { done: true; value?: undefined } | { done: false; value: Uint8Array };

/** Lower-case hex SHA-256 of `bytes` (Web Crypto; needs a secure context). */
async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const subtle = (globalThis as { crypto?: { subtle?: Subtle } }).crypto?.subtle;
  if (subtle === undefined) {
    throw new DataClientError('FETCH_FAILED', 'SHA-256 is not available here (needs HTTPS)');
  }
  const digest = await subtle.digest('SHA-256', bytes as Uint8Array<ArrayBuffer>);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

/** Throws `HASH_MISMATCH` unless the SHA-256 of `bytes` is the manifest's. */
async function verify(bytes: Uint8Array, ref: FileRef): Promise<void> {
  if ((await sha256Hex(bytes)) !== ref.sha256) {
    throw new DataClientError('HASH_MISMATCH', `${ref.path} does not match the manifest`);
  }
}

/** Refuses what this browser or this app cannot read, before any of it is downloaded. */
function requireReadable(manifest: Manifest): void {
  if ((globalThis as { DecompressionStream?: unknown }).DecompressionStream === undefined) {
    throw new DataClientError('UNSUPPORTED_BROWSER', 'this browser cannot decompress the data');
  }
  if (manifest.snapshotFormat !== SNAPSHOT_FORMAT_VERSION) {
    throw new DataClientError(
      'UNSUPPORTED_FORMAT',
      `snapshot format ${String(manifest.snapshotFormat)} is not supported (this app reads ${String(SNAPSHOT_FORMAT_VERSION)})`,
    );
  }
}

/** The first visit, retries and explicit updates share the same checks and timeout policy. */
function fileDownloader(
  env: ClientEnv,
  baseUrl: string,
  manifest: Manifest,
  onProgress?: (p: DownloadProgress) => void,
) {
  const totalBytes = manifest.snapshot.gzipBytes + manifest.assetDetails.gzipBytes;
  return async (file: DownloadProgress['file'], signal?: AbortSignal): Promise<Uint8Array> => {
    // A retry starts from the verified snapshot, not the bytes of any failed attempt.
    let receivedBytes = file === 'snapshot' ? 0 : manifest.snapshot.gzipBytes;
    const ref = manifest[file];
    const read = (res: Response, progress: () => void): Promise<Uint8Array> =>
      readBody(res, ref, (n) => {
        if (n > 0) progress();
        receivedBytes += n;
        onProgress?.({ file, receivedBytes, totalBytes });
      });
    const bytes = await get(env, urlFor(baseUrl, ref.path), read, signal);
    await verify(bytes, ref);
    return bytes;
  };
}

/** True when two manifests describe the same build: same version, date and file hashes. */
function sameBuild(a: Manifest, b: Manifest): boolean {
  return (
    a.datasetVersion === b.datasetVersion &&
    a.snapshotFormat === b.snapshotFormat &&
    a.snapshotDate === b.snapshotDate &&
    a.snapshot.sha256 === b.snapshot.sha256 &&
    a.assetDetails.sha256 === b.assetDetails.sha256
  );
}

/**
 * True when `manifest` is already installed and intact: the stored manifest is the same build
 * and both stored files still hash to it. A failed or unreadable check counts as "not
 * installed", so the caller downloads again.
 */
async function alreadyInstalled(storage: CacheStorageLike, manifest: Manifest): Promise<boolean> {
  const found = await findInstalled(storage);
  if (found === null || !sameBuild(found.manifest, manifest)) {
    return false;
  }
  try {
    const files = await readFiles(found);
    await verify(files.snapshotGz, manifest.snapshot);
    await verify(files.assetDetailsGz, manifest.assetDetails);
    return true;
  } catch {
    return false;
  }
}

/**
 * Downloads the snapshot and the asset-details file named by `manifest`, verifies both, decodes
 * both, and only then stores them in Cache Storage (`cantre-data-<datasetVersion>`). Older
 * versions are deleted after the new one is fully stored, so a failure at any point, including
 * a snapshot that hashes correctly but does not decode, leaves the previous install in use. The
 * snapshot is fetched and checked first, so a bad snapshot costs no second download.
 *
 * Before anything else, the browser must be able to decompress the files (`UNSUPPORTED_BROWSER`),
 * and `manifest.snapshotFormat` must be the layout this app decodes
 * ({@link SNAPSHOT_FORMAT_VERSION}, `UNSUPPORTED_FORMAT`); otherwise nothing is requested, stored
 * or deleted.
 *
 * `onProgress` gets the running total of gzip bytes received over both files.
 * Errors: `UNSUPPORTED_BROWSER`; `UNSUPPORTED_FORMAT`; `FETCH_FAILED` (request failure, non-2xx
 * status, interrupted, short or long body, or no SHA-256); `STORAGE_FAILED` (no Cache Storage, or
 * the browser refused to store); `HASH_MISMATCH`; `CoreInputError('INVALID_SNAPSHOT')` for files
 * that hash correctly but do not decode (nothing is stored then).
 *
 * Cost: the decode here is the same work `loadNetwork` does afterwards, so a download decodes
 * the snapshot twice (once to check, once to load). It is paid once per new build, not per start.
 *
 * Re-installing: when the installed manifest is the same build (same dataset version, snapshot
 * date and file hashes) and its stored files still hash correctly, nothing is requested or
 * written, so a good install is never put at risk by a repeat download. A damaged copy of the
 * same build is downloaded again and repaired. A different build under the same dataset
 * version overwrites it in place (see store.ts for that limit).
 */
export async function downloadSnapshot(
  baseUrl: string,
  manifest: Manifest,
  onProgress?: (p: DownloadProgress) => void,
  env?: Partial<ClientEnv>,
): Promise<void> {
  requireReadable(manifest);
  const e = envOf(env);
  const storage = storageOf(e);
  if (await alreadyInstalled(storage, manifest)) {
    return;
  }
  const fetchOne = fileDownloader(e, baseUrl, manifest, onProgress);
  const files = {
    snapshotGz: await fetchOne('snapshot'),
    assetDetailsGz: await fetchOne('assetDetails'),
  };
  await decodeFiles(manifest, files); // throws INVALID_SNAPSHOT before anything is stored
  await install(storage, manifest, files);
}

/** Load a verified build directly into memory. Persistence is an optimization, never a
 * prerequisite for online use. Only verified, fully decoded bytes may be cached. */
export async function fetchNetwork(
  baseUrl: string,
  manifest: Manifest,
  env?: Partial<ClientEnv>,
  hooks?: StartupHooks,
): Promise<LoadedNetwork> {
  requireReadable(manifest);
  const e = envOf(env);
  const fetchOne = fileDownloader(e, baseUrl, manifest, hooks?.onProgress);
  const snapshotGz = await fetchOne('snapshot');
  // GPS matching and subdivision lookup need only the verified, version-checked snapshot.
  // Without a callback the original path still verifies both files before decoding either.
  let tracks: DecodedTracks | undefined;
  if (hooks?.onTracks) {
    tracks = await decodeTracks(manifest, snapshotGz);
    hooks.onTracks({ ...tracks, details: {}, installed: null });
  }
  // Every attempt uses the original manifest and geometry. Only a failed detail load
  // can hand this closure to the caller. Successful results hold no compressed bytes.
  const finish = async (signal?: AbortSignal): Promise<LoadedNetwork> => {
    const files = { snapshotGz, assetDetailsGz: await fetchOne('assetDetails', signal) };
    const loaded = await decodeFiles(manifest, files, tracks);
    try {
      if (e.caches !== undefined) {
        await install(e.caches, manifest, files);
        return { ...loaded, installed: installationInfo(manifest) };
      }
    } catch {
      // Quota/blocked storage cannot discard a usable in-memory network.
    }
    return { ...loaded, installed: null };
  };
  const retry: RetryDetails = async (orNewer = false, signal) => {
    try {
      return await finish(signal);
    } catch (error) {
      if (!orNewer || signal?.aborted) throw error;
      const current = await fetchManifest(baseUrl, env).catch(() => null);
      if (current === null || sameBuild(current, manifest)) throw error;
      return fetchNetwork(baseUrl, current, env, hooks);
    }
  };
  try {
    return await finish();
  } catch (error) {
    if (tracks) hooks?.onDetailsFailed?.(retry);
    throw error;
  }
}

/** Reuse a verified local snapshot or repair an absent/unusable cache online. On a
 * download, callers may use the verified tracks while asset details load. A detail
 * failure still rejects this promise and leaves the verified tracks in memory only. */
export async function ensureNetwork(
  baseUrl: string,
  env?: Partial<ClientEnv>,
  hooks?: StartupHooks,
): Promise<LoadedNetwork> {
  const e = envOf(env);
  const excluded = new Set<string>();
  while (e.caches !== undefined) {
    // Storage access may be denied even when the API exists. That is not an online failure.
    let candidate;
    try {
      candidate = await findInstalled(e.caches, excluded);
    } catch {
      break;
    }
    if (candidate === null) break;
    try {
      return await loadInstalled(candidate);
    } catch (error) {
      if (!(error instanceof DataClientError) && !(error instanceof CoreInputError)) throw error;
      hooks?.onStoredRejected?.(error.code);
      excluded.add(cacheName(candidate.manifest.datasetVersion));
    }
  }
  return fetchNetwork(baseUrl, await fetchManifest(baseUrl, env), env, hooks);
}

/** What is installed (dataset version, date, stored size), or null. Reads no data file. */
export async function installedSnapshot(
  env?: Partial<ClientEnv>,
): Promise<InstalledSnapshot | null> {
  const e = envOf(env);
  if (e.caches === undefined) {
    return null;
  }
  const found = await findInstalled(e.caches);
  return found === null ? null : installationInfo(found.manifest);
}

function installationInfo(manifest: Manifest): InstalledSnapshot {
  return {
    datasetVersion: manifest.datasetVersion,
    snapshotDate: manifest.snapshotDate,
    bytes: manifest.snapshot.gzipBytes + manifest.assetDetails.gzipBytes,
    packageVersions: manifest.packageVersions,
    ...(manifest.trackRecordYears && { trackRecordYears: manifest.trackRecordYears }),
    sha256: { snapshot: manifest.snapshot.sha256, assetDetails: manifest.assetDetails.sha256 },
  };
}

/** Deletes every installed version ("Remove data"). */
export async function removeSnapshot(env?: Partial<ClientEnv>): Promise<void> {
  const e = envOf(env);
  if (e.caches !== undefined) {
    await removeAll(e.caches);
  }
}

/** Gunzips with the browser's (or Node's) `DecompressionStream`. */
async function gunzip(bytes: Uint8Array): Promise<Uint8Array> {
  try {
    const stream = new Blob([bytes as Uint8Array<ArrayBuffer>])
      .stream()
      .pipeThrough(new DecompressionStream('gzip'));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  } catch (e) {
    throw new CoreInputError(
      'INVALID_SNAPSHOT',
      `byte 0: the data is not valid gzip (${errorText(e)})`,
    );
  }
}

/** Parses and checks the asset-details JSON: `{ id: { layer: string, attrs: {string: string} } }`. */
function parseDetails(json: unknown): AssetDetails {
  const bad = (what: string): never => {
    throw new CoreInputError('INVALID_SNAPSHOT', `byte 0: asset-details: ${what}`);
  };
  if (typeof json !== 'object' || json === null || Array.isArray(json)) {
    return bad('not an object');
  }
  for (const [id, d] of Object.entries(json)) {
    const entry = d as { layer?: unknown; attrs?: unknown } | null;
    if (typeof entry !== 'object' || entry === null || typeof entry.layer !== 'string') {
      return bad(`${id}: no layer`);
    }
    const attrs = entry.attrs;
    if (
      typeof attrs !== 'object' ||
      attrs === null ||
      Array.isArray(attrs) ||
      Object.values(attrs).some((v) => typeof v !== 'string')
    ) {
      return bad(`${id}: attrs is not a map of strings`);
    }
  }
  return json as AssetDetails;
}

type DecodedTracks = Omit<LoadedNetwork, 'installed' | 'details'>;

/** Decode only hash-verified bytes and check the embedded version before exposing geometry. */
async function decodeTracks(manifest: Manifest, snapshotGz: Uint8Array): Promise<DecodedTracks> {
  const g0 = performance.now();
  const bytes = await gunzip(snapshotGz);
  const gunzipMs = performance.now() - g0;
  const t0 = performance.now();
  const net = networkFromSnapshot(bytes);
  const decodeMs = performance.now() - t0;
  if (net.datasetVersion !== manifest.datasetVersion) {
    throw new CoreInputError(
      'INVALID_SNAPSHOT',
      `byte 0: snapshot datasetVersion '${net.datasetVersion}' differs from the manifest's '${manifest.datasetVersion}'`,
    );
  }
  return {
    net,
    datasetVersion: manifest.datasetVersion,
    build: manifest.snapshot.sha256,
    snapshotDate: manifest.snapshotDate,
    attribution: manifest.attribution,
    gunzipMs,
    decodeMs,
  };
}

/** Decode a verified pair once, including a full schema check of the asset details. */
async function decodeFiles(
  manifest: Manifest,
  files: InstalledFiles,
  earlyTracks?: DecodedTracks,
): Promise<Omit<LoadedNetwork, 'installed'>> {
  const tracks = earlyTracks ?? (await decodeTracks(manifest, files.snapshotGz));
  let detailsJson: unknown;
  try {
    detailsJson = JSON.parse(
      new TextDecoder().decode(await gunzip(files.assetDetailsGz)),
    ) as unknown;
  } catch (err) {
    if (err instanceof CoreInputError) {
      throw err;
    }
    throw new CoreInputError('INVALID_SNAPSHOT', 'byte 0: asset-details: not valid JSON');
  }
  return { ...tracks, details: parseDetails(detailsJson) };
}

/**
 * Loads the installed snapshot: re-checks both stored files against the manifest's SHA-256
 * (a damaged cache entry is `HASH_MISMATCH` and is never decoded), then decodes them as
 * `decodeFiles` does. Nothing is downloaded.
 *
 * Errors: `NOT_INSTALLED`; `UNSUPPORTED_FORMAT`; `HASH_MISMATCH`; `CoreInputError('INVALID_SNAPSHOT')` for bytes that
 * hash correctly but do not decode (possible only when the app's decoder changed after the
 * install, because `downloadSnapshot` decodes before storing), or a snapshot whose
 * `datasetVersion` differs from the manifest's (the manifest says which build the files belong
 * to, so a difference is corruption).
 */
export async function loadNetwork(env?: Partial<ClientEnv>): Promise<LoadedNetwork> {
  const e = envOf(env);
  const storage = storageOf(e);
  const installed = await findInstalled(storage);
  if (installed === null) {
    throw new DataClientError('NOT_INSTALLED', 'no snapshot is installed');
  }
  return loadInstalled(installed);
}

async function loadInstalled(installed: Installed): Promise<LoadedNetwork> {
  const { manifest } = installed;
  requireReadable(manifest);
  const files = await readFiles(installed);
  await verify(files.snapshotGz, manifest.snapshot);
  await verify(files.assetDetailsGz, manifest.assetDetails);
  const loaded = await decodeFiles(manifest, files);
  return { ...loaded, installed: installationInfo(manifest) };
}

/** The one `SubtleCrypto` method used (the DOM `SubtleCrypto` type is not in this package's libs). */
type Subtle = { digest(algorithm: string, data: Uint8Array<ArrayBuffer>): Promise<ArrayBuffer> };
