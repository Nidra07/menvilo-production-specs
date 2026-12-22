import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DB, seedDatabase } from './db.js';
import { createApp } from './app.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = path.resolve(HERE, '../../..');

const MAX_BODY = 1.5 * 1024 * 1024;
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8'
};

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX_BODY) {
        const e = new Error('Payload too large');
        e.status = 413;
        reject(e);
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function serveStatic(req, res, baseDir, pathname) {
  const distDir = path.join(baseDir, 'dist');
  if (!fs.existsSync(distDir)) return false;
  let rel = decodeURIComponent(pathname);
  if (rel === '/' || !path.extname(rel)) rel = '/index.html';
  const filePath = path.normalize(path.join(distDir, rel));
  if (!filePath.startsWith(distDir)) return false;
  if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    if (rel === '/index.html') return false;
    return serveStatic(req, res, baseDir, '/index.html');
  }
  const ext = path.extname(filePath).toLowerCase();
  const headers = { 'content-type': MIME[ext] || 'application/octet-stream' };
  if (rel !== '/index.html') headers['cache-control'] = 'public, max-age=3600';
  res.writeHead(200, headers);
  fs.createReadStream(filePath).pipe(res);
  return true;
}

export function createMenviloServer({ dbPath, env = process.env, baseDir = REPO_ROOT, now = () => new Date(), seed = true, serveStaticFiles = true } = {}) {
  const resolvedDbPath = dbPath || path.resolve(baseDir, env.MENVILO_DB_PATH || 'data/menvilo.sqlite');
  const db = new DB(resolvedDbPath);
  db.migrate(path.join(HERE, '../migrations'));
  if (seed) seedDatabase(db, { now: now().toISOString(), env });
  const app = createApp({ db, now, env, baseDir });

  const server = http.createServer(async (req, res) => {
    let url;
    try {
      url = new URL(req.url, 'http://localhost');
    } catch {
      res.writeHead(400).end('Bad request');
      return;
    }
    const isApi = url.pathname.startsWith('/api/');
    if (!isApi && serveStaticFiles && (req.method === 'GET' || req.method === 'HEAD')) {
      if (serveStatic(req, res, baseDir, url.pathname)) return;
    }
    try {
      const body = req.method === 'GET' || req.method === 'HEAD' ? Buffer.alloc(0) : await readBody(req);
      await app.handle(req, res, url, body);
    } catch (err) {
      const status = err.status === 413 ? 413 : 500;
      if (!res.headersSent) {
        res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, error: { code: status === 413 ? 'payload_too_large' : 'internal_error', message: status === 413 ? 'Request body is too large' : 'Unexpected server error' } }));
      }
    }
  });

  return {
    server, db, app,
    listen(port = 0, host = '127.0.0.1') {
      return new Promise((resolve) => {
        server.listen(port, host, () => {
          const addr = server.address();
          resolve({ port: addr.port, host, url: `http://${host}:${addr.port}` });
        });
      });
    },
    close() {
      return new Promise((resolve) => server.close(() => resolve()));
    }
  };
}
