import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { MANIFEST, edit, goodSite, hash, run, tempDir, write } from './helpers.js';

const SNAPSHOT = `data/${MANIFEST.snapshot.path}`;
const DETAILS = `data/${MANIFEST.assetDetails.path}`;

const manifest = (change: object): Record<string, string> => ({
  'data/manifest.json': JSON.stringify({ ...MANIFEST, ...change }),
});

describe('check-site', () => {
  it('passes a whole site', async () => {
    expect(await run('check-site.mjs', goodSite())).toEqual({
      code: 0,
      out: expect.stringContaining('is whole') as string,
      err: '',
    });
  });

  it.each<[string, (dir: string) => void, RegExp]>([
    [
      'an empty data folder',
      (dir) => {
        rmSync(join(dir, 'data'), { recursive: true });
      },
      /data\/manifest\.json/,
    ],
    [
      'a manifest that is not JSON',
      (dir) => {
        write(dir, { 'data/manifest.json': '<!doctype html>' });
      },
      /data\/manifest\.json/,
    ],
    [
      'a manifest that names no snapshot',
      (dir) => {
        write(dir, manifest({ snapshot: undefined }));
      },
      /snapshot/,
    ],
    [
      'a data file outside the data folder',
      (dir) => {
        write(dir, manifest({ snapshot: { ...MANIFEST.snapshot, path: '../index.html' } }));
      },
      /snapshot.*\.\.\/index\.html/,
    ],
    [
      'no snapshot file',
      (dir) => {
        rmSync(join(dir, SNAPSHOT));
      },
      /snapshot\.bin\.gz is not there/,
    ],
    [
      'an empty snapshot, even if the manifest says so',
      (dir) => {
        const empty = { path: MANIFEST.snapshot.path, gzipBytes: 0, sha256: hash('sha256', '') };
        write(dir, { [SNAPSHOT]: '', ...manifest({ snapshot: empty }) });
      },
      /snapshot\.bin\.gz is empty/,
    ],
    [
      'asset details that were cut off',
      (dir) => {
        write(dir, { [DETAILS]: 'cut off' });
      },
      /asset-details\.json\.gz has 7 bytes, but the manifest says \d+/,
    ],
    [
      'asset details of the right size with other content',
      (dir) => {
        write(dir, { [DETAILS]: 'x'.repeat(MANIFEST.assetDetails.gzipBytes) });
      },
      /asset-details\.json\.gz is not the file in the manifest/,
    ],
    [
      'a page that was built for another address',
      (dir) => {
        edit(dir, 'index.html', /"\/cantre-research\//g, '"/');
      },
      /asks for \/icons\/icon-192\.png, .* asks for \/assets\/index-Ab12-_Cd\.js, /s,
    ],
    [
      'a page that does not say where the site will be',
      (dir) => {
        edit(dir, 'index.html', 'canonical', 'other');
      },
      /index\.html has no canonical link/,
    ],
    [
      'no page at all',
      (dir) => {
        rmSync(join(dir, 'index.html'));
      },
      /there is no index\.html/,
    ],
    [
      'an app file that is empty',
      (dir) => {
        write(dir, { 'assets/index-Ab12-_Cd.js': '' });
      },
      /assets\/index-Ab12-_Cd\.js is empty/,
    ],
    [
      'no service worker',
      (dir) => {
        rmSync(join(dir, 'sw.js'));
      },
      /no sw\.js/,
    ],
    [
      'a service worker that was cut off after its list',
      (dir) => {
        edit(dir, 'sw.js', '],{});', '],{');
      },
      /sw\.js is not a valid script/,
    ],
    [
      'a service worker that loads its code from a second file',
      (dir) => {
        edit(dir, 'sw.js', /^/, 'define(["./workbox-1a2b3c4d"],function(){});');
      },
      /sw\.js loads its code from a second script/,
    ],
    [
      'a separate Workbox file',
      (dir) => {
        write(dir, { 'workbox-1a2b3c4d.js': 'its code' });
      },
      /workbox-1a2b3c4d\.js belongs inside sw\.js/,
    ],
    [
      'a service worker that imports a script that is not published',
      (dir) => {
        edit(dir, 'sw.js', 'importScripts("sw-cleanup.js")', 'importScripts("gone.js")');
      },
      /sw\.js has importScripts\("gone\.js"\)/,
    ],
    [
      'a service worker without an offline list',
      (dir) => {
        edit(dir, 'sw.js', /\[.*\]/, '[]');
      },
      /no offline list/,
    ],
    [
      'a published file that is not in the offline list',
      (dir) => {
        write(dir, { 'assets/chart-12345678.js': 'new' });
      },
      /assets\/chart-12345678\.js is not in the offline list/,
    ],
    [
      'an offline list with a file that is not published',
      (dir) => {
        rmSync(join(dir, 'icons/icon-192.png'));
      },
      /names icons\/icon-192\.png, which is not a published file/,
    ],
    [
      'an offline list with rail data in it',
      (dir) => {
        edit(dir, 'sw.js', '[', '[{url:"data/manifest.json",revision:null},');
      },
      /names data\/manifest\.json/,
    ],
    [
      'a listed file that changed after the list was made',
      (dir) => {
        write(dir, { 'third-party-licenses.txt': 'changed' });
      },
      /third-party-licenses\.txt .*revision/,
    ],
    [
      'a file without a revision and without a hash in its name',
      (dir) => {
        edit(dir, 'sw.js', /("icons\/icon-192\.png",revision:)"\w+"/, '$1null');
      },
      /icons\/icon-192\.png .*revision/,
    ],
    [
      'a page that is not the one that the service worker expects',
      (dir) => {
        edit(dir, 'sw.js', /sha384-./, 'sha384-_');
      },
      /index\.html .*integrity/,
    ],
    [
      'a page without an integrity value',
      (dir) => {
        edit(dir, 'sw.js', /,integrity:"[^"]*"/, '');
      },
      /index\.html .*integrity/,
    ],
  ])('refuses %s', async (_, spoil, reason) => {
    const dir = goodSite();
    spoil(dir);
    const { code, err } = await run('check-site.mjs', dir);
    expect(err).toMatch(reason);
    expect(err).toMatch(/^(NOT_WHOLE: .*\n)+$/);
    expect(code).toBe(1);
  });

  it('says how it is used when the folder is missing', async () => {
    const calls = [[], [join(tempDir(), 'nothing')], [goodSite(), 'more']];
    for (const args of calls) {
      const { code, err } = await run('check-site.mjs', ...args);
      expect(err).toContain('usage: node scripts/check-site.mjs SITE_DIR');
      expect(code).toBe(2);
    }
  });
});
