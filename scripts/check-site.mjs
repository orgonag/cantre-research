/**
 * Checks that the folder that will be published is whole: the rail data are the ones that the
 * manifest describes, the page finds its files, and the service worker can store the app for use
 * without a connection. A fault here would reach every user. The browser tests of ci.yml cannot
 * see it, because they run on another build, with invented data. The deployment also opens this
 * site in a browser (app/e2e/site.spec.ts). That shows whether it works, but not which file is at
 * fault, and a wrong revision would show only at the next update.
 *
 * Usage: node scripts/check-site.mjs SITE_DIR
 *
 * The rail data: data/manifest.json names the snapshot and the asset details. Each must be there,
 * with the size and the SHA-256 in the manifest, and not empty. The app refuses anything else, and
 * then it has no tracks to show.
 *
 * The page: every script, style and icon that index.html asks for must be a published file under
 * the address in its canonical link. An app that was built for another address (--base in
 * deploy.yml) shows only its loading text, although every file is there. No file may be empty.
 *
 * The service worker: sw.js stores every file in its offline list, or nothing at all. So:
 * - It must be a valid script. A browser does not install one that was cut off.
 * - Its code is in that one file. When a worker loads its code from a second script, one dropped
 *   request leaves a worker that stores nothing (see app/vite.config.ts). A script that it imports
 *   for another reason must be published, or the worker does not start.
 * - The list names every published file except sw.js and data/. The app checks and stores the data
 *   by itself. There is no exception for a file without a use offline, such as a robots.txt,
 *   because storing it does no harm.
 * - The list names nothing else. One missing file stops the installation on every device.
 * - Each file has the revision in the list (its MD5), or a hash in its name. Otherwise a device
 *   that already has the file would keep the old one after an update.
 * - index.html has the integrity value in the list, or the worker refuses the page.
 *
 * Exit codes: 0 the site is whole, 1 it is not (one line for each fault), 2 bad usage.
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import process from 'node:process';
import { URL } from 'node:url';
import { Script } from 'node:vm';

const hash = (algorithm, bytes, encoding) =>
  createHash(algorithm)
    .update(bytes)
    .digest(encoding ?? 'hex');

/** What is wrong with the rail data, one line for each fault. */
function dataFaults(dir) {
  let manifest;
  try {
    manifest = JSON.parse(readFileSync(join(dir, 'data/manifest.json'), 'utf8'));
  } catch (error) {
    return [`data/manifest.json cannot be read: ${error.message}`];
  }
  const faults = [];
  for (const name of ['snapshot', 'assetDetails']) {
    const { path, sha256, gzipBytes } = manifest?.[name] ?? {};
    // The app accepts only a plain path under data/, so that no manifest can lead it elsewhere.
    if (typeof path !== 'string' || !/^(?:[\w-][\w.-]*\/)*[\w-][\w.-]*$/.test(path)) {
      faults.push(`data/manifest.json has no usable path for ${name}: ${path}`);
      continue;
    }
    const file = join(dir, 'data', path);
    if (!existsSync(file)) {
      faults.push(`data/${path} is not there`);
      continue;
    }
    const bytes = readFileSync(file);
    if (bytes.length === 0) faults.push(`data/${path} is empty`);
    else if (bytes.length !== gzipBytes) {
      faults.push(`data/${path} has ${bytes.length} bytes, but the manifest says ${gzipBytes}`);
    } else if (hash('sha256', bytes) !== sha256) {
      faults.push(`data/${path} is not the file in the manifest: its SHA-256 differs`);
    }
  }
  return faults;
}

/** The path of every published file of the app: all but the rail data and the worker itself. */
function appFiles(dir) {
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => !entry.isDirectory())
    .map((entry) => relative(dir, join(entry.parentPath, entry.name)).split(sep).join('/'))
    .filter((path) => path !== 'sw.js' && !path.startsWith('data/'));
}

