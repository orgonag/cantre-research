/**
 * Checks that the live site is whole: every file of the build is online at its own address, with
 * the right content. A deployment can report success while the site lacks a file, still sends an
 * old one or carries the wrong data.
 *
 * Usage:
 *   node scripts/site-files.mjs list SITE_DIR > LIST_FILE
 *   node scripts/site-files.mjs check BASE_URL LIST_FILE [--minutes N] [--pause SECONDS]
 *                                      [--timeout SECONDS]
 *
 *   list   prints one line per file under SITE_DIR, sorted by path: SHA-256, size in bytes, path.
 *          It refuses a folder without index.html, and one with a hidden file or a link, because
 *          the Pages upload does not publish those as they are.
 *   check  fetches every listed file under BASE_URL and compares its size and SHA-256. index.html
 *          must also be right at BASE_URL itself. That is the address people open, and a host
 *          caches it apart from /index.html.
 *
 *   --minutes N        how long to keep trying, default 12. GitHub Pages may serve the previous
 *                      copy for up to 10 minutes after a deployment (Cache-Control: max-age=600).
 *                      With 0 every file is tried once.
 *   --pause SECONDS    the wait before the next try, default 20. Only the files that are still
 *                      wrong are fetched again.
 *   --timeout SECONDS  how long to wait for one file, default 60. A request that hangs is then
 *                      given up, so that one dead connection cannot use up the time for the rest.
 *                      The file counts as wrong and is tried again like any other.
 *
 * The addresses are exactly the ones that people get. Nothing is added to get past a cache.
 *
 * GitHub Pages compresses text files on the way, data/manifest.json too, so sizes and hashes are
 * compared after decoding. The .gz data files are different: the app hashes the bytes it receives
 * and rejects a length mismatch, so the host must send each .gz file as stored. If it adds
 * Content-Encoding, the browser unzips the body first and the app cannot install its data. On a .gz
 * file that header is therefore a failure, whatever the body holds.
 *
 * Exit codes: 0 the list is printed or the site is whole, 1 a file is wrong, 2 bad usage.
 */
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import process from 'node:process';
import { setTimeout as sleep } from 'node:timers/promises';
import { URL } from 'node:url';
import { parseArgs } from 'node:util';

const USAGE = `usage: node scripts/site-files.mjs list SITE_DIR
       node scripts/site-files.mjs check BASE_URL LIST_FILE [--minutes N] [--pause SECONDS]
                                         [--timeout SECONDS]
`;

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
const fmt = (n) => n.toLocaleString('en-US');

function badUsage(why) {
  process.stderr.write(`site-files: ${why}\n${USAGE}`);
  return 2;
}

/** Every file under root/folder, as paths from root with "/"; "refused" collects the rest. */
function walk(root, folder, refused) {
  const paths = [];
  for (const entry of readdirSync(join(root, folder), { withFileTypes: true })) {
    const path = folder + entry.name;
    if (entry.name.startsWith('.')) refused.push(`hidden file or folder: ${path}`);
    else if (entry.isDirectory()) paths.push(...walk(root, `${path}/`, refused));
    else if (entry.isFile()) paths.push(path);
    else refused.push(`a link, not a plain file: ${path}`);
  }
  return paths;
}

function list(dir) {
  const refused = [];
  const paths = walk(dir, '', refused).sort();
  if (!paths.includes('index.html')) refused.push('no index.html');
  if (refused.length > 0) {
    for (const reason of refused) process.stderr.write(`NOT_LISTED: ${reason}\n`);
    return 1;
  }
  for (const path of paths) {
    const body = readFileSync(join(dir, path));
    process.stdout.write(`${sha256(body)} ${String(body.length)} ${path}\n`);
  }
  return 0;
}

/** The files in a list, or null when it is not a whole list. An empty list would pass any site. */
function parseList(text) {
  const lines = text.split('\n');
  if (lines.pop() !== '') return null; // cut off in the middle of a line
  const files = [];
  for (const line of lines) {
    const match = /^([0-9a-f]{64}) (\d+) (.+)$/.exec(line);
    if (match === null) return null;
    files.push({ sha256: match[1], bytes: Number(match[2]), path: match[3] });
  }
  return files.some((file) => file.path === 'index.html') ? files : null;
}

