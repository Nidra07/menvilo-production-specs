// Mounts the Menvilo API inside the Vite dev/preview server so the SPA and API share one origin.
import path from 'node:path';
import { DB, seedDatabase } from './db.js';
import { createApp } from './app.js';
import { REPO_ROOT } from './server-core.js';

const MAX_BODY = 1.5 * 1024 * 1024;

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX_BODY) { const e = new Error('Payload too large'); e.status = 413; reject(e); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

export function createApiMiddleware({ dbPath, env = process.env, baseDir = REPO_ROOT, now = () => new Date() } = {}) {
  const resolvedDbPath = dbPath || path.resolve(baseDir, env.MENVILO_DB_PATH || 'data/menvilo.sqlite');
  const db = new DB(resolvedDbPath);
  db.migrate(path.join(REPO_ROOT, 'workers/api/migrations'));
  seedDatabase(db, { now: now().toISOString(), env });
  const app = createApp({ db, now, env, baseDir });
  return async function menviloApi(req, res, next) {
    let url;
    try { url = new URL(req.url, 'http://localhost'); } catch { return next(); }
    if (!url.pathname.startsWith('/api/')) return next();
    try {
      const body = req.method === 'GET' || req.method === 'HEAD' ? Buffer.alloc(0) : await readBody(req);
      await app.handle(req, res, url, body);
    } catch (err) {
      if (!res.headersSent) {
        res.writeHead(err.status === 413 ? 413 : 500, { 'content-type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, error: { code: 'internal_error', message: 'Unexpected server error' } }));
      }
    }
  };
}
