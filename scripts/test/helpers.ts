import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { RequestListener } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { onTestFinished } from 'vitest';

/**
 * What the script tests share. A script runs as its own process, because the workflows see only
 * its exit code and what it prints. (check-endpoints.test.ts says why it is an exception.) All
 * content here is invented.
 */

export type Run = { readonly code: unknown; readonly out: string; readonly err: string };

/** Runs a script of this folder, or the copy of one at an absolute path. */
export function run(name: string, ...args: readonly string[]): Promise<Run> {
  const script = resolve(fileURLToPath(new URL('..', import.meta.url)), name);
  return new Promise((done) => {
    execFile(process.execPath, [script, ...args], (error, out, err) => {
      done({ code: error === null ? 0 : error.code, out, err });
    });
  });
}

/** A new empty folder, removed when the test ends. */
export function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'cantre-scripts-'));
  onTestFinished(() => {
    rmSync(dir, { recursive: true, force: true });
  });
  return dir;
}

export type Files = Readonly<Record<string, string | Uint8Array>>;

/** Writes files, with the folders they need, under `dir`. */
export function write(dir: string, files: Files): void {
  for (const [path, body] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), body);
  }
}

/** Changes the text of one file. A change that finds nothing to change is a fault in the test. */
export function edit(dir: string, path: string, from: string | RegExp, to: string): void {
  const text = readFileSync(join(dir, path), 'utf8');
  const changed = text.replace(from, to);
  if (changed === text) throw new Error(`nothing to change in ${path}`);
  writeFileSync(join(dir, path), changed);
}

export const hash = (
  algorithm: 'md5' | 'sha256' | 'sha384',
  body: string | Uint8Array,
  encoding: 'hex' | 'base64' = 'hex',
): string => createHash(algorithm).update(body).digest(encoding);

const DATA = {
  'nrwn-national-0a1b2c3d-cantre.9.9.9/snapshot.bin.gz': gzipSync('invented tracks'),
  'nrwn-national-0a1b2c3d-cantre.9.9.9/asset-details.json.gz': gzipSync('{"invented":"assets"}'),
};
const [snapshot, assetDetails] = Object.entries(DATA).map(([path, body]) => ({
  path,
  sha256: hash('sha256', body),
  gzipBytes: body.length,
})) as [DataFile, DataFile];
type DataFile = { readonly path: string; readonly sha256: string; readonly gzipBytes: number };

/** The data manifest of the invented site. */
export const MANIFEST = {
  datasetVersion: 'nrwn-national-0a1b2c3d+cantre.9.9.9',
  snapshot,
  assetDetails,
};

const APP = {
  'index.html': `<!doctype html>
    <link rel="canonical" href="https://example.test/cantre-research/">
    <link rel="icon" href="/cantre-research/icons/icon-192.png">
    <link rel="manifest" href="./manifest.webmanifest">
    <script src="/cantre-research/assets/index-Ab12-_Cd.js"></script>`,
  'manifest.webmanifest': '{"start_url":"./"}',
  'sw-cleanup.js': '// drops an old cache',
  'third-party-licenses.txt': 'maplibre-gl 6.0.0\npreact 10.0.0\nworkbox-core 7.0.0\n',
  'icons/icon-192.png': 'a picture',
  'assets/index-Ab12-_Cd.js': 'the app',
  'assets/maplibre-gl-Ef34Gh56.js': 'the map library',
};

/** The service worker as the build writes it: one file, with the offline list of the app in it. */
function serviceWorker(): string {
  const list = Object.entries(APP).map(([path, body]) => {
    const revision = path.startsWith('assets/') ? 'null' : `"${hash('md5', body)}"`;
    const integrity =
      path === 'index.html' ? `,integrity:"sha384-${hash('sha384', body, 'base64')}"` : '';
    return `{url:"${path}",revision:${revision}${integrity}}`;
  });
  return `importScripts("sw-cleanup.js"),store([${list.join(',')}],{});`;
}

/** A whole site as it is published, small and invented: the content of each file by its path. */
export const SITE: Files = {
  ...APP,
  'sw.js': serviceWorker(),
  'data/manifest.json': JSON.stringify(MANIFEST),
  ...Object.fromEntries(Object.entries(DATA).map(([path, body]) => [`data/${path}`, body])),
};

/** Writes that site to a new folder, which a test can then spoil. */
export function goodSite(): string {
  const dir = tempDir();
  write(dir, SITE);
  return dir;
}

/** A web server on a free port, stopped when the test ends. Returns its address with a slash. */
export async function serve(answer: RequestListener): Promise<string> {
  const server = createServer(answer);
  await new Promise<void>((listening) => {
    server.listen(0, '127.0.0.1', listening);
  });
  onTestFinished(() => {
    server.close();
    server.closeAllConnections();
  });
  return `http://127.0.0.1:${String((server.address() as AddressInfo).port)}/`;
}
