/**
 * The static server the Playwright tests use: the BUILT app (app/dist) at `/`, and the committed
 * data fixture (app/e2e/fixtures/data) at `/data/`. Plain Node http, no dependency.
 *
 * Why not `vite preview`: it sends `Content-Encoding: gzip` for `.gz` files, so the browser
 * unzips them and the data client (correctly) finds the body is not the length or hash the
 * manifest states. A real host must serve the `.gz` files as opaque bytes, which is what this
 * does: `Content-Type: application/gzip` and no `Content-Encoding`. (Every deployment checks that
 * GitHub Pages does the same.)
 *
 * Only GET and HEAD of files under those two folders. No query string is used or needed.
 *
 * Two ways to use it: `node app/e2e/server.mjs`, or `startServer` from a test that publishes its
 * own copy of the app under a sub-path (release.spec.ts). The command reads these variables:
 * - CANTRE_DATA_ROOT: another data folder, for example `build/national`;
 * - CANTRE_SITE_ROOT: a finished site, with the app and its `data/`, in place of both folders. The
 *   deployment opens the site that way before it publishes it (site.spec.ts);
 * - CANTRE_E2E_PORT: another port than 4179;
 * - CANTRE_E2E_BASE: the sub-path, with a slash at both ends, for an app that was built for one
 *   with `npm run -w app build -- --base /cantre-research/`. The default is `/`.
 */
import { createReadStream, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, normalize, resolve, sep } from 'node:path';
import process from 'node:process';
import { URL, fileURLToPath } from 'node:url';

const here = fileURLToPath(new URL('.', import.meta.url));

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.gz': 'application/gzip',
};

/**
 * Serves `app` at `base` and `data` at `base` + `data/`. Port 0 takes any free port. `before` is
 * called with each path (without `base`) and awaited, so a test can slow an answer down; when it
 * returns false the connection is dropped without an answer. See server.d.mts for the types.
 */
export function startServer({
  app = join(here, '..', 'dist'),
  data = join(here, 'fixtures', 'data'),
  base = '/',
  port = 0,
  before = () => true,
} = {}) {
  /** The file for a path under `base`, or null when it is outside the two served folders. */
  const resolveFile = (path) => {
    const inData = path.startsWith('data/');
    const root = inData ? data : app;
    const relative = decodeURIComponent(inData ? path.slice('data/'.length) : path);
    const file = normalize(
      join(root, relative === '' || relative.endsWith('/') ? `${relative}index.html` : relative),
    );
    return file.startsWith(root + sep) ? file : null;
  };

  const server = createServer(async (request, response) => {
    const { pathname } = new URL(request.url ?? '/', 'http://localhost');
    const path = pathname.startsWith(base) ? pathname.slice(base.length) : null;
    if (path !== null && (await before(path)) === false) {
      request.socket.destroy();
      return;
    }
    const readable = request.method === 'GET' || request.method === 'HEAD';
    const file = readable && path !== null ? resolveFile(path) : null;
    let size = -1;
    try {
      if (file !== null && statSync(file).isFile()) {
        size = statSync(file).size;
      }
    } catch {
      size = -1;
    }
    if (file === null || size < 0) {
      response.writeHead(404, { 'Content-Type': 'text/plain' });
      response.end('not found');
      return;
    }
    response.writeHead(200, {
      'Content-Type': TYPES[extname(file)] ?? 'application/octet-stream',
      'Content-Length': size,
      // Never a Content-Encoding: the data files are served as stored.
      'Cache-Control': 'no-cache',
    });
    if (request.method === 'HEAD') {
      response.end();
      return;
    }
    createReadStream(file).pipe(response);
  });

  return new Promise((started, failed) => {
    server.once('error', failed);
    server.listen(port, '127.0.0.1', () => {
      started({
        url: `http://127.0.0.1:${String(server.address().port)}${base}`,
        close: () =>
          new Promise((closed) => {
            server.close(() => closed());
            server.closeAllConnections();
          }),
      });
    });
  });
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { CANTRE_DATA_ROOT: data, CANTRE_SITE_ROOT: site } = process.env;
  const { url } = await startServer({
    // A relative folder is read from where the command is run.
    ...(data === undefined ? {} : { data: resolve(data) }),
    ...(site === undefined ? {} : { app: resolve(site), data: resolve(site, 'data') }),
    base: process.env['CANTRE_E2E_BASE'] ?? '/',
    port: Number(process.env['CANTRE_E2E_PORT'] ?? '4179'),
  });
  process.stdout.write(`CANTRE e2e server on ${url}\n`);
}
