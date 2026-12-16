// Dev static server for every app except $HOT (see dev.sh): serves
// dist/dev/<app>/browser on the app's port from angular.json, falls back to
// index.html for page requests (SPA deep links) and proxies /api to
// API_TARGET, like proxy.conf.mjs does for `ng serve`. No dependencies.
import { createReadStream, readFileSync } from 'node:fs';
import { stat } from 'node:fs/promises';
import http from 'node:http';
import { extname, join, normalize, sep } from 'node:path';

const api = new URL(process.env.API_TARGET ?? 'http://localhost:8400');
const workspace = JSON.parse(readFileSync('angular.json', 'utf8'));

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
  '.map': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.txt': 'text/plain; charset=utf-8',
  '.pdf': 'application/pdf',
  '.wasm': 'application/wasm',
};

function proxy(req, res) {
  const upstream = http.request(
    {
      hostname: api.hostname,
      port: api.port,
      method: req.method,
      path: req.url,
      headers: req.headers,
    },
    (answer) => {
      res.writeHead(answer.statusCode, answer.headers);
      answer.pipe(res);
    },
  );
  upstream.on('error', (err) => {
    if (!res.headersSent) res.writeHead(502, { 'content-type': 'text/plain' });
    res.end(`dev-static: backend unreachable (${err.message})\n`);
  });
  req.pipe(upstream);
}

async function file(path) {
  try {
    return (await stat(path)).isFile() ? path : null;
  } catch {
    return null;
  }
}

async function serveStatic(root, app, req, res) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405).end();
    return;
  }
  const pathname = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  const target = normalize(join(root, pathname));
  let path = target.startsWith(root + sep) ? await file(target) : null;
  if (!path && (req.headers.accept ?? '').includes('text/html')) {
    path = await file(join(root, 'index.html'));
    if (!path) {
      res.writeHead(503, { 'content-type': 'text/plain; charset=utf-8' });
      res.end(`${app} is not built yet (or its build failed): see the frontend container logs.\n`);
      return;
    }
  }
  if (!path) {
    res.writeHead(404).end();
    return;
  }
  res.writeHead(200, {
    'content-type': TYPES[extname(path)] ?? 'application/octet-stream',
    'cache-control': 'no-cache',
  });
  if (req.method === 'HEAD') res.end();
  else createReadStream(path).pipe(res);
}

for (const [app, project] of Object.entries(workspace.projects)) {
  if (project.projectType !== 'application' || app === process.env.HOT) continue;
  const port = project.architect.serve.options.port;
  const root = join(process.cwd(), 'dist', 'dev', app, 'browser');
  http
    .createServer((req, res) => {
      if (/^\/api(\/|\?|$)/.test(req.url)) proxy(req, res);
      else serveStatic(root, app, req, res).catch((err) => res.destroy(err));
    })
    .listen(port, '0.0.0.0', () => console.log(`[dev] ${app} (static) on :${port}`));
}
