/**
 * Checks, before a deployment, that changed rail data have a new dataset version. Two different
 * data sets under one version could not be told apart in the app, in a problem report or in the
 * research log. A device would also store the new files over the old ones of the same version, and
 * have no data at all if that stopped half way.
 *
 * Usage:
 *   node scripts/check-version.mjs BASE_URL SITE_DIR [--tries N] [--pause SECONDS]
 *                                  [--timeout SECONDS]
 *
 *   BASE_URL  the address of the live site. Its data/manifest.json is fetched.
 *   SITE_DIR  the folder that will be published, with data/manifest.json in it.
 *
 *   --tries N          how often to ask a server that gives no usable answer, default 5
 *   --pause SECONDS    the wait before the next try, default 20
 *   --timeout SECONDS  how long to wait for one answer, default 30
 *
 * It fails when both manifests have the same datasetVersion but another SHA-256 for the snapshot or
 * for the asset details. docs/RELEASING.md says what can cause that and what to do. The hashes are
 * those of the compressed files. So the same data compressed by another version of zlib need a new
 * version too: the app offers them as an update.
 *
 * An answer of 404 passes, because before the first deployment there is nothing to compare with.
 * Without an answer it fails, because nobody knows then whether the data are new.
 *
 * Exit codes: 0 the version is right, 1 it is not or the live site did not say, 2 bad usage.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import process from 'node:process';
import { setTimeout as sleep } from 'node:timers/promises';
import { URL } from 'node:url';
import { parseArgs } from 'node:util';

function badUsage(why) {
  process.stderr.write(
    `check-version: ${why}
usage: node scripts/check-version.mjs BASE_URL SITE_DIR [--tries N] [--pause SECONDS]
                                      [--timeout SECONDS]
`,
  );
  return 2;
}

/** The version and the two hashes in a manifest, or null when the text is not a manifest. */
function identity(text) {
  try {
    const { datasetVersion: version, snapshot, assetDetails } = JSON.parse(text);
    const found = { version, snapshot: snapshot.sha256, assetDetails: assetDetails.sha256 };
    return Object.values(found).every((value) => typeof value === 'string') ? found : null;
  } catch {
    return null;
  }
}

/** Asks once. Returns what is live (null: nothing yet), or in words why that is not known. */
async function ask(url, timeout) {
  try {
    const response = await globalThis.fetch(url, {
      signal: globalThis.AbortSignal.timeout(timeout * 1000),
    });
    const text = await response.text();
    if (response.status === 404) return { live: null };
    if (!response.ok) return { problem: `the server answered ${String(response.status)}` };
    const live = identity(text);
    return live === null ? { problem: 'the answer is not a manifest' } : { live };
  } catch (error) {
    // fetch says only "fetch failed"; the cause has the reason.
    return { problem: `no answer (${error.cause?.code ?? error.cause?.message ?? error.message})` };
  }
}

function compare(live, next, url) {
  if (live === null) {
    process.stdout.write(`check-version: ${url} answered 404, so there is nothing to compare\n`);
    return 0;
  }
  const changed = ['snapshot', 'assetDetails'].filter((name) => live[name] !== next[name]);
  if (live.version === next.version && changed.length > 0) {
    process.stderr.write(
      `SAME_VERSION: ${next.version} is already live with other data (${changed.join(', ')})
check-version: docs/RELEASING.md says what to do, under "If the run is red"
`,
    );
    return 1;
  }
  process.stdout.write(`check-version: live ${live.version}, to publish ${next.version}\n`);
  return 0;
}

async function main() {
  let args;
  try {
    args = parseArgs({
      allowPositionals: true,
      options: {
        tries: { type: 'string', default: '5' },
        pause: { type: 'string', default: '20' },
        timeout: { type: 'string', default: '30' },
      },
    });
  } catch (error) {
    return badUsage(error.message);
  }
  const [target, dir, ...extra] = args.positionals;
  if (dir === undefined || extra.length > 0) return badUsage('missing or wrong argument');
  if (!/^https?:/.test(target) || !URL.canParse(target)) {
    return badUsage(`not a web address: ${target}`);
  }
  const { tries, pause, timeout } = args.values;
  if (!/^[1-9]\d*$/.test(tries)) return badUsage('--tries must be a whole number above 0');
  if (![pause, timeout].every((text) => /^\d+(\.\d+)?$/.test(text))) {
    return badUsage('--pause and --timeout must be numbers');
  }
  let next;
  try {
    next = identity(readFileSync(join(dir, 'data/manifest.json'), 'utf8'));
  } catch (error) {
    return badUsage(error.message);
  }
  if (next === null) return badUsage(`${dir}/data/manifest.json is not a manifest`);

  const url = new URL('data/manifest.json', target.endsWith('/') ? target : `${target}/`).href;
  for (let left = Number(tries) - 1; ; left -= 1) {
    const { live, problem } = await ask(url, Number(timeout));
    if (problem === undefined) return compare(live, next, url);
    if (left === 0) {
      process.stderr.write(`check-version: ${url}: ${problem}. Tried ${tries} times, so stopped\n`);
      return 1;
    }
    process.stdout.write(`check-version: ${problem}, next try in ${pause} s\n`);
    await sleep(Number(pause) * 1000);
  }
}

process.exitCode = await main();
