import { symlinkSync } from 'node:fs';
import type { RequestListener } from 'node:http';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { MANIFEST, SITE, goodSite, hash, run, serve, tempDir, write } from './helpers.js';

const SNAPSHOT = `data/${MANIFEST.snapshot.path}`;
const LIST = Object.keys(SITE)
  .sort()
  .map((path) => {
    const body = Buffer.from(SITE[path] ?? '');
    return `${hash('sha256', body)} ${String(body.length)} ${path}\n`;
  })
  .join('');

describe('site-files list', () => {
  it('prints the SHA-256, the size and the path of every file', async () => {
    expect(await run('site-files.mjs', 'list', goodSite())).toEqual({
      code: 0,
      out: LIST,
      err: '',
    });
  });

  it.each<[string, (dir: string) => void, string]>([
    [
      'a hidden file',
      (dir) => {
        write(dir, { 'data/.DS_Store': 'x' });
      },
      'data/.DS_Store',
    ],
    [
      'a link',
      (dir) => {
        symlinkSync('index.html', join(dir, 'link.html'));
      },
      'link.html',
    ],
  ])('refuses %s', async (_, spoil, path) => {
    const dir = goodSite();
    spoil(dir);
    const { code, out, err } = await run('site-files.mjs', 'list', dir);
    expect(err).toMatch(/^NOT_LISTED: /);
    expect(err).toContain(path);
    expect(out).toBe('');
    expect(code).toBe(1);
  });

  it('refuses a folder without a home page', async () => {
    const { code, err } = await run('site-files.mjs', 'list', tempDir());
    expect(err).toBe('NOT_LISTED: no index.html\n');
    expect(code).toBe(1);
  });
});

/** Checks the live copy at `url` against `list`. With no minutes, every file is tried once. */
function check(url: string, options: readonly string[] = ['--minutes', '0'], list = LIST) {
  const dir = tempDir();
  write(dir, { 'list.txt': list });
  return run('site-files.mjs', 'check', url, join(dir, 'list.txt'), ...options);
}

/**
 * The good site under a sub-path, on a host like GitHub Pages: text is compressed on the way, and
 * the .gz data files are sent as stored. `changed` replaces the answer for one path.
 */
async function publish(changed: Readonly<Record<string, RequestListener>> = {}) {
  const asked: string[] = [];
  const root = await serve((request, response) => {
    const path = (request.url ?? '').replace('/cantre-research/', '');
    asked.push(path);
    const answer = changed[path];
    const body = SITE[path === '' ? 'index.html' : path];
    if (answer !== undefined) answer(request, response);
    else if (body === undefined) response.writeHead(404).end();
    else if (typeof body !== 'string') response.end(body);
    else response.writeHead(200, { 'content-encoding': 'gzip' }).end(gzipSync(body));
  });
  return { url: `${root}cantre-research/`, asked };
}

describe('site-files check', () => {
  it('passes a whole site', async () => {
    const { url } = await publish();
    const { code, out } = await check(url);
    expect(out).toContain(`${url} is whole: ${String(Object.keys(SITE).length)} files`);
    expect(code).toBe(0);
  });

  it.each<[string, string, RequestListener, string]>([
    [
      'a missing file',
      'sw.js',
      (_, response) => {
        response.writeHead(404).end();
      },
      'the server answered 404',
    ],
    [
      'a file with one changed byte',
      SNAPSHOT,
      (_, response) => {
        const body = Buffer.from(SITE[SNAPSHOT] ?? '');
        response.end(body.fill(body.readUInt8(20) ^ 1, 20, 21));
      },
      'the right size but not the right content',
    ],
    [
      'a file of another size',
      'manifest.webmanifest',
      (_, response) => {
        response.end('{}');
      },
      '2 bytes, expected 18',
    ],
    [
      'a data file with a Content-Encoding header',
      SNAPSHOT,
      (_, response) => {
        response.writeHead(200, { 'content-encoding': 'gzip' }).end(SITE[SNAPSHOT]);
      },
      'sent with Content-Encoding: gzip, so the app cannot use it',
    ],
    [
      'a file that is cut off',
      SNAPSHOT,
      (_, response) => {
        response.writeHead(200, { 'content-length': 100 });
        response.write('part', () => response.destroy());
      },
      'no complete answer',
    ],
    [
      'an old home page at the address that people open',
      '',
      (_, response) => {
        response.end('old');
      },
      '3 bytes, expected',
    ],
  ])('refuses %s', async (_, path, answer, problem) => {
    const { url } = await publish({ [path]: answer });
    const { code, err } = await check(url);
    expect(err).toContain(`WRONG: ${url}${path}: ${problem}`);
    expect(err.match(/^WRONG/gm)).toHaveLength(1);
    expect(code).toBe(1);
  });

  it('gives up a request that hangs', async () => {
    const { url } = await publish({ [SNAPSHOT]: () => undefined });
    const { code, err } = await check(url, ['--minutes', '0', '--timeout', '1']);
    expect(err).toMatch(/snapshot\.bin\.gz: no complete answer \(.*timeout\)/);
    expect(code).toBe(1);
  });

  it('fetches only the wrong files again, until they are right', async () => {
    let calls = 0;
    const { url, asked } = await publish({
      'sw.js': (_, response) => {
        calls += 1;
        response.end(calls < 3 ? 'old' : SITE['sw.js']);
      },
    });
    const { code } = await check(url, ['--minutes', '1', '--pause', '0']);
    expect(asked.slice(-2)).toEqual(['sw.js', 'sw.js']);
    expect(asked).toHaveLength(Object.keys(SITE).length + 1 + 2); // the home page has two addresses
    expect(code).toBe(0);
  });

  it.each([
    ['an empty list', ''],
    ['a list that was cut off', LIST.slice(0, -5)],
    ['a list without the home page', LIST.replace(/.* index\.html\n/, '')],
  ])('does not trust %s', async (_, list) => {
    const { code, err } = await check('http://127.0.0.1:1/', [], list);
    expect(err).toContain('not a list of a whole site');
    expect(code).toBe(2);
  });
});

it('says what is wrong with an argument, and how it is used', async () => {
  const check = ['check', 'http://127.0.0.1:1/', 'no-such-list.txt'];
  const calls: [readonly string[], string][] = [
    [[], 'missing or wrong argument'],
    [['list'], 'missing or wrong argument'],
    [['check', 'http://127.0.0.1:1/'], 'missing or wrong argument'],
    [[...check, 'more'], 'too many arguments'],
    [['list', 'no-such-folder'], 'no such file or directory'],
    [check, 'no such file or directory'],
    [['check', 'not an address', 'list.txt'], 'not a web address'],
    [[...check, '--minutes', 'long'], 'must be numbers'],
    [[...check, '--pause', 'long'], 'must be numbers'],
    [[...check, '--timeout', 'long'], 'must be numbers'],
    [[...check, '--other'], "Unknown option '--other'"],
  ];
  for (const [args, problem] of calls) {
    const { code, err } = await run('site-files.mjs', ...args);
    expect(err).toContain(problem);
    expect(err).toContain('usage: node scripts/site-files.mjs list SITE_DIR');
    expect(code).toBe(2);
  }
});
