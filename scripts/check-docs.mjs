/**
 * Link check for the documents: every relative link in a Markdown file must lead to a file or a
 * folder in the repository, and every #anchor to a heading. Web addresses are not checked, so
 * nothing is requested from any site.
 *
 * Usage: node scripts/check-docs.mjs
 *
 * The file names come from git, not from the disk: tracked files, and new files that are not
 * ignored. A link to an ignored file, or one with a wrong capital letter, works on a Mac and is
 * broken on GitHub, so it is reported.
 *
 * Anchors follow GitHub's rule. Take the text of the heading without its markup, in lower case.
 * Keep letters, digits, spaces, hyphens and underscores only, and turn each space into a hyphen.
 * A repeated heading gets -1, then -2. Only headings written with # are known here. An anchor on
 * a file that is not Markdown (#L10 on code) is not checked.
 *
 * Exit codes: 0 no broken link, 1 at least one (one line for each) or no document at all.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join, posix } from 'node:path';
import process from 'node:process';
import { URL, fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

/** What a link can lead to: [text](target), ![alt](<target>), [label]: target, href="target". */
const LINK =
  /\]\(\s*(?:<([^>\n]*)>|((?:[^\s()]|\([^\s()]*\))+))|^ {0,3}\[[^\]^][^\]]*\]:\s*<?([^\s>]+)|\b(?:href|src)="([^"]+)"/gm;

/** The files git lists that are still on disk, as paths from the repository root. */
function listed(...options) {
  return execFileSync('git', ['ls-files', '-z', ...options], { cwd: ROOT, encoding: 'utf8' })
    .split('\0')
    .filter((path) => path !== '' && existsSync(join(ROOT, path)));
}

const files = new Set([...listed('--cached'), ...listed('--others', '--exclude-standard')]);
const folders = new Set(['.']);
for (const file of files) {
  for (let up = posix.dirname(file); !folders.has(up); up = posix.dirname(up)) folders.add(up);
}

/** A Markdown file with its fenced code blocks emptied. Every line keeps its number. */
function readWithoutFences(file) {
  let fence = null;
  return readFileSync(join(ROOT, file), 'utf8')
    .split('\n')
    .map((line) => {
      const [, mark, rest] = /^[\s>]*(`{3,}|~{3,})(.*)$/.exec(line) ?? [];
      if (fence === null) {
        fence = mark ?? null;
        return fence === null ? line : '';
      }
      if (mark?.startsWith(fence) && rest.trim() === '') fence = null;
      return '';
    })
    .join('\n');
}

/** Blank `code`, which may run over a line end but not over an empty line. */
function withoutCode(text) {
  return text.replace(/(?<![\\`])(`+)(?!`)(?:(?!\n\s*\n)[^])*?(?<!`)\1(?!`)/g, (code) =>
    code.replace(/[^\n]/g, ' '),
  );
}

/** The text of a heading: code keeps its content, a link its text, _emphasis_ its words. */
function plainText(heading) {
  return heading.replace(
    /`+([^`]+)`+|!\[[^\]]*\]\([^)]*\)|\[([^\]]*)\]\([^)]*\)|<\/?[a-z][^>]*>|(?<!\w)_+(\S(?:.*?\S)?)_+(?!\w)/gi,
    (_, code = '', link = '', emphasis = '') => code + link + emphasis,
  );
}

const anchorCache = new Map();

/** The anchors of a Markdown file, as GitHub names them. */
function anchorsOf(file) {
  const known = anchorCache.get(file);
  if (known !== undefined) return known;
  const anchors = new Set();
  const uses = new Map();
  for (const [, heading] of readWithoutFences(file).matchAll(
    /^ {0,3}#{1,6}[ \t]+(.*?)(?:[ \t]+#+)?[ \t]*$/gm,
  )) {
    const name = plainText(heading)
      .toLowerCase()
      .replace(/[^\p{L}\p{M}\p{N}\p{Pc}\- ]/gu, '')
      .replaceAll(' ', '-');
    const repeat = uses.get(name) ?? 0;
    uses.set(name, repeat + 1);
    anchors.add(repeat === 0 ? name : `${name}-${repeat}`);
  }
  anchorCache.set(file, anchors);
  return anchors;
}

/** Why the link in `file` is broken, or null when it is good or is a web address. */
function problemWith(file, target) {
  if (/^(?:[a-z][a-z\d+.-]*:|\/\/)/i.test(target)) return null;
  let parts;
  try {
    parts = target.split('#').map((part) => decodeURIComponent(part));
  } catch {
    return 'a % code in the address is wrong';
  }
  const [path, anchor] = parts;
  const from = path.startsWith('/') ? '.' : posix.dirname(file);
  const to = path === '' ? file : posix.join(from, path).replace(/\/$/, '');
  if (!files.has(to) && !folders.has(to)) return `there is no ${to}`;
  if (anchor && to.endsWith('.md') && !anchorsOf(to).has(anchor)) return `no such heading in ${to}`;
  return null;
}

const documents = [...files].filter((file) => file.endsWith('.md')).sort();
let links = 0;
let broken = 0;
for (const file of documents) {
  const text = withoutCode(readWithoutFences(file));
  for (const match of text.matchAll(LINK)) {
    const target = match.slice(1).find((part) => part !== undefined);
    const problem = problemWith(file, target);
    links += 1;
    if (problem === null) continue;
    broken += 1;
    const line = text.slice(0, match.index).split('\n').length;
    process.stderr.write(`${file}:${line}: broken link ${target} (${problem})\n`);
  }
}
process.stdout.write(
  `check-docs: ${links} links in ${documents.length} documents, ${broken} broken\n`,
);
process.exitCode = broken === 0 && documents.length > 0 ? 0 : 1;
