import {
  newId, sha256, randomToken, hashPassword, verifyPassword, HttpError, unauthorized, forbidden, timingSafeEqualHex
} from './util.js';
import { audit } from './db.js';

export const SESSION_COOKIE = 'menvilo_session';
export const SESSION_TTL_MS = 12 * 60 * 60 * 1000;
export const REAUTH_TTL_MS = 10 * 60 * 1000;

export function parseCookies(req) {
  const header = req.headers.cookie || '';
  const out = {};
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (k) {
      try { out[k] = decodeURIComponent(v); } catch { /* ignore malformed cookie */ }
    }
  }
  return out;
}

export function sessionCookie(token, { maxAge = SESSION_TTL_MS / 1000, secure = false } = {}) {
  return `${SESSION_COOKIE}=${encodeURIComponent(token)}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${maxAge}${secure ? '; Secure' : ''}`;
}

export function clearSessionCookie() {
  return `${SESSION_COOKIE}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0`;
}

export function createSession(db, userId, { ip = null, userAgent = null, nowIso }) {
  const token = randomToken(32);
  const csrf = randomToken(18);
  const expiresAt = new Date(new Date(nowIso).getTime() + SESSION_TTL_MS).toISOString();
  db.run(
    'INSERT INTO sessions (token_hash, user_id, csrf_token, created_at, expires_at, ip, user_agent) VALUES (?, ?, ?, ?, ?, ?, ?)',
    sha256(token), userId, csrf, nowIso, expiresAt, ip, userAgent ? String(userAgent).slice(0, 200) : null
  );
  return { token, csrf, expiresAt };
}

export function getSessionFromRequest(db, req, nowIso) {
  const cookies = parseCookies(req);
  const token = cookies[SESSION_COOKIE];
  if (!token) return null;
  const hash = sha256(token);
  const session = db.get('SELECT * FROM sessions WHERE token_hash = ?', hash);
  if (!session) return null;
  if (session.revoked_at) return null;
  if (session.expires_at < nowIso) return null;
  const user = db.get('SELECT * FROM users WHERE id = ?', session.user_id);
  if (!user || !user.active) return null;
  // A suspended/expired platform tenant user keeps login for subscription page? Staff bootstrap handles access; keep auth.
  return { session, user };
}

export function checkCsrf(req, session) {
  const token = req.headers['x-csrf-token'];
  if (!token || typeof token !== 'string' || !session || !session.csrf_token || !timingSafeEqualHex(token, session.csrf_token)) {
    throw new HttpError(403, 'csrf_invalid', 'Security token missing or invalid. Reload and try again.');
  }
}

export function revokeSession(db, tokenHash, nowIso) {
  db.run('UPDATE sessions SET revoked_at = ? WHERE token_hash = ? AND revoked_at IS NULL', nowIso, tokenHash);
}

export function publicUser(user) {
  return {
    id: user.id, name: user.name, email: user.email, phone: user.phone, role: user.role,
    restaurant_id: user.restaurant_id, must_change_password: Boolean(user.must_change_password)
  };
}

export function requireRole(user, roles) {
  if (!roles.includes(user.role)) throw forbidden('Your role cannot perform this action');
}

export function verifyCurrentPassword(db, user, password) {
  if (typeof password !== 'string' || !verifyPassword(password, user.password_hash)) {
    throw new HttpError(401, 'reauth_failed', 'Current password is incorrect');
  }
  return true;
}

export function requireReauth(db, user, password) {
  verifyCurrentPassword(db, user, password);
}

export function createPasswordResetToken(db, userId, actorId, nowIso, ttlMinutes = 30) {
  const token = randomToken(24);
  const expiresAt = new Date(new Date(nowIso).getTime() + ttlMinutes * 60000).toISOString();
  db.run('INSERT INTO password_reset_tokens (id, user_id, token_hash, expires_at, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    newId('prt_'), userId, sha256(token), expiresAt, actorId, nowIso);
  return { token, expiresAt };
}

export function verifyManagerPin(db, restaurantId, pin) {
  if (typeof pin !== 'string' || !/^\d{4,6}$/.test(pin)) return false;
  const row = db.get('SELECT json FROM settings WHERE restaurant_id = ?', restaurantId);
  if (!row) return false;
  const settings = JSON.parse(row.json || '{}');
  if (!settings.manager_pin_hash) return false;
  return verifyPassword(pin, settings.manager_pin_hash);
}

export function loginRateLimitKey(ip, email) {
  return `login:${ip}:${String(email || '').toLowerCase()}`;
}

export function safeUserAudit(db, params) {
  return audit(db, params);
}

export { timingSafeEqualHex };
