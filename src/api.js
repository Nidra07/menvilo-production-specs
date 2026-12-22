let csrfToken = null;

export function setCsrf(token) {
  csrfToken = token || null;
}

export class ApiError extends Error {
  constructor(status, code, message, details) {
    super(message || 'Request failed');
    this.status = status;
    this.code = code || 'error';
    this.details = details || null;
  }
}

async function rawRequest(method, path, body, { skipCsrf = false, headers = {}, isForm = false } = {}) {
  const mutating = !['GET', 'HEAD'].includes(method);
  const h = { ...headers };
  let payload;
  if (body !== undefined && body !== null) {
    if (isForm) {
      payload = body;
    } else {
      h['content-type'] = 'application/json';
      payload = JSON.stringify(body);
    }
  }
  if (mutating && !skipCsrf) {
    if (!csrfToken) {
      try {
        const me = await fetch('/api/auth/me', { credentials: 'include' });
        const j = await me.json();
        if (j.ok && j.data?.csrf_token) csrfToken = j.data.csrf_token;
      } catch { /* the request below will surface the real error */ }
    }
    if (csrfToken) h['x-csrf-token'] = csrfToken;
  }
  let res;
  try {
    res = await fetch(path, { method, headers: h, body: payload, credentials: 'include' });
  } catch {
    throw new ApiError(0, 'network_error', 'Could not reach the server. Check your connection and try again.');
  }
  const ct = res.headers.get('content-type') || '';
  if (!ct.includes('application/json')) {
    const text = await res.text();
    if (!res.ok) throw new ApiError(res.status, 'error', text || `Request failed (${res.status})`);
    return text;
  }
  const json = await res.json();
  if (!res.ok || json.ok === false) {
    const e = json.error || {};
    if (res.status === 401 && e.code === 'csrf_invalid') csrfToken = null;
    throw new ApiError(res.status, e.code, e.message, e.details);
  }
  return json.data;
}

async function download(path, filename) {
  let res;
  try {
    res = await fetch(path, { credentials: 'include' });
  } catch {
    throw new ApiError(0, 'network_error', 'Could not reach the server.');
  }
  if (!res.ok) {
    let msg = `Download failed (${res.status})`;
    try { const j = await res.json(); msg = j.error?.message || msg; } catch { /* ignore */ }
    throw new ApiError(res.status, 'download_failed', msg);
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename || 'download';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

export const api = {
  get: (path, opts) => rawRequest('GET', path, null, opts),
  post: (path, body, opts) => rawRequest('POST', path, body ?? {}, opts),
  put: (path, body, opts) => rawRequest('PUT', path, body ?? {}, opts),
  patch: (path, body, opts) => rawRequest('PATCH', path, body ?? {}, opts),
  del: (path, body, opts) => rawRequest('DELETE', path, body ?? {}, opts),
  download
};

export function qs(obj) {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(obj || {})) {
    if (v !== undefined && v !== null && v !== '') p.set(k, v);
  }
  const s = p.toString();
  return s ? `?${s}` : '';
}

export function money(paise) {
  const n = Number(paise || 0) / 100;
  return `₹${n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function dt(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  return d.toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

export function dateOnly(iso) {
  if (!iso) return '';
  return String(iso).slice(0, 10);
}

export function errText(err) {
  if (!err) return '';
  const code = err.code ? ` [${err.code}]` : '';
  let extra = '';
  if (err.details && typeof err.details === 'object') {
    const d = err.details;
    if (d.limit !== undefined) extra = ` (limit ${d.limit})`;
    else if (d.reason) extra = ` (${d.reason})`;
  }
  return `${err.message || String(err)}${extra}${code ? ` — ${code}` : ''}`;
}

export function hasFeature(ent, key) {
  return Boolean(ent?.effective?.[key]);
}

export function featureReason(ent, key) {
  const f = (ent?.features || []).find((x) => x.key === key);
  return f?.reason || null;
}
