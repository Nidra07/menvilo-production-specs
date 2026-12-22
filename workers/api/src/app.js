import { HttpError, unauthorized, forbidden } from './util.js';
import { getPlatformSettings } from './db.js';
import { createAuthRoutes } from './handlers/auth.js';
import { createPlatformRoutes } from './handlers/platform.js';
import { createStaffRoutes } from './handlers/staff.js';
import { createPublicRoutes } from './handlers/public.js';
import { getSessionFromRequest, checkCsrf } from './auth.js';

const MUTATING = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

function compile(pattern) {
  const keys = [];
  const parts = pattern.split('/').map((seg) => {
    if (seg.length > 1 && seg[0] === ':') {
      keys.push(seg.slice(1));
      return '([^/]+)';
    }
    return seg.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  });
  const regex = new RegExp('^' + parts.join('/') + '$');
  return { regex, keys };
}

export function createApp({ db, now = () => new Date(), env = process.env, baseDir }) {
  const routes = [];
  const rateBuckets = new Map();
  const loginFails = new Map();
  const loginGuard = {
    check(key, max, windowMs, nowMs) {
      const b = loginFails.get(key);
      if (!b) return true;
      if (b.resetAt <= nowMs) { loginFails.delete(key); return true; }
      return b.count < max;
    },
    fail(key, windowMs, nowMs) {
      const b = loginFails.get(key);
      if (!b || b.resetAt <= nowMs) loginFails.set(key, { count: 1, resetAt: nowMs + windowMs });
      else b.count += 1;
    },
    reset(key) { loginFails.delete(key); }
  };

  function add(method, pattern, handler, opts = {}) {
    const { regex, keys } = compile(pattern);
    routes.push({
      method,
      pattern,
      regex,
      keys,
      handler,
      auth: opts.auth || 'public',
      roles: opts.roles || null,
      feature: opts.feature || null,
      publicMutation: Boolean(opts.publicMutation)
    });
  }

  const helpers = {
    add,
    get: (p, h, o) => add('GET', p, h, o),
    post: (p, h, o) => add('POST', p, h, o),
    put: (p, h, o) => add('PUT', p, h, o),
    patch: (p, h, o) => add('PATCH', p, h, o),
    del: (p, h, o) => add('DELETE', p, h, o)
  };

  createAuthRoutes(helpers);
  createPlatformRoutes(helpers);
  createStaffRoutes(helpers);
  createPublicRoutes(helpers);

  function rateLimit(key, limit, windowMs, nowMs) {
    const bucket = rateBuckets.get(key);
    if (!bucket || bucket.resetAt <= nowMs) {
      rateBuckets.set(key, { count: 1, resetAt: nowMs + windowMs });
      return true;
    }
    bucket.count += 1;
    return bucket.count <= limit;
  }

  async function handle(req, res, parsedUrl, bodyBuffer) {
    const url = parsedUrl;
    const nowDate = now();
    const nowIso = nowDate.toISOString();
    const requestId = req.headers['x-request-id'] || `req_${Math.random().toString(36).slice(2, 10)}`;
    const remote = String(req.socket?.remoteAddress || '');
    const loopback = remote === '127.0.0.1' || remote === '::1' || remote === '::ffff:127.0.0.1';
    const trustProxy = loopback || env.TRUST_PROXY === '1' || env.TRUST_PROXY === 'true';
    const forwarded = trustProxy
      ? String(req.headers['x-forwarded-for'] || '').split(',').map((s) => s.trim()).filter(Boolean)
      : [];
    const ip = (forwarded.length ? forwarded[forwarded.length - 1] : remote).trim();
    const method = (req.method || 'GET').toUpperCase();

    const ctx = {
      req, res, db, env, baseDir, nowDate, nowIso, ip, requestId,
      url, query: Object.fromEntries(url.searchParams.entries()), params: {},
      body: null, session: null, user: null, platformSettings: getPlatformSettings(db),
      rateLimit: (key, limit, windowMs) => rateLimit(key, limit, windowMs, nowDate.getTime()),
      loginGuard: {
        check: (key, max, windowMs) => loginGuard.check(key, max, windowMs, nowDate.getTime()),
        fail: (key, windowMs) => loginGuard.fail(key, windowMs, nowDate.getTime()),
        reset: (key) => loginGuard.reset(key)
      },
      json(status, data, headers = {}, cookies = []) { sendJson(res, status, data, headers, cookies); },
      ok(data, status = 200, headers = {}, cookies = []) { sendJson(res, status, { ok: true, data }, headers, cookies); },
      fail(status, code, message, details, headers = {}) { sendJson(res, status, { ok: false, error: { code, message, ...(details ? { details } : {}) } }, { 'x-request-id': requestId, ...headers }); },
      raw(status, text, contentType, headers = {}) {
        res.writeHead(status, { 'content-type': contentType, 'x-request-id': requestId, ...headers });
        res.end(text);
      },
      redirect(location, status = 302) { res.writeHead(status, { location, 'x-request-id': requestId }); res.end(); }
    };

    try {
      const match = routes.find((r) => r.method === method && r.regex.test(url.pathname));
      if (!match) {
        const pathOnly = routes.some((r) => r.regex.test(url.pathname));
        return ctx.fail(pathOnly ? 405 : 404, pathOnly ? 'method_not_allowed' : 'not_found', pathOnly ? 'Method not allowed' : 'Endpoint not found');
      }
      const m = url.pathname.match(match.regex);
      match.keys.forEach((key, i) => { ctx.params[key] = decodeURIComponent(m[i + 1]); });

      // Body parsing
      ctx.rawBody = bodyBuffer.length > 0 ? bodyBuffer.toString('utf8') : '';
      if (MUTATING.has(method) && bodyBuffer.length > 0) {
        const ct = String(req.headers['content-type'] || '').toLowerCase();
        if (ct.includes('application/json')) {
          if (bodyBuffer.length > 1_500_000) throw new HttpError(413, 'payload_too_large', 'Request body is too large');
          try { ctx.body = JSON.parse(bodyBuffer.toString('utf8')); } catch { throw new HttpError(400, 'invalid_json', 'Request body must be valid JSON'); }
          if (ctx.body === null || typeof ctx.body !== 'object' || Array.isArray(ctx.body)) ctx.body = {};
        } else if (ct.includes('application/x-www-form-urlencoded')) {
          ctx.body = Object.fromEntries(new URLSearchParams(bodyBuffer.toString('utf8')).entries());
        } else {
          ctx.body = { __raw: bodyBuffer.toString('utf8') };
        }
      } else if (MUTATING.has(method)) {
        ctx.body = {};
      }

      // Session
      const authInfo = getSessionFromRequest(db, req, nowIso);
      if (authInfo) {
        ctx.session = authInfo.session;
        ctx.user = authInfo.user;
      }

      if (match.auth !== 'public') {
        if (!ctx.user) throw unauthorized();
        if (match.auth === 'any') { /* any authenticated user */ }
        if (match.auth === 'platform' && ctx.user.role !== 'platform_owner') throw forbidden('Platform Owner access required');
        if (match.auth === 'staff') {
          if (!['owner', 'manager', 'waiter', 'cashier', 'kitchen'].includes(ctx.user.role) || !ctx.user.restaurant_id) {
            throw forbidden('Restaurant staff access required');
          }
          if (match.roles && !match.roles.includes(ctx.user.role)) throw forbidden('Your role cannot perform this action');
        }
        if (match.auth === 'owner' && ctx.user.role !== 'owner') throw forbidden('Owner access required');
        if (MUTATING.has(method)) checkCsrf(req, ctx.session);
      } else if (match.publicMutation && ctx.user && ctx.session && MUTATING.has(method)) {
        // Public mutations with an active session still validate CSRF
        if (match.roles?.includes('session_csrf')) checkCsrf(req, ctx.session);
      }

      const result = await match.handler(ctx);
      if (result !== undefined && !res.headersSent) {
        if (result && result.__raw !== undefined) {
          res.writeHead(result.status || 200, { 'content-type': result.contentType || 'text/plain; charset=utf-8', ...(result.headers || {}) });
          res.end(result.__raw);
        } else {
          ctx.ok(result);
        }
      }
    } catch (err) {
      if (res.headersSent) return;
      if (err instanceof HttpError || (err && typeof err.status === 'number' && err.status >= 400 && err.status < 600)) {
        return ctx.fail(err.status, err.code || 'error', err.message || 'Request failed', err.details);
      }
      if (err && /UNIQUE constraint failed/i.test(err.message || '')) {
        return ctx.fail(409, 'conflict', 'This record already exists or conflicts with existing data');
      }
      // Never leak internal errors or secrets to the client
      console.error(`[${requestId}] ${method} ${url.pathname}:`, err?.message || err);
      return ctx.fail(500, 'internal_error', 'Something went wrong on the server');
    }
  }

  return { handle, routes, rateBuckets };
}

export function sendJson(res, status, payload, headers = {}, cookies = []) {
  const body = JSON.stringify(payload);
  const h = {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(body),
    'cache-control': 'no-store',
    ...headers
  };
  if (cookies.length) h['set-cookie'] = cookies;
  res.writeHead(status, h);
  res.end(body);
}
