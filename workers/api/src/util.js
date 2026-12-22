import crypto from 'node:crypto';

export class HttpError extends Error {
  constructor(status, code, message, details) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export const bad = (msg, details) => new HttpError(400, 'validation_error', msg, details);
export const unauthorized = (msg = 'Authentication required') => new HttpError(401, 'unauthorized', msg);
export const forbidden = (msg = 'Not permitted') => new HttpError(403, 'forbidden', msg);
export const notFound = (msg = 'Not found') => new HttpError(404, 'not_found', msg);
export const conflict = (code, msg, details) => new HttpError(409, code, msg, details);

export function newId(prefix = '') {
  return `${prefix}${crypto.randomUUID()}`;
}

export function sha256(value) {
  return crypto.createHash('sha256').update(String(value)).digest('hex');
}

export function hmacSha256(secret, raw) {
  return crypto.createHmac('sha256', secret).update(raw).digest('hex');
}

export function timingSafeEqualHex(a, b) {
  const ba = Buffer.from(String(a), 'utf8');
  const bb = Buffer.from(String(b), 'utf8');
  if (ba.length !== bb.length) return false;
  return crypto.timingSafeEqual(ba, bb);
}

export function randomToken(bytes = 24) {
  return crypto.randomBytes(bytes).toString('base64url');
}

export function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(String(password), salt, 32).toString('hex');
  return `scrypt$${salt}$${hash}`;
}

export function verifyPassword(password, stored) {
  if (!stored || typeof stored !== 'string') return false;
  const parts = stored.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const calc = crypto.scryptSync(String(password), parts[1], 32);
  const expected = Buffer.from(parts[2], 'hex');
  if (calc.length !== expected.length) return false;
  return crypto.timingSafeEqual(calc, expected);
}

export function validatePassword(password) {
  if (typeof password !== 'string' || password.length < 10) return 'Password must be at least 10 characters';
  if (!/[a-zA-Z]/.test(password) || !/[0-9]/.test(password)) return 'Password must contain letters and numbers';
  if (password.length > 200) return 'Password too long';
  return null;
}

export function isEmail(value) {
  return typeof value === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value) && value.length <= 254;
}

export function slugify(value) {
  return String(value || '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
}

export function toInt(value, name, { min = 0, max = Number.MAX_SAFE_INTEGER } = {}) {
  const n = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
  if (typeof n !== 'number' || !Number.isFinite(n) || !Number.isInteger(n)) throw bad(`${name} must be an integer`);
  if (n < min || n > max) throw bad(`${name} must be between ${min} and ${max}`);
  return n;
}

export function toPaise(value, name) {
  return toInt(value, name, { min: 0, max: 1000000000000 });
}

export function requireString(value, name, { min = 1, max = 2000, trim = true } = {}) {
  if (typeof value !== 'string') throw bad(`${name} is required`);
  const v = trim ? value.trim() : value;
  if (v.length < min) throw bad(`${name} is required`);
  if (v.length > max) throw bad(`${name} is too long`);
  return v;
}

export function optionalString(value, name, { max = 2000 } = {}) {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'string') throw bad(`${name} must be text`);
  const v = value.trim();
  if (v.length > max) throw bad(`${name} is too long`);
  return v || null;
}

export function oneOf(value, name, allowed) {
  if (!allowed.includes(value)) throw bad(`${name} must be one of: ${allowed.join(', ')}`);
  return value;
}

export function parseDate(value, name = 'date') {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}/.test(value)) throw bad(`${name} must be an ISO date`);
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) throw bad(`${name} is invalid`);
  return d;
}

export function addMonths(iso, months) {
  const d = new Date(iso);
  const day = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + months);
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, last));
  return d.toISOString();
}

export function addDays(iso, days) {
  const d = new Date(iso);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString();
}

export function startOfDayIso(iso) {
  const d = new Date(iso);
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate())).toISOString();
}

export function csvCell(value) {
  let s = value === null || value === undefined ? '' : String(value);
  // Spreadsheet formula injection protection
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  if (/[",\n\r]/.test(s)) s = `"${s.replace(/"/g, '""')}"`;
  return s;
}

export function toCsv(columns, rows) {
  const header = columns.map((c) => csvCell(c.label ?? c)).join(',');
  const lines = rows.map((row) => columns.map((c) => csvCell(row[c.key ?? c])).join(','));
  return [header, ...lines].join('\r\n') + '\r\n';
}

export function maskMiddle(value, visible = 4) {
  if (!value) return null;
  const s = String(value);
  if (s.length <= visible * 2) return '*'.repeat(s.length);
  return `${s.slice(0, visible)}${'*'.repeat(Math.min(8, s.length - visible * 2))}${s.slice(-visible)}`;
}

export function redact(obj) {
  if (obj === null || obj === undefined) return null;
  const s = JSON.stringify(obj);
  return s.length > 2000 ? `${s.slice(0, 2000)}…` : s;
}

export function parseJson(value, fallback = null) {
  if (value === null || value === undefined || value === '') return fallback;
  try { return JSON.parse(value); } catch { return fallback; }
}

export function sleepMs(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
