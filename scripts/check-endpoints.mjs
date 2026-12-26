/**
 * Replays calibration endpoints on the chain they belong to, and checks that the mileage between
 * neighbouring anchors fits the track between them. This checks the internal consistency of a
 * verified snapshot, never field or route accuracy. It makes no network requests, and it prints
 * counts, never a place.
 *
 * Usage: node scripts/check-endpoints.mjs SITE/data
 * It needs the built package @cantre/core.
 *
 * Exit codes: 0 the mileposts are consistent, 1 they are not or the data cannot be read, 2 bad
 * usage.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import process from 'node:process';
import { gunzipSync } from 'node:zlib';
import {
  findCandidates,
  MATCH_CONFIG,
  METRES_PER_MILE,
  milepostFor,
  networkFromSnapshot,
} from '@cantre/core';

/** Stops with a message that says what is wrong with the data. */
function check(holds, message) {
  if (!holds) throw new Error(message);
}

/** The manifest and the snapshot that it describes. */
function load(dir) {
  const manifest = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8'));
  const { path, sha256 } = manifest.snapshot;
  check(/^[\w-][\w.-]*\/snapshot\.bin\.gz$/.test(path), 'the manifest names no snapshot');
  const zip = readFileSync(join(dir, path));
  check(
    createHash('sha256').update(zip).digest('hex') === sha256,
    `${path} is not the file that the manifest describes`,
  );
  const net = networkFromSnapshot(gunzipSync(zip));
  check(
    net.datasetVersion === manifest.datasetVersion,
    `the manifest names ${manifest.datasetVersion}, but the snapshot ${net.datasetVersion}`,
  );
  return { manifest, net };
}

/**
 * The app spreads the mileage evenly between two neighbouring anchors, so a pair whose mileage does
 * not fit the track between them puts invented mileposts on it. The pipeline must never join such a
 * pair: this is its own rule (pair_ok in pipeline/src/cantre_pipeline/intervals.py), checked again
 * on the published data with the limits that the build wrote in its manifest.
 */
function pairRule(config) {
  for (const limit of [
    'mp_equal_tol_mi',
    'pair_max_error_mi',
    'slope_min_span_m',
    'slope_tolerance',
  ]) {
    check(config[limit] > 0, `the manifest has no ${limit}, so mileage cannot be checked`);
  }
  return (a, b) => {
    const trackM = b.s - a.s;
    const miles = Math.abs(b.mp - a.mp);
    const allowedM = Math.min(
      config.pair_max_error_mi * METRES_PER_MILE,
      config.slope_tolerance * Math.max(trackM, config.slope_min_span_m),
    );
    // Positions are stored in whole millimetres, so a length can be 1 mm off. Allow for that.
    const errorM = Math.abs(miles * METRES_PER_MILE - trackM) - 0.002;
    return miles > config.mp_equal_tol_mi && errorM <= allowedM;
  };
}

function checkMileposts(dir) {
  const { manifest, net } = load(dir);
  const pairFits = pairRule(manifest.config);
  const byId = new Map(net.chains.map((chain) => [chain.chainBaseId, chain]));
  const counts = {
    endpoints: 0,
    aligned: 0,
    missing: 0,
    drifted: 0,
    uncalibrated: 0,
    differingLabels: 0,
    pairs: 0,
    misfits: 0,
  };
  for (const interval of net.intervals) {
    const chain = byId.get(interval.chainId);
    check(chain, 'an interval belongs to no chain');
    for (let i = 1; i < interval.anchors.length; i++) {
      counts.pairs++;
      if (!pairFits(interval.anchors[i - 1], interval.anchors[i])) counts.misfits++;
    }
    for (const anchor of [interval.anchors[0], interval.anchors.at(-1)]) {
      counts.endpoints++;
      // Only a vertex with the very same stored position in metres is an exact control.
      const vertex = chain.sM.indexOf(anchor.s);
      if (vertex < 0) continue;
      counts.aligned++;
      const fix = { ...chain.pts[vertex], timestampMs: 0, accuracyM: 5 };
      const only = { ...net, chains: [chain], segments: [] };
      // Isolate the intended pass on a hairpin. The one-metre window only finds the pass to check.
      // The position itself must be exactly equal.
      const hit = findCandidates(only, fix, MATCH_CONFIG).find((c) => Math.abs(c.s - anchor.s) < 1);
      if (!hit) {
        counts.missing++;
        continue;
      }
      if (hit.s !== anchor.s) counts.drifted++;
      const mp = milepostFor(net, hit, fix.accuracyM).milepost;
      if (mp?.kind !== 'calibrated') counts.uncalibrated++;
      // Touching intervals can have different labels. Report that separately.
      else if (hit.s === anchor.s && mp.mp !== anchor.mp) counts.differingLabels++;
    }
  }
  process.stdout.write(
    JSON.stringify({ datasetVersion: manifest.datasetVersion, ...counts }) + '\n',
  );
  check(counts.aligned > 0, 'the data have no interval end that can be checked');
  const lost = counts.missing + counts.drifted + counts.uncalibrated;
  check(
    lost === 0,
    `the app does not find ${lost} of ${counts.aligned} interval ends with their milepost`,
  );
  check(
    counts.misfits === 0,
    `${counts.misfits} pairs of neighbouring anchors do not fit the track between them`,
  );
}

const dir = process.argv[2];
if (dir === undefined) {
  process.stderr.write('usage: node scripts/check-endpoints.mjs SITE/data\n');
  process.exitCode = 2;
} else {
  try {
    checkMileposts(dir);
  } catch (error) {
    // The workflow shows the last lines of a failed step: the reason, not the trace of a crash.
    process.stderr.write(`check-endpoints: ${error.message}\n`);
    process.exitCode = 1;
  }
}
