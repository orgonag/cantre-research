/**
 * Replay calibration endpoints on the chain they belong to. Use after building
 * @cantre/core, with a site data/ directory as the only argument. This checks
 * internal consistency of a verified snapshot, never field or route accuracy.
 * No network requests, device positions or per-location output.
 */
import { strict as assert } from 'node:assert';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import process from 'node:process';
import { gunzipSync } from 'node:zlib';
import { findCandidates, MATCH_CONFIG, milepostFor, networkFromSnapshot } from '@cantre/core';

const dir = process.argv[2];
assert(dir, 'Usage: node scripts/check-endpoints.mjs SITE/data');
const { datasetVersion, snapshot } = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8'));
assert.match(snapshot.path, /^[\w-][\w.-]*\/snapshot\.bin\.gz$/);
const zip = readFileSync(join(dir, snapshot.path));
assert.equal(zip.length, snapshot.gzipBytes);
assert.equal(createHash('sha256').update(zip).digest('hex'), snapshot.sha256);
const net = networkFromSnapshot(gunzipSync(zip));
assert.equal(net.datasetVersion, datasetVersion);
const byId = new Map(net.chains.map((chain) => [chain.chainBaseId, chain]));
const counts = {
  endpoints: 0,
  aligned: 0,
  missing: 0,
  drifted: 0,
  uncalibrated: 0,
  differingLabels: 0,
};

for (const interval of net.intervals) {
  const chain = byId.get(interval.chainId);
  assert(chain, 'Interval without a chain');
  for (const anchor of [interval.anchors[0], interval.anchors.at(-1)]) {
    counts.endpoints++;
    // Only a vertex with the very same stored position in metres is an exact control.
    const vertex = chain.sM.indexOf(anchor.s);
    if (vertex < 0) continue;
    counts.aligned++;
    const fix = { ...chain.pts[vertex], timestampMs: 0, accuracyM: 5 };
    const candidates = findCandidates({ ...net, chains: [chain], segments: [] }, fix, MATCH_CONFIG);
    // Isolate the intended pass on a hairpin. The one-metre window only finds
    // the pass to check. The actual position assertion below requires exact equality.
    const hit = candidates.find((c) => Math.abs(c.s - anchor.s) < 1);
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
process.stdout.write(JSON.stringify({ datasetVersion, ...counts }) + '\n');
assert(counts.aligned > 0, 'No qualifying control points');
assert.equal(counts.missing + counts.drifted + counts.uncalibrated, 0, 'Endpoint replay failed');
