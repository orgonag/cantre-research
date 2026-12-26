import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { run, tempDir, write } from './helpers.js';
import type { Files } from './helpers.js';

const SCRIPT = readFileSync(new URL('../check-docs.mjs', import.meta.url));

/** Runs a copy of the script in a new repository with these files. */
function checkDocs(files: Files) {
  const dir = tempDir();
  write(dir, { ...files, 'scripts/check-docs.mjs': SCRIPT });
  execFileSync('git', ['init', '--quiet', dir]);
  return run(join(dir, 'scripts/check-docs.mjs'));
}

describe('check-docs', () => {
  it('passes links that lead somewhere', async () => {
    const { code, out, err } = await checkDocs({
      'README.md': [
        '# Start *here*, `now`!',
        '[file](docs/guide.md) ![picture](<docs/a picture.png>) [folder](docs/)',
        '[heading](docs/guide.md#a-heading--with-a-dash) [again](docs/guide.md#twice-1) [here](#start-here-now)',
        '[label] <a href="docs/guide.md">html</a> [code](docs/code.mjs#L10)',
        '[site](https://example.org/nothing) [mail](mailto:nobody@example.org)',
        '`[code](nothing.md)`',
        '```',
        '',
        '[fenced](nothing.md)',
        '```',
        '[label]: docs/guide.md',
      ].join('\n'),
      'docs/guide.md': '## A heading — with a dash\n## Twice\n## Twice\n[up](../README.md)\n',
      'docs/a picture.png': '',
      'docs/code.mjs': '',
    });
    expect(err).toBe('');
    expect(out).toBe('check-docs: 12 links in 2 documents, 0 broken\n');
    expect(code).toBe(0);
  });

  it.each([
    ['a missing file', 'docs/nothing.md', 'there is no docs/nothing.md'],
    ['a missing heading', 'docs/guide.md#nothing', 'no such heading in docs/guide.md'],
    ['a wrong capital letter', 'docs/Guide.md', 'there is no docs/Guide.md'],
    ['a file that git ignores', 'build/page.md', 'there is no build/page.md'],
    ['a wrong % code', 'docs/%zz.md', 'a % code in the address is wrong'],
  ])('reports %s with its line', async (_, target, reason) => {
    const { code, err } = await checkDocs({
      'README.md': `# Start\n\nSee [this](${target}).\n`,
      'docs/guide.md': '# Guide\n',
      'build/page.md': '# Page\n',
      '.gitignore': 'build/\n',
    });
    expect(err).toBe(`README.md:3: broken link ${target} (${reason})\n`);
    expect(code).toBe(1);
  });

  it('fails when there is no document', async () => {
    const { code, out } = await checkDocs({});
    expect(out).toBe('check-docs: 0 links in 0 documents, 0 broken\n');
    expect(code).toBe(1);
  });
});
