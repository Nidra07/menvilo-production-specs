import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createMenviloServer } from '../workers/api/src/server-core.js';

const platformSecret = `T${crypto.randomBytes(12).toString('base64url')}9`;
const ownerSecret = `A${crypto.randomBytes(12).toString('base64url')}7`;
let baseUrl;
let close;
let tmpDir;
let csrf = '';
let cookie = '';
const created = {};

async function call(method, url, body, { auth = true, csrfToken = csrf } = {}) {
  const headers = { 'content-type': 'application/json' };
  if (auth && cookie) headers.cookie = cookie;
  if (auth && csrfToken && method !== 'GET') headers['x-csrf-token'] = csrfToken;
  const res = await fetch(`${baseUrl}${url}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { json = null; }
  if (json && json.ok === true) json = json.data;
  return { status: res.status, json, text, headers: res.headers };
}

beforeAll(async () => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'menvilo-test-'));
  const app = createMenviloServer({
    dbPath: path.join(tmpDir, 'test.sqlite'),
    baseDir: tmpDir,
    env: { MENVILO_SEED_PLATFORM_EMAIL: 'owner@test.local', MENVILO_SEED_PLATFORM_PASSWORD: platformSecret },
    seed: true,
    serveStaticFiles: false
  });
  const { url, close: closeFn } = await app.listen(0);
  baseUrl = url;
  close = closeFn;
  const login = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: 'owner@test.local', password: platformSecret })
  });
  expect(login.status).toBe(200);
  const setCookie = login.headers.get('set-cookie');
  cookie = setCookie.split(';')[0];
  const body = await login.json();
  csrf = body.data.csrf_token;
  expect(csrf).toBeTruthy();
});

afterAll(async () => {
  if (close) await close();
  if (tmpDir) fs.rmSync(tmpDir, { recursive: true, force: true });
});

describe('platform auth and guards', () => {
  it('rejects unauthenticated platform access with structured 401', async () => {
    const res = await fetch(`${baseUrl}/api/platform/overview`);
    expect(res.status).toBe(401);
    const body = await res.json();
    expect(body.ok).toBe(false);
    expect(body.error.code).toBe('unauthorized');
  });

  it('rejects mutations without a CSRF token', async () => {
    const res = await call('POST', '/api/platform/invites', { owner_name: 'X', owner_email: 'x@test.local', restaurant_name: 'X' }, { csrfToken: '' });
    expect(res.status).toBe(403);
    expect(res.json.error.code).toBe('csrf_invalid');
  });

  it('rejects mutations with an incorrect CSRF token', async () => {
    const res = await call('POST', '/api/platform/invites', { owner_name: 'X', owner_email: 'x@test.local', restaurant_name: 'X' }, { csrfToken: `${csrf}-wrong` });
    expect(res.status).toBe(403);
    expect(res.json.error.code).toBe('csrf_invalid');
  });

  it('handles malformed cookie encoding without crashing', async () => {
    const res = await fetch(`${baseUrl}/api/auth/me`, { headers: { cookie: 'menvilo_session=%E0%A4%A' } });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.ok).toBe(true);
    expect(body.data.user).toBeNull();
  });
});

describe('platform read endpoints used by the portal', () => {
  it('overview returns the fields the dashboard renders', async () => {
    const res = await call('GET', '/api/platform/overview');
    expect(res.status).toBe(200);
    const o = res.json;
    expect(o.restaurants).toHaveProperty('active');
    expect(o.finance).toHaveProperty('collected_paise');
    expect(typeof o.autopay.upcoming_debits_paise).toBe('number');
    expect(Array.isArray(o.renewals_due.items)).toBe(true);
  });

  it('returns 200 with list shapes for every portal list endpoint', async () => {
    const paths = [
      '/api/platform/invites', '/api/platform/restaurants', '/api/platform/plans', '/api/platform/subscriptions',
      '/api/platform/addons', '/api/platform/trials', '/api/platform/autopay/overview', '/api/platform/autopay/mandates',
      '/api/platform/default-menu', '/api/platform/billing/summary', '/api/platform/invoices', '/api/platform/expenses',
      '/api/platform/reports/summary', '/api/platform/audit', '/api/platform/usage', '/api/platform/announcements',
      '/api/platform/support', '/api/platform/system/health', '/api/platform/integrations', '/api/platform/maintenance',
      '/api/platform/data/retention', '/api/platform/deletion-jobs', '/api/platform/exports', '/api/platform/backups',
      '/api/platform/settings', '/api/platform/security'
    ];
    for (const p of paths) {
      const res = await call('GET', p);
      expect(res.status, `${p} -> ${res.text.slice(0, 200)}`).toBe(200);
      expect(res.json, p).toBeTruthy();
    }
    const sec = await call('GET', '/api/platform/security');
    expect(Array.isArray(sec.json.sessions)).toBe(true);
    expect(sec.json.sessions[0]).toHaveProperty('active');
    const usage = await call('GET', '/api/platform/usage');
    for (const item of usage.json.items) {
      expect(item).toHaveProperty('used');
      expect(item).toHaveProperty('over_quota');
      expect(item).toHaveProperty('alert');
    }
    const addons = await call('GET', '/api/platform/addons');
    expect(Array.isArray(addons.json.items)).toBe(true);
  });
});

describe('onboarding and restaurant lifecycle', () => {
  it('validates invite input at the boundary', async () => {
    const res = await call('POST', '/api/platform/invites', { owner_name: 'No Email', restaurant_name: 'Bad' });
    expect(res.status).toBe(400);
    expect(res.json.ok).toBe(false);
    expect(res.json.error.code).toBe('validation_error');
  });

  it('invites an owner, accepts the invite and lists the restaurant as listed', async () => {
    const inv = await call('POST', '/api/platform/invites', {
      owner_name: 'Asha Owner', owner_email: 'asha@test.local', owner_phone: '9999900001', restaurant_name: 'Asha Kitchen', plan_code: 'starter'
    });
    expect(inv.status).toBe(201);
    expect(inv.json.invite_path).toMatch(/^\/invite\//);
    const code = inv.json.invite_path.split('/').pop();
    created.inviteId = inv.json.id;

    const preview = await call('GET', `/api/invites/${code}`, undefined, { auth: false });
    expect(preview.status).toBe(200);
    expect(preview.json.restaurant_name).toBe('Asha Kitchen');

    const accept = await call('POST', '/api/invites/accept', { code, password: ownerSecret, address: '1 Test Road' }, { auth: false });
    expect([200, 201]).toContain(accept.status);

    const list = await call('GET', '/api/platform/restaurants');
    const rest = list.json.items.find((r) => r.name === 'Asha Kitchen');
    expect(rest).toBeTruthy();
    expect(rest.status).toBe('listed');
    created.restaurantId = rest.id;
  });

  it('activates the restaurant, exposes entitlements and toggles a feature with a reason', async () => {
    const id = created.restaurantId;
    const detail = await call('GET', `/api/platform/restaurants/${id}`);
    expect(detail.status).toBe(200);
    expect(Array.isArray(detail.json.counts.staff)).toBe(true);
    expect(Array.isArray(detail.json.entitlements.features)).toBe(true);

    const act = await call('POST', `/api/platform/restaurants/${id}/lifecycle`, { action: 'activate', reason: 'Payment received' });
    expect(act.status).toBe(200);
    const after = await call('GET', `/api/platform/restaurants/${id}`);
    expect(after.json.restaurant.status).toBe('active');
    expect(after.json.subscription.status).toBe('active');

    const feature = after.json.entitlements.features.find((f) => f.entitled);
    expect(feature).toBeTruthy();
    const bad = await call('PUT', `/api/platform/restaurants/${id}/features/${feature.key}`, { manual_enabled: false });
    expect(bad.status).toBe(400);
    const off = await call('PUT', `/api/platform/restaurants/${id}/features/${feature.key}`, { manual_enabled: false, reason: 'Support investigation' });
    expect(off.status).toBe(200);
    const cleared = await call('PUT', `/api/platform/restaurants/${id}/features/${feature.key}`, { manual_enabled: true, reason: 'Resolved' });
    expect(cleared.status).toBe(200);
  });

  it('creates a menu category and item for the restaurant', async () => {
    const id = created.restaurantId;
    const cat = await call('POST', `/api/platform/restaurants/${id}/menu/categories`, { name: 'Specials' });
    expect(cat.status).toBe(201);
    const menu = await call('GET', `/api/platform/restaurants/${id}/menu`);
    const category = menu.json.categories.find((c) => c.name === 'Specials');
    expect(category).toBeTruthy();
    const item = await call('POST', `/api/platform/restaurants/${id}/menu/items`, { category_id: category.id, name: 'Test Thali', price_paise: 25000, diet: 'veg' });
    expect(item.status).toBe(201);
    const after = await call('GET', `/api/platform/restaurants/${id}/menu`);
    expect(after.json.items.some((i) => i.name === 'Test Thali' && i.price_paise === 25000)).toBe(true);
  });
});

describe('billing and idempotent payment recording', () => {
  it('records an invoice payment once even if retried with the same idempotency key', async () => {
    const invoices = await call('GET', '/api/platform/invoices');
    const inv = invoices.json.items.find((i) => i.restaurant_id === created.restaurantId && i.totals.balance_paise > 0);
    expect(inv).toBeTruthy();
    const payload = {
      reauth_password: platformSecret, method: 'cash', amount_paise: inv.totals.balance_paise,
      reference: 'TEST-CASH-1', idempotency_key: `test-pay-${inv.id}`
    };
    const first = await call('POST', `/api/platform/invoices/${inv.id}/payments`, payload);
    expect([200, 201]).toContain(first.status);
    const second = await call('POST', `/api/platform/invoices/${inv.id}/payments`, payload);
    expect([200, 201]).toContain(second.status);
    const detail = await call('GET', `/api/platform/invoices/${inv.id}`);
    expect(detail.status).toBe(200);
    const paymentsForRef = detail.json.payments.filter((p) => p.reference === 'TEST-CASH-1');
    expect(paymentsForRef.length).toBe(1);
    expect(detail.json.invoice.totals.balance_paise).toBe(0);
  });

  it('records and voids an expense', async () => {
    const add = await call('POST', '/api/platform/expenses', { category: 'hosting', amount_paise: 12345, notes: 'Test expense' });
    expect(add.status).toBe(201);
    const list = await call('GET', '/api/platform/expenses');
    const row = list.json.items.find((e) => e.notes === 'Test expense');
    expect(row).toBeTruthy();
    const voided = await call('POST', `/api/platform/expenses/${row.id}/void`, { reason: 'Entered in error' });
    expect(voided.status).toBe(200);
  });
});

describe('plans, announcements and settings', () => {
  it('saves a plan draft and publishes it', async () => {
    const plans = await call('GET', '/api/platform/plans');
    const starter = plans.json.plans.find((p) => p.code === 'starter');
    const draft = starter.draft || starter.published;
    const save = await call('PUT', '/api/platform/plans/starter', {
      name: draft.name, description: draft.description, prices: draft.prices, features: draft.features, limits: draft.limits || {},
      change_note: 'Portal test draft', publish: false
    });
    expect([200, 201]).toContain(save.status);
    const after = await call('GET', '/api/platform/plans');
    const updated = after.json.plans.find((p) => p.code === 'starter');
    expect(updated.draft).toBeTruthy();
    const pub = await call('POST', '/api/platform/plans/starter/publish', { reason: 'Portal test publish' });
    expect(pub.status).toBe(200);
  });

  it('creates, publishes and archives an announcement', async () => {
    const create = await call('POST', '/api/platform/announcements', { title: 'Test notice', body: 'Hello restaurants', audience: 'all' });
    expect(create.status).toBe(201);
    const id = create.json.id || create.json.announcement?.id;
    expect(id).toBeTruthy();
    const pub = await call('POST', `/api/platform/announcements/${id}/publish`, {});
    expect(pub.status).toBe(200);
    const arch = await call('POST', `/api/platform/announcements/${id}/archive`, {});
    expect(arch.status).toBe(200);
  });

  it('updates security settings only with re-authentication', async () => {
    const noAuth = await call('PUT', '/api/platform/security/settings', { reauth_password: 'wrong', billing_grace_days: 5 });
    expect([400, 401, 403]).toContain(noAuth.status);
    const ok = await call('PUT', '/api/platform/security/settings', { reauth_password: platformSecret, billing_grace_days: 5, renewal_notice_days: 3, invite_expiry_days: 7 });
    expect(ok.status).toBe(200);
    const sec = await call('GET', '/api/platform/security');
    expect(sec.json.platform_settings.billing_grace_days).toBe(5);
  });
});

async function loginAs(email, password) {
  const res = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password })
  });
  expect(res.status, `login ${email}: ${await res.clone().text()}`).toBe(200);
  const sessionCookie = res.headers.get('set-cookie').split(';')[0];
  const body = await res.json();
  const sessionCsrf = body.data.csrf_token;
  async function sessionCall(method, url, reqBody, opts = {}) {
    const headers = { 'content-type': 'application/json', cookie: sessionCookie };
    if (method !== 'GET' && opts.auth !== false) headers['x-csrf-token'] = sessionCsrf;
    const r = await fetch(`${baseUrl}${url}`, { method, headers, body: reqBody === undefined ? undefined : JSON.stringify(reqBody) });
    const text = await r.text();
    let json = null;
    try { json = text ? JSON.parse(text) : null; } catch { json = null; }
    if (json && json.ok === true) json = json.data;
    return { status: r.status, json, text, headers: r.headers };
  }
  return { call: sessionCall, cookie: sessionCookie };
}

describe('restaurant end-to-end lifecycle', () => {
  let owner;
  let floorId;
  let areaId;
  let tableToken;
  let itemId;
  let visitId;
  let visitTokenValue;
  let orderId;
  let bill;

  it('owner signs in, configures a table and a menu item', async () => {
    owner = await loginAs('asha@test.local', ownerSecret);
    const floor = await owner.call('POST', '/api/staff/floors', { name: 'Ground floor' });
    expect(floor.status).toBe(201);
    floorId = floor.json.floor?.id || floor.json.id;
    expect(floorId).toBeTruthy();
    const area = await owner.call('POST', '/api/staff/areas', { floor_id: floorId, name: 'Main hall' });
    expect(area.status).toBe(201);
    areaId = area.json.area?.id || area.json.id;
    expect(areaId).toBeTruthy();
    const table = await owner.call('POST', '/api/staff/tables', { area_id: areaId, label: 'T1', capacity: 4 });
    expect(table.status).toBe(201);
    tableToken = table.json.table.qr_token;
    expect(table.json.qr_path).toBe(`/r/asha-kitchen/t/${tableToken}`);

    const menu = await owner.call('GET', '/api/staff/menu');
    expect(menu.status).toBe(200);
    const thali = menu.json.items.find((i) => i.name === 'Test Thali');
    expect(thali).toBeTruthy();
    expect(thali.available).toBe(true);
    itemId = thali.id;

    const pub = await call('GET', `/api/public/r/asha-kitchen/t/${tableToken}`, undefined, { auth: false });
    expect(pub.status).toBe(200);
    expect(pub.json.table.label).toBe('T1');
    expect(pub.json.menu.some((c) => c.items?.some((i) => i.name === 'Test Thali'))).toBe(true);
  });

  it('guest scans, orders idempotently, kitchen progresses it and staff settles with a receipt', async () => {
    const visit = await call('POST', '/api/public/visits', { slug: 'asha-kitchen', table_token: tableToken, customer_name: 'Guest One' }, { auth: false });
    expect(visit.status).toBe(201);
    visitId = visit.json.visit_id;
    visitTokenValue = visit.json.visit_token;

    const orderBody = { visit_token: visitTokenValue, items: [{ item_id: itemId, qty: 2 }], idempotency_key: 'lifecycle-idem-1' };
    const order = await call('POST', `/api/public/visits/${visitId}/orders`, orderBody, { auth: false });
    expect(order.status).toBe(201);
    orderId = order.json.order.id;
    expect(order.json.order.status).toBe('accepted');
    expect(order.json.order.total_paise).toBe(50000);

    const retried = await call('POST', `/api/public/visits/${visitId}/orders`, orderBody, { auth: false });
    expect(retried.status).toBe(200);
    expect(retried.json.duplicate).toBe(true);
    expect(retried.json.order.id).toBe(orderId);

    const preparing = await owner.call('POST', `/api/staff/orders/${orderId}/kitchen-status`, { status: 'preparing' });
    expect(preparing.status).toBe(200);
    expect(preparing.json.order.status).toBe('preparing');
    const ready = await owner.call('POST', `/api/staff/orders/${orderId}/kitchen-status`, { status: 'ready' });
    expect(ready.status).toBe(200);
    expect(ready.json.order.status).toBe('ready');

    const settle = await owner.call('POST', `/api/staff/visits/${visitId}/settle`, { method: 'cash', tendered_paise: 100000 });
    expect(settle.status).toBe(201);
    bill = settle.json.bill;
    expect(bill.total_paise).toBe(50000);
    expect(settle.json.change_paise).toBe(50000);

    const again = await owner.call('POST', `/api/staff/visits/${visitId}/settle`, { method: 'cash' });
    expect([200, 201]).toContain(again.status);
    expect(again.json.bill.id).toBe(bill.id);
    const bills = await owner.call('GET', '/api/staff/bills');
    expect(bills.json.items.filter((b) => b.visit_id === visitId).length).toBe(1);

    const receipt = await call('GET', `/api/public/receipts/${bill.share_token}`, undefined, { auth: false });
    expect(receipt.status).toBe(200);
    expect(receipt.text).toContain(bill.bill_number);
    const html = await call('GET', `/api/public/receipts/${bill.share_token}/html`, undefined, { auth: false });
    expect(html.status).toBe(200);
    expect(html.text).toContain(bill.bill_number);
  });

  it('enforces feature toggles while keeping the manual order fallback', async () => {
    const id = created.restaurantId;
    const off = await call('PUT', `/api/platform/restaurants/${id}/features/qr_menu`, { manual_enabled: false, reason: 'Lifecycle gate test' });
    expect(off.status).toBe(200);
    const menu = await call('GET', `/api/public/r/asha-kitchen/t/${tableToken}`, undefined, { auth: false });
    expect(menu.status).toBe(403);
    expect(menu.json.error.code).toBe('feature_not_entitled');
    const blockedVisit = await call('POST', '/api/public/visits', { slug: 'asha-kitchen', table_token: tableToken }, { auth: false });
    expect(blockedVisit.status).toBe(403);

    const manual = await owner.call('POST', '/api/staff/orders', { type: 'dine_in', items: [{ item_id: itemId, qty: 1 }], customer_name: 'Walk-in' });
    expect(manual.status).toBe(201);
    const on = await call('PUT', `/api/platform/restaurants/${id}/features/qr_menu`, { manual_enabled: true, reason: 'Lifecycle gate test done' });
    expect(on.status).toBe(200);
    const reopened = await call('GET', `/api/public/r/asha-kitchen/t/${tableToken}`, undefined, { auth: false });
    expect(reopened.status).toBe(200);
  });

  it('blocks guest storefront when access is suspended and restores it', async () => {
    const id = created.restaurantId;
    const susp = await call('POST', `/api/platform/restaurants/${id}/access`, { access_enabled: false, reason: 'Lifecycle suspension test' });
    expect(susp.status).toBe(200);
    const blocked = await call('GET', '/api/public/r/asha-kitchen', undefined, { auth: false });
    expect(blocked.status).toBe(403);
    expect(blocked.json.error.code).toBe('restaurant_unavailable');
    const res = await call('POST', `/api/platform/restaurants/${id}/access`, { access_enabled: true, reason: 'Lifecycle suspension ended' });
    expect(res.status).toBe(200);
    const back = await call('GET', '/api/public/r/asha-kitchen', undefined, { auth: false });
    expect(back.status).toBe(200);
  });

  it('upgrades the plan and exports restaurant data without touching other tenants', async () => {
    const id = created.restaurantId;
    const assign = await call('POST', `/api/platform/restaurants/${id}/subscription/assign`, {
      plan_code: 'growth', billing_cycle_months: 1, reason: 'Lifecycle upgrade test'
    });
    expect(assign.status).toBe(200);
    const feats = await call('GET', `/api/platform/restaurants/${id}/features`);
    expect(feats.json.plan_code).toBe('growth');
    expect(feats.json.access_allowed).toBe(true);

    const inv2 = await call('POST', '/api/platform/invites', {
      owner_name: 'Ravi Other', owner_email: 'ravi@test.local', owner_phone: '9999900002', restaurant_name: 'Ravi Cafe', plan_code: 'starter'
    });
    expect(inv2.status).toBe(201);
    const otherId = inv2.json.id;
    const code = inv2.json.invite_path.split('/').pop();
    const accept = await call('POST', '/api/invites/accept', { code, password: ownerSecret, address: '2 Test Road' }, { auth: false });
    expect([200, 201]).toContain(accept.status);
    const otherRest = (await call('GET', '/api/platform/restaurants')).json.items.find((r) => r.name === 'Ravi Cafe');
    expect(otherRest).toBeTruthy();
    const otherAct = await call('POST', `/api/platform/restaurants/${otherRest.id}/lifecycle`, { action: 'activate', reason: 'Lifecycle test' });
    expect(otherAct.status).toBe(200);

    const other = await loginAs('ravi@test.local', ownerSecret);
    const crossOrder = await other.call('GET', `/api/staff/orders/${orderId}`);
    expect(crossOrder.status).toBe(404);
    const crossVisit = await other.call('POST', `/api/staff/visits/${visitId}/settle`, { method: 'cash' });
    expect(crossVisit.status).toBe(404);
    const otherMenu = await other.call('GET', '/api/staff/menu');
    expect(otherMenu.json.items.some((i) => i.name === 'Test Thali')).toBe(false);
    const platformDenied = await other.call('GET', '/api/platform/overview');
    expect([401, 403]).toContain(platformDenied.status);

    const exp = await call('POST', `/api/platform/restaurants/${id}/export`, { reason: 'Lifecycle export test' });
    expect(exp.status).toBe(201);
    const expRow = await call('GET', '/api/platform/exports');
    const mine = expRow.json.items.find((e) => e.id === exp.json.id);
    expect(mine).toBeTruthy();
    expect(String(mine.file_path || exp.json.download_path)).not.toContain('..');
    const download = await call('GET', exp.json.download_path);
    expect(download.status).toBe(200);
    const exported = JSON.parse(download.text);
    expect(exported.tables.orders.some((o) => o.id === orderId)).toBe(true);
    expect(exported.tables.bills.some((b) => b.id === bill.id)).toBe(true);
    expect(exported.tables.orders.every((o) => o.restaurant_id === id)).toBe(true);
    expect(mine.file_path).toBeUndefined();
    expect(fs.readdirSync(path.join(tmpDir, 'data', 'exports')).length).toBe(1);
  });
});