/** What is wrong with the page and with the app's files, one line for each fault. */
function pageFaults(dir, app) {
  const faults = app
    .filter((path) => statSync(join(dir, path)).size === 0)
    .map((path) => `${path} is empty`);
  if (!app.includes('index.html')) return [...faults, 'there is no index.html'];
  const page = readFileSync(join(dir, 'index.html'), 'utf8');
  const site = /<link rel="canonical" href="(https:[^"]+\/)"/.exec(page)?.[1];
  if (site === undefined) return [...faults, 'index.html has no canonical link to the site'];

  const published = [site, ...app.map((path) => new URL(path, site).href)];
  for (const [, address] of page.matchAll(/<(?:script|link)\s[^>]*?\b(?:src|href)="([^"]*)"/g)) {
    if (!published.includes(new URL(address, site).href)) {
      faults.push(`index.html asks for ${address}, which is not published under ${site}`);
    }
  }
  return faults;
}

/** The offline list that the build wrote into sw.js. Null when there is none that can be read. */
function offlineList(worker) {
  const list = /\[\{url:.*?\}\]/s.exec(worker);
  try {
    // The list is minified JavaScript. With its names in quotes it is JSON.
    return JSON.parse(list[0].replace(/([{,])(\w+):/g, '$1"$2":'));
  } catch {
    return null;
  }
}

/** What is wrong with the service worker, one line for each fault. */
function workerFaults(dir, app) {
  if (!existsSync(join(dir, 'sw.js'))) return ['there is no sw.js'];
  const worker = readFileSync(join(dir, 'sw.js'), 'utf8');

  const faults = [];
  try {
    new Script(worker);
  } catch (error) {
    faults.push(`sw.js is not a valid script: ${error.message}`);
  }
  if (/\bdefine\(/.test(worker)) faults.push('sw.js loads its code from a second script');
  for (const path of app) {
    if (/\bworkbox-[^/]*\.js$/.test(path)) faults.push(`${path} belongs inside sw.js`);
  }
  for (const [call, names] of worker.matchAll(/\bimportScripts\(([^)]*)\)/g)) {
    const scripts = names.replace(/["'`\s]/g, '').split(',');
    if (!scripts.every((name) => app.includes(name))) {
      faults.push(`sw.js has ${call}, and there is no such file`);
    }
  }

  const list = offlineList(worker);
  if (list === null) return [...faults, 'sw.js has no offline list that can be read'];
  for (const path of app) {
    if (!list.some(({ url }) => url === path)) faults.push(`${path} is not in the offline list`);
  }
  for (const { url, revision, integrity } of list) {
    if (!app.includes(url)) {
      faults.push(`the offline list names ${url}, which is not a published file of the app`);
      continue;
    }
    const bytes = readFileSync(join(dir, url));
    const hashInName = /^assets\/.+-[\w-]{8}\.\w+$/.test(url);
    if (revision === null ? !hashInName : revision !== hash('md5', bytes)) {
      faults.push(`${url} does not have the revision in the offline list: ${revision}`);
    }
    if (
      (url === 'index.html' || integrity !== undefined) &&
      integrity !== `sha384-${hash('sha384', bytes, 'base64')}`
    ) {
      faults.push(`${url} does not have the integrity value in the offline list: ${integrity}`);
    }
  }
  return faults;
}

function main() {
  const [dir, ...extra] = process.argv.slice(2);
  if (dir === undefined || extra.length > 0 || !existsSync(dir)) {
    process.stderr.write('usage: node scripts/check-site.mjs SITE_DIR\n');
    return 2;
  }
  const app = appFiles(dir);
  const faults = [...dataFaults(dir), ...pageFaults(dir, app), ...workerFaults(dir, app)];
  if (faults.length > 0) {
    for (const fault of faults) process.stderr.write(`NOT_WHOLE: ${fault}\n`);
    return 1;
  }
  process.stdout.write(`check-site: ${dir} is whole\n`);
  return 0;
}

process.exitCode = main();