/** What is wrong with the live copy of a file, in words, or null when it is right. */
async function problemWith({ url, file }, timeout) {
  try {
    const response = await globalThis.fetch(url, {
      headers: { 'accept-encoding': 'gzip, deflate, br' }, // what a browser offers
      signal: globalThis.AbortSignal.timeout(timeout * 1000),
    });
    const encoding = response.headers.get('content-encoding');
    let problem = null;
    if (!response.ok) problem = `the server answered ${String(response.status)}`;
    else if (encoding !== null && file.path.endsWith('.gz')) {
      problem = `sent with Content-Encoding: ${encoding}, so the app cannot use it`;
    }
    if (problem !== null) {
      await response.body?.cancel();
      return problem;
    }
    const body = new Uint8Array(await response.arrayBuffer()); // decoded, as the app gets it
    if (body.length !== file.bytes) {
      return `${fmt(body.length)} bytes, expected ${fmt(file.bytes)}`;
    }
    return sha256(body) === file.sha256 ? null : 'the right size but not the right content';
  } catch (error) {
    // fetch says only "fetch failed"; the cause has the reason.
    const reason = error.cause?.code ?? error.cause?.message ?? error.message;
    return `no complete answer (${reason})`;
  }
}

async function check(base, files, { minutes, pause, timeout }) {
  const index = files.find((file) => file.path === 'index.html');
  const targets = [
    { url: base.href, file: index },
    ...files.map((file) => {
      const path = file.path.split('/').map(encodeURIComponent).join('/');
      return { url: new URL(path, base).href, file };
    }),
  ];
  const deadline = Date.now() + minutes * 60_000;
  let wrong = targets;
  for (;;) {
    const problems = await Promise.all(wrong.map((target) => problemWith(target, timeout)));
    wrong = wrong
      .map((target, i) => ({ ...target, problem: problems[i] }))
      .filter((target) => target.problem !== null);
    if (wrong.length === 0) break;
    const count = `${fmt(wrong.length)} of ${fmt(targets.length)} addresses`;
    if (Date.now() + pause * 1000 > deadline) {
      for (const { url, problem } of wrong) process.stderr.write(`WRONG: ${url}: ${problem}\n`);
      process.stderr.write(`site-files: ${count} still wrong after ${String(minutes)} minutes\n`);
      return 1;
    }
    process.stdout.write(`site-files: ${count} not right yet, next try in ${String(pause)} s\n`);
    await sleep(pause * 1000);
  }
  const bytes = files.reduce((sum, file) => sum + file.bytes, 0);
  process.stdout.write(
    `site-files: ${base.href} is whole: ${fmt(files.length)} files, ${fmt(bytes)} bytes\n`,
  );
  return 0;
}

async function main() {
  let args;
  try {
    args = parseArgs({
      allowPositionals: true,
      options: {
        minutes: { type: 'string', default: '12' },
        pause: { type: 'string', default: '20' },
        timeout: { type: 'string', default: '60' },
      },
    });
  } catch (error) {
    return badUsage(error.message);
  }
  const [command, target, listFile, ...extra] = args.positionals;
  if (extra.length > 0) return badUsage('too many arguments');
  try {
    if (command === 'list' && target !== undefined && listFile === undefined) return list(target);
    if (command !== 'check' || listFile === undefined) return badUsage('missing or wrong argument');
    const { minutes, pause, timeout } = args.values;
    if (![minutes, pause, timeout].every((text) => /^\d+(\.\d+)?$/.test(text))) {
      return badUsage('--minutes, --pause and --timeout must be numbers');
    }
    if (!/^https?:/.test(target) || !URL.canParse(target)) {
      return badUsage(`not a web address: ${target}`);
    }
    const files = parseList(readFileSync(listFile, 'utf8'));
    if (files === null) return badUsage(`not a list of a whole site: ${listFile}`);
    const base = new URL(target.endsWith('/') ? target : `${target}/`);
    return await check(base, files, {
      minutes: Number(minutes),
      pause: Number(pause),
      timeout: Number(timeout),
    });
  } catch (error) {
    if (error.syscall === undefined) throw error; // a fault in this script, so show all of it
    return badUsage(error.message); // a folder or list file that cannot be read
  }
}

process.exitCode = await main();
