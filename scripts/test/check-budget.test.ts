import { rmSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { edit, goodSite, hash, run, tempDir, write } from './helpers.js';
import type { Files } from './helpers.js';

/** Content that no compression makes smaller: 6,400 bytes. */
const DENSE = Buffer.concat(
  Array.from({ length: 200 }, (_, i) => Buffer.from(hash('sha256', String(i)), 'hex')),
);

/** The tiles of one invented province. `tile` changes its entry in the manifest. */
function tiles(tile: object = {}, files: Files = {}): string {
  const dir = tempDir();
  const body = '{"invented":"tile"}';
  const entry = { path: 'tiles/200_-210.json', bytes: body.length, gzipBytes: 39, ...tile };
  write(dir, {
    'xx/manifest.json': JSON.stringify({ tiles: [entry] }),
    'xx/tiles/200_-210.json': body,
    ...files,
  });
  return dir;
}

describe('check-budget', () => {
  it('passes a site within the limits', async () => {
    const { code, out } = await run('check-budget.mjs', '--dir', goodSite(), '--tiles', tiles());
    expect(out).toMatch(/app shell gzip .* \(limit 300,000\)/);
    expect(out).toMatch(/tiles .* 1 checked, .* \(limit 500,000\)/);
    expect(out).toMatch(/largest file .* \(limit 100,000,000\)/);
    expect(out).toMatch(/site total .* \(limit 1,000,000,000\)/);
    expect(code).toBe(0);
  });

  it('counts everything in the shell except the map library and the data', async () => {
    const dir = goodSite();
    write(dir, { 'assets/maplibre-gl-Ef34Gh56.js': DENSE, 'data/large.bin.gz': DENSE });
    const small = ['--max-shell-gzip', '6000'];
    expect((await run('check-budget.mjs', '--dir', dir, ...small)).code).toBe(0);
    write(dir, { 'assets/index-Ab12-_Cd.js': DENSE });
    const { code, err } = await run('check-budget.mjs', '--dir', dir, ...small);
    expect(err).toMatch(/^OVER_BUDGET: app shell over 6,000 bytes gzip: /);
    expect(code).toBe(1);
  });

  it.each<[string, (dir: string) => readonly string[], RegExp]>([
    ['a file over the limit', () => ['--max-file', '100'], /file over 100 bytes: .* is \d+/],
    ['a site over the limit', () => ['--max-site', '100'], /site over 100 bytes: /],
    [
      'a link',
      (dir) => {
        symlinkSync('index.html', join(dir, 'link.html'));
        return [];
      },
      /symbolic link in the site: link\.html/,
    ],
    [
      'a site without the licence notices',
      (dir) => {
        rmSync(join(dir, 'third-party-licenses.txt'));
        return [];
      },
      /third-party-licenses\.txt is missing/,
    ],
    [
      'licence notices that leave out the service worker library',
      (dir) => {
        edit(dir, 'third-party-licenses.txt', /workbox-core.*/, '');
        return [];
      },
      /third-party-licenses\.txt is missing or lacks/,
    ],
    [
      'a tile over the limit',
      () => ['--tiles', tiles({ gzipBytes: 500_001 })],
      /tile over 500,000 bytes gzip: xx\/tiles\/200_-210\.json is 500,001/,
    ],
    [
      'a tile that is not the recorded size',
      () => ['--tiles', tiles({ bytes: 1 })],
      /tile missing or not the recorded size: xx\/tiles\/200_-210\.json/,
    ],
    [
      'a tile that no manifest lists',
      () => ['--tiles', tiles({}, { 'xx/tiles/0_0.json': '{}' })],
      /tile not listed in a manifest: xx\/tiles\/0_0\.json/,
    ],
    ['a tiles folder without tiles', () => ['--tiles', tempDir()], /no tiles found/],
  ])('refuses %s', async (_, spoil, reason) => {
    const dir = goodSite();
    const { code, err } = await run('check-budget.mjs', '--dir', dir, ...spoil(dir));
    expect(err).toMatch(reason);
    expect(err).toMatch(/^(OVER_BUDGET: .*\n)+$/);
    expect(code).toBe(1);
  });

  it('stops with exit code 2 when an argument is wrong', async () => {
    const site = goodSite();
    const calls = [
      [],
      ['--dir'],
      ['--dir', tempDir()],
      ['--dir', site, '--other', '1'],
      ['--dir', site, '--max-file', 'large'],
    ];
    for (const args of calls) {
      const { code, err } = await run('check-budget.mjs', ...args);
      expect(err).toMatch(/check-budget/);
      expect(code).toBe(2);
    }
  });
});
