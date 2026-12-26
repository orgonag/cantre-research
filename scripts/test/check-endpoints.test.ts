import { cpSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { edit, tempDir } from './helpers.js';
import type { Run } from './helpers.js';

const SCRIPT = fileURLToPath(new URL('../check-endpoints.mjs', import.meta.url));
const DATA = fileURLToPath(new URL('../../app/e2e/fixtures/data', import.meta.url));
const { snapshot } = JSON.parse(readFileSync(join(DATA, 'manifest.json'), 'utf8')) as {
  snapshot: { path: string };
};

/**
 * This script alone runs inside the test process, where `@cantre/core` is its source. In a process
 * of its own it needs the built package, and `npm test` works without a build.
 */
async function checkEndpoints(...args: readonly string[]): Promise<Run> {
  vi.resetModules();
  process.argv = [process.execPath, SCRIPT, ...args];
  const out = vi.spyOn(process.stdout, 'write').mockReturnValue(true);
  const err = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
  await import(SCRIPT);
  const text = (print: typeof out): string => print.mock.calls.map(([line]) => line).join('');
  return { code: process.exitCode ?? 0, out: text(out), err: text(err) };
}

const { argv, exitCode } = process;
afterEach(() => {
  vi.restoreAllMocks();
  vi.doUnmock('@cantre/core');
  process.argv = argv;
  process.exitCode = exitCode;
});

function spoiled(from: string | RegExp, to: string): string {
  const dir = tempDir();
  cpSync(DATA, dir, { recursive: true });
  edit(dir, 'manifest.json', from, to);
  return dir;
}

describe('check-endpoints', () => {
  it('passes the browser-test data', async () => {
    const { code, out, err } = await checkEndpoints(DATA);
    expect({ code, err }).toEqual({ code: 0, err: '' });
    expect(JSON.parse(out)).toMatchObject({ missing: 0, drifted: 0, uncalibrated: 0, misfits: 0 });
  });

  it('refuses a snapshot that is not the one in the manifest', async () => {
    const dir = tempDir();
    cpSync(DATA, dir, { recursive: true });
    const file = join(dir, snapshot.path);
    const bytes = readFileSync(file);
    writeFileSync(file, bytes.fill(bytes.readUInt8(50) ^ 1, 50, 51));
    expect(await checkEndpoints(dir)).toMatchObject({
      code: 1,
      err: `check-endpoints: ${snapshot.path} is not the file that the manifest describes\n`,
    });
  });

  it('says in one line that a file is missing, without the trace of a crash', async () => {
    const dir = tempDir();
    cpSync(DATA, dir, { recursive: true });
    rmSync(join(dir, snapshot.path));
    const { code, err } = await checkEndpoints(dir);
    expect(code).toBe(1);
    expect(err).toMatch(/^check-endpoints: ENOENT.*snapshot\.bin\.gz'\n$/);
  });

  it('refuses a manifest with another dataset version than its snapshot', async () => {
    const { code, err } = await checkEndpoints(spoiled(/"datasetVersion":\s*"/, '$&x'));
    expect(code).toBe(1);
    expect(err).toMatch(
      /^check-endpoints: the manifest names xnrwn-.*, but the snapshot nrwn-.*\n$/,
    );
  });

  it('refuses neighbouring anchors whose mileage does not fit the track', async () => {
    const dir = spoiled(/"slope_tolerance":\s*[\d.]+/, '"slope_tolerance":0.000000001');
    const { code, err } = await checkEndpoints(dir);
    expect(code).toBe(1);
    expect(err).toMatch(/^check-endpoints: \d+ pairs of neighbouring anchors do not fit .*\n$/);
  });

  it('refuses data when the app does not find a calibration point again', async () => {
    vi.doMock('@cantre/core', async (original) => ({
      ...(await original<object>()),
      findCandidates: () => [],
    }));
    const { code, err } = await checkEndpoints(DATA);
    expect(code).toBe(1);
    expect(err).toMatch(/^check-endpoints: the app does not find \d+ of \d+ interval ends .*\n$/);
  });

  it('refuses data without a calibration point that it can check', async () => {
    vi.doMock('@cantre/core', async (original) => {
      const core = await original<{ networkFromSnapshot: (bytes: Uint8Array) => object }>();
      const networkFromSnapshot = (bytes: Uint8Array) => ({
        ...core.networkFromSnapshot(bytes),
        intervals: [],
      });
      return { ...core, networkFromSnapshot };
    });
    expect(await checkEndpoints(DATA)).toMatchObject({
      code: 1,
      err: 'check-endpoints: the data have no interval end that can be checked\n',
    });
  });

  it('refuses a manifest without a limit that it needs', async () => {
    const dir = spoiled('"pair_max_error_mi"', '"renamed"');
    expect(await checkEndpoints(dir)).toMatchObject({
      code: 1,
      err: 'check-endpoints: the manifest has no pair_max_error_mi, so mileage cannot be checked\n',
    });
  });

  it('says how it is used when the folder is missing', async () => {
    expect(await checkEndpoints()).toMatchObject({
      code: 2,
      err: 'usage: node scripts/check-endpoints.mjs SITE/data\n',
    });
  });
});
