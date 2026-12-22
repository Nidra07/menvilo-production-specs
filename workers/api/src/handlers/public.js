import {
  newId, requireString, optionalString, toInt, oneOf, bad, conflict, notFound, hmacSha256, timingSafeEqualHex, parseJson,
  addDays, startOfDayIso
} from '../util.js';
import { audit, getSettings, resetDemoTenant, recordUsage } from '../db.js';
import {
  computeEntitlements, isEnabled, allPublishedPlans, planVersionView
} from '../entitlements.js';
import {
  priceOrderItems, createVisit, getOrCreateTableVisit, acceptOrder, orderWithItems, makeOrderPublic, nextOrderNumber
} from '../orders-core.js';
import { receiptHtml } from '../receipt.js';
import { FEATURE_MAP } from '../../../../packages/feature-catalog/index.js';
import { createSession, sessionCookie, publicUser } from '../auth.js';
import { processAutopayWebhook, getAutopaySecret, sandboxProviderAction, providerName } from '../autopay.js';

function visitKey(db, env, nowIso) {
  return env.MENVILO_VISIT_SECRET || getAutopaySecret(db, env, nowIso);
}

function visitToken(db, env, visit, nowIso) {
  return hmacSha256(visitKey(db, env, nowIso), `visit:${visit.id}`);
}

export function createPublicRoutes(r) {
  const verifyVisitToken = (ctx, visit, token) => {
    const expected = visitToken(ctx.db, ctx.env, visit, ctx.nowIso);
    if (!token || typeof token !== 'string' || !timingSafeEqualHex(String(token), expected)) {
      const e = new Error('A valid visit token is required');
      e.status = 403; e.code = 'visit_token_invalid';
      throw e;
    }
  };

  function publicRestaurant(db, slug) {
    const rest = db.get('SELECT * FROM restaurants WHERE slug = ?', slug);
    if (!rest) throw notFound('Restaurant not found');
    return rest;
  }

  function assertGuestAccess(db, rest, nowIso) {
    if (rest.is_demo === 0 && !rest.access_enabled) {
      const e = new Error('This restaurant is not available right now');
      e.status = 403; e.code = 'restaurant_unavailable'; e.details = { reason: 'suspended' };
      throw e;
    }
    const ent = computeEntitlements(db, rest.id, nowIso, { detail: false });
    if (!ent.access_allowed) {
      const e = new Error('This restaurant is not available right now');
      e.status = 403; e.code = 'restaurant_unavailable'; e.details = { reason: ent.access_reason || 'subscription_inactive' };
      throw e;
    }
    return ent;
  }

  function publicMenu(db, rid) {
    const categories = db.all('SELECT id, name, description, sort_order FROM menu_categories WHERE restaurant_id = ? AND active = 1 ORDER BY sort_order ASC, name ASC', rid);
    const items = db.all('SELECT id, category_id, name, description, price_paise, diet, available, sold_out, image_url, sort_order FROM menu_items WHERE restaurant_id = ? ORDER BY sort_order ASC, name ASC', rid);
    return categories.map((c) => ({
      ...c,
      items: items.filter((i) => i.category_id === c.id).map((i) => ({
        ...i, available: Boolean(i.available) && !i.sold_out
      }))
    }));
  }

  function maskPhone(p) {
    if (!p) return null;
    return p.length <= 4 ? '****' : `${'*'.repeat(Math.max(0, p.length - 4))}${p.slice(-4)}`;
  }

  // ---------- Health & public marketing ----------
  r.get('/api/health', (ctx) => {
    let dbOk = false;
    try { dbOk = ctx.db.get('SELECT 1 AS ok').ok === 1; } catch { dbOk = false; }
    ctx.ok({ service: 'menvilo', status: dbOk ? 'ok' : 'degraded', db: dbOk, time: ctx.nowIso });
  });

  r.get('/api/public/plans', (ctx) => {
    const { db, nowIso } = ctx;
    const plans = allPublishedPlans(db).map(planVersionView).map((p) => {
      const features = computeEntitlementsForVersion(p, nowIso);
      return { ...p, features, feature_labels: features.map((k) => FEATURE_MAP[k]?.label || k) };
    });
    const addons = db.all('SELECT code, name, description, feature_key, price_paise, duration_months, trial_days FROM addons WHERE active = 1 ORDER BY name ASC');
    const cycle = db.get("SELECT value FROM platform_settings WHERE key = 'billing_grace_days'");
    ctx.ok({ plans, addons, currency: 'INR', trial_default_days: 7, grace_days: cycle ? Number(JSON.parse(cycle.value)) : 7 });
  });

  function computeEntitlementsForVersion(pv, nowIso) {
    // Feature list included in a plan version (dependencies already validated at publish time).
    const raw = typeof pv.features_json === 'string' ? parseJson(pv.features_json, []) : (pv.features || []);
    return Array.isArray(raw) ? raw : [];
  }

  // ---------- Guest storefront / QR menu ----------
  r.get('/api/public/r/:slug', (ctx) => {
    const { db, nowIso } = ctx;
    const rest = publicRestaurant(db, ctx.params.slug);
    const ent = assertGuestAccess(db, rest, nowIso);
    ctx.ok({
      restaurant: { name: rest.name, slug: rest.slug, city: rest.city, address: rest.address, phone: rest.phone, is_demo: Boolean(rest.is_demo) },
      features: {
        qr_menu: Boolean(ent.effective.qr_menu),
        takeaway: Boolean(ent.effective.takeaway),
        table_assistance: Boolean(ent.effective.table_assistance)
      },
      menu: ent.effective.takeaway ? publicMenu(db, rest.id) : [],
      settings: { tax_enabled: Boolean(getSettings(db, rest.id).tax_enabled), pickup_payment_before_confirm: Boolean(getSettings(db, rest.id).pickup_payment_before_confirm) }
    });
  });

  r.get('/api/public/r/:slug/t/:token', (ctx) => {
    const { db, nowIso } = ctx;
    const rest = publicRestaurant(db, ctx.params.slug);
    const ent = assertGuestAccess(db, rest, nowIso);
    if (!ent.effective.qr_menu) {
      const e = new Error('Digital menu is not enabled for this restaurant');
      e.status = 403; e.code = 'feature_not_entitled'; e.details = { feature: 'qr_menu', reason: 'not_entitled' };
      throw e;
    }
    const table = db.get('SELECT * FROM dining_tables WHERE restaurant_id = ? AND qr_token = ?', rest.id, ctx.params.token);
    if (!table) throw notFound('This QR code is no longer valid. Ask staff for the current QR code.');
    if (!table.active) {
      const e = new Error('This table is not currently accepting orders');
      e.status = 403; e.code = 'table_inactive';
      throw e;
    }
    const settings = getSettings(db, rest.id);
    const takeawayEnabled = Boolean(ent.effective.takeaway);
    ctx.ok({
      restaurant: { name: rest.name, slug: rest.slug, city: rest.city, address: rest.address, phone: rest.phone, is_demo: Boolean(rest.is_demo) },
      table: { id: table.id, label: table.label, capacity: table.capacity },
      features: { qr_menu: true, takeaway: takeawayEnabled, table_assistance: Boolean(ent.effective.table_assistance) },
      settings: { tax_enabled: Boolean(settings.tax_enabled), tax_mode: settings.tax_mode, cgst_bps: settings.cgst_bps, sgst_bps: settings.sgst_bps, igst_bps: settings.igst_bps, service_charge_bps: settings.service_charge_bps, auto_accept_qr_orders: Boolean(settings.auto_accept_qr_orders), pickup_payment_before_confirm: Boolean(settings.pickup_payment_before_confirm) },
      menu: publicMenu(db, rest.id)
    });
  });

  // ---------- Guest visits ----------
  r.post('/api/public/visits', (ctx) => {
    const { db, body, nowIso } = ctx;
    if (!ctx.rateLimit(`visit:${ctx.ip}`, 60, 60_000)) throw bad('Too many requests. Please wait a moment.');
    const rest = publicRestaurant(db, requireString(body.slug, 'Restaurant', { max: 120 }));
    const ent = assertGuestAccess(db, rest, nowIso);
    const customerName = optionalString(body.customer_name, 'Name', { max: 80 });
    const customerPhone = optionalString(body.customer_phone, 'Phone', { max: 30 });
    if (body.type === 'takeaway') {
      if (!ent.effective.takeaway) {
        const e = new Error('Takeaway ordering is not enabled for this restaurant'); e.status = 403; e.code = 'feature_not_entitled'; e.details = { feature: 'takeaway', reason: 'not_entitled' }; throw e;
      }
      const created = createVisit(db, { restaurantId: rest.id, type: 'takeaway', table: null, customerName, customerPhone, nowIso });
      ctx.ok({ visit_id: created.visit.id, visit_token: visitToken(db, ctx.env, created.visit, nowIso), type: 'takeaway', table_label: null }, 201);
      return;
    }
    const tableToken = requireString(body.table_token, 'Table QR token', { max: 120 });
    const table = db.get('SELECT * FROM dining_tables WHERE restaurant_id = ? AND qr_token = ?', rest.id, tableToken);
    if (!table) throw notFound('This QR code is no longer valid');
    if (!table.active) throw conflict('table_inactive', 'This table is not currently accepting orders');
    if (!ent.effective.qr_menu) {
      const e = new Error('Digital menu is not enabled for this restaurant'); e.status = 403; e.code = 'feature_not_entitled'; e.details = { feature: 'qr_menu', reason: 'not_entitled' }; throw e;
    }
    const { visit, created } = getOrCreateTableVisit(db, { restaurantId: rest.id, table, customerName, customerPhone, nowIso });
    ctx.ok({
      visit_id: visit.id, visit_token: visitToken(db, ctx.env, visit, nowIso), created: Boolean(created),
      type: visit.type, table_label: visit.table_label, visit_status: visit.status
    }, created ? 201 : 200);
  }, { publicMutation: true });

  function publicVisitView(db, visit, env, nowIso) {
    const orders = db.all('SELECT * FROM orders WHERE visit_id = ? ORDER BY created_at ASC, id ASC', visit.id)
      .map((o) => makeOrderPublic(orderWithItems(db, o.id)))
      .filter((o) => o.status !== 'rejected');
    const requests = db.all("SELECT id, type, note, status, created_at FROM assistance_requests WHERE visit_id = ? ORDER BY created_at DESC LIMIT 10", visit.id);
    const bill = db.get('SELECT * FROM bills WHERE visit_id = ?', visit.id);
    const out = {
      visit: { id: visit.id, type: visit.type, status: visit.status, table_label: visit.table_label, customer_name: visit.customer_name, created_at: visit.created_at, closed_at: visit.closed_at },
      orders, assistance: requests,
      bill: bill ? { bill_number: bill.bill_number, total_paise: bill.total_paise, paid_at: bill.paid_at, receipt_path: `/receipt/${bill.share_token}` } : null
    };
    if (visit.status === 'open') {
      const activeOrders = db.all("SELECT * FROM orders WHERE visit_id = ?", visit.id)
        .flatMap((o) => db.all('SELECT * FROM order_items WHERE order_id = ?', o.id));
      const settings = getSettings(db, visit.restaurant_id);
      let subtotal = 0;
      for (const l of activeOrders) subtotal += l.line_total_paise;
      out.preview_subtotal_paise = subtotal;
      out.tax_enabled = Boolean(settings.tax_enabled);
    }
    return out;
  }

  r.get('/api/public/visits/:id', (ctx) => {
    const { db, nowIso } = ctx;
    const visit = db.get('SELECT * FROM order_visits WHERE id = ?', ctx.params.id);
    if (!visit) throw notFound('Visit not found');
    verifyVisitToken(ctx, visit, ctx.query.token || ctx.req.headers['x-visit-token']);
    ctx.ok(publicVisitView(db, visit, ctx.env, nowIso));
  });

  r.post('/api/public/visits/:id/orders', (ctx) => {
    const { db, body, nowIso } = ctx;
    if (!ctx.rateLimit(`gorder:${ctx.ip}`, 40, 60_000)) throw bad('Too many requests. Please wait a moment.');
    const visit = db.get('SELECT * FROM order_visits WHERE id = ?', ctx.params.id);
    if (!visit) throw notFound('Visit not found');
    verifyVisitToken(ctx, visit, body.visit_token || ctx.req.headers['x-visit-token']);
    if (visit.status !== 'open') throw conflict('visit_closed', 'This visit has been closed. Please scan the QR code to start a new order.');
    const rest = db.get('SELECT * FROM restaurants WHERE id = ?', visit.restaurant_id);
    const ent = assertGuestAccess(db, rest, nowIso);
    const requiredFeature = visit.type === 'takeaway' ? 'takeaway' : 'qr_menu';
    if (!ent.effective[requiredFeature]) {
      const e = new Error('Ordering is not enabled for this restaurant'); e.status = 403; e.code = 'feature_not_entitled'; e.details = { feature: requiredFeature, reason: 'not_entitled' }; throw e;
    }
    const idem = optionalString(body.idempotency_key, 'Idempotency key', { max: 120 });
    if (idem) {
      const existing = db.get('SELECT * FROM orders WHERE restaurant_id = ? AND idempotency_key = ?', visit.restaurant_id, idem);
      if (existing) return ctx.ok({ order: makeOrderPublic(orderWithItems(db, existing.id), visitToken(db, ctx.env, visit, nowIso)), duplicate: true });
    }
    const { lines, subtotal } = priceOrderItems(db, visit.restaurant_id, body.items);
    const note = optionalString(body.note, 'Note', { max: 300 });
    const settings = getSettings(db, visit.restaurant_id);
    const orderId = newId('ord_');
    db.tx(() => {
      const number = nextOrderNumber(db, visit.restaurant_id);
      db.run('INSERT INTO orders (id, restaurant_id, visit_id, number, channel, status, table_id, table_label, customer_name, customer_phone, note, subtotal_paise, total_paise, payment_status, idempotency_key, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
        orderId, visit.restaurant_id, visit.id, number, visit.type === 'takeaway' ? 'qr_takeaway' : 'qr', 'pending', visit.table_id, visit.table_label, visit.customer_name, visit.customer_phone, note, subtotal, subtotal, 'unpaid', idem, nowIso, nowIso);
      for (const l of lines) {
        db.run('INSERT INTO order_items (id, order_id, restaurant_id, menu_item_id, name, qty, price_paise, line_total_paise, notes, diet, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
          newId('oit_'), orderId, visit.restaurant_id, l.menu_item_id, l.name, l.qty, l.price_paise, l.line_total_paise, l.notes || null, l.diet || null, nowIso);
      }
      audit(db, { actorId: null, actorRole: 'guest', restaurantId: visit.restaurant_id, action: 'order.created', resourceType: 'order', resourceId: orderId, newValue: { channel: 'qr', visit_id: visit.id, items: lines.length, subtotal_paise: subtotal }, now: nowIso });
      let order = db.get('SELECT * FROM orders WHERE id = ?', orderId);
      if (visit.type === 'dine_in' && settings.auto_accept_qr_orders) {
        order = acceptOrder(db, order, nowIso, { actorId: null, settings });
        audit(db, { actorId: null, actorRole: 'guest', restaurantId: visit.restaurant_id, action: 'order.auto_accepted', resourceType: 'order', resourceId: orderId, now: nowIso });
      }
    });
    const order = orderWithItems(db, orderId);
    ctx.ok({ order: makeOrderPublic(order, visitToken(db, ctx.env, visit, nowIso)), duplicate: false }, 201);
  }, { publicMutation: true });

  r.post('/api/public/visits/:id/assistance', (ctx) => {
    const { db, body, nowIso } = ctx;
    if (!ctx.rateLimit(`gassist:${ctx.ip}`, 20, 60_000)) throw bad('Too many requests. Please wait a moment.');
    const visit = db.get('SELECT * FROM order_visits WHERE id = ?', ctx.params.id);
    if (!visit) throw notFound('Visit not found');
    verifyVisitToken(ctx, visit, body.visit_token || ctx.req.headers['x-visit-token']);
    if (visit.status !== 'open') throw conflict('visit_closed', 'This visit is closed');
    const ent = computeEntitlements(db, visit.restaurant_id, nowIso, { detail: false });
    if (!ent.access_allowed) throw conflict('restaurant_unavailable', 'This restaurant is not available right now');
    if (!ent.effective.table_assistance) {
      const e = new Error('Table assistance is not enabled for this restaurant'); e.status = 403; e.code = 'feature_not_entitled'; e.details = { feature: 'table_assistance', reason: 'not_entitled' }; throw e;
    }
    const type = oneOf(body.type, 'Request type', ['waiter', 'water', 'bill', 'other']);
    const note = optionalString(body.note, 'Note', { max: 200 });
    const cutoff = new Date(new Date(nowIso).getTime() - 30_000).toISOString();
    const recent = db.get("SELECT id FROM assistance_requests WHERE visit_id = ? AND type = ? AND status = 'open' AND created_at > ?", visit.id, type, cutoff);
    if (recent) return ctx.ok({ request: db.get('SELECT * FROM assistance_requests WHERE id = ?', recent.id), duplicate: true });
    const id = newId('ast_');
    db.run('INSERT INTO assistance_requests (id, restaurant_id, table_id, visit_id, type, note, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', id, visit.restaurant_id, visit.table_id, visit.id, type, note, 'open', nowIso);
    audit(db, { actorId: null, actorRole: 'guest', restaurantId: visit.restaurant_id, action: 'assistance.requested', resourceType: 'assistance_request', resourceId: id, newValue: { type, visit_id: visit.id, table_label: visit.table_label }, now: nowIso });
    ctx.ok({ request: db.get('SELECT * FROM assistance_requests WHERE id = ?', id), duplicate: false }, 201);
  }, { publicMutation: true });

  // ---------- Public receipts ----------
  r.get('/api/public/receipts/:shareToken', (ctx) => {
    const bill = ctx.db.get('SELECT * FROM bills WHERE share_token = ?', ctx.params.shareToken);
    if (!bill) throw notFound('Receipt not found');
    const snap = parseJson(bill.snapshot_json, {});
    ctx.ok({
      bill_number: bill.bill_number,
      paid_at: bill.paid_at,
      total_paise: bill.total_paise,
      restaurant: snap.restaurant ? { name: snap.restaurant.name, address: snap.restaurant.address, phone: snap.restaurant.phone } : null,
      snapshot: snap
    });
  });

  r.get('/api/public/receipts/:shareToken/html', (ctx) => {
    const bill = ctx.db.get('SELECT * FROM bills WHERE share_token = ?', ctx.params.shareToken);
    if (!bill) throw notFound('Receipt not found');
    ctx.raw(200, receiptHtml(parseJson(bill.snapshot_json, {})), 'text/html; charset=utf-8');
  });

  // ---------- Maintenance notices ----------
  r.get('/api/notices', (ctx) => {
    const rows = ctx.db.all("SELECT id, title, message, starts_at, ends_at FROM maintenance_notices WHERE status = 'active' AND (starts_at IS NULL OR starts_at <= ?) AND (ends_at IS NULL OR ends_at > ?) ORDER BY created_at DESC LIMIT 5", ctx.nowIso, ctx.nowIso);
    ctx.ok({ notices: rows });
  });

  // ---------- Demo ----------
  const demoTenant = (db) => db.get('SELECT * FROM restaurants WHERE id = ? AND is_demo = 1', 'rst_demo');

  r.get('/api/demo/info', (ctx) => {
    const { db, env } = ctx;
    const rest = demoTenant(db);
    if (!rest || env.MENVILO_DISABLE_DEMO === '1') return ctx.ok({ enabled: false, roles: [] });
    const users = db.all("SELECT role, name FROM users WHERE restaurant_id = ? AND role IN ('owner','manager','waiter','cashier','kitchen') ORDER BY CASE role WHEN 'owner' THEN 1 WHEN 'manager' THEN 2 WHEN 'cashier' THEN 3 WHEN 'waiter' THEN 4 ELSE 5 END", rest.id);
    ctx.ok({ enabled: true, restaurant: { name: rest.name, slug: rest.slug, id: rest.id }, roles: users });
  });

  r.post('/api/demo/session', (ctx) => {
    const { db, body, env, nowIso } = ctx;
    if (env.MENVILO_DISABLE_DEMO === '1') throw conflict('demo_disabled', 'The demo is disabled on this server');
    if (!ctx.rateLimit(`demo:${ctx.ip}`, 60, 60_000)) throw bad('Too many demo sessions. Please wait a moment.');
    const rest = demoTenant(db);
    if (!rest) throw notFound('Demo restaurant is not available');
    const role = oneOf(body.role, 'Demo role', ['owner', 'manager', 'waiter', 'cashier', 'kitchen']);
    const user = db.get("SELECT * FROM users WHERE restaurant_id = ? AND email LIKE ? AND role = ? AND active = 1", rest.id, `demo.${role}@%`, role)
      || db.get("SELECT * FROM users WHERE restaurant_id = ? AND id = ? AND active = 1", rest.id, `usr_demo_${role}`);
    if (!user) throw notFound('Demo role is not available');
    const session = createSession(db, user.id, { ip: ctx.ip, userAgent: ctx.req.headers['user-agent'], nowIso });
    ctx.ok({ user: publicUser(user), csrf_token: session.csrf, expires_at: session.expiresAt, demo: true }, 200, {}, [sessionCookie(session.token, { secure: ctx.req.headers['x-forwarded-proto'] === 'https' })]);
  }, { publicMutation: true });

  r.post('/api/demo/reset', (ctx) => {
    const { db, nowIso } = ctx;
    if (ctx.env.MENVILO_DISABLE_DEMO === '1') throw conflict('demo_disabled', 'The demo is disabled on this server');
    if (!ctx.rateLimit(`demoreset:${ctx.ip}`, 10, 60_000)) throw bad('Too many demo resets. Please wait a moment.');
    const rest = demoTenant(db);
    if (!rest) throw notFound('Demo restaurant is not available');
    resetDemoTenant(db, nowIso);
    ctx.ok({ reset: true, restaurant_slug: rest.slug });
  }, { publicMutation: true });

  // ---------- Webhooks ----------
  r.post('/api/webhooks/autopay', (ctx) => {
    const signature = ctx.req.headers['x-autopay-signature'] || '';
    const rawBody = typeof ctx.rawBody === 'string' && ctx.rawBody.length ? ctx.rawBody : JSON.stringify(ctx.body || {});
    const out = processAutopayWebhook(ctx.db, { provider: providerName(ctx.env), rawBody, signature, nowIso: ctx.nowIso, env: ctx.env });
    ctx.ok(out);
  }, { publicMutation: true });

  // Sandbox provider simulator (operator-only; simulates the provider side events).
  r.post('/api/platform/autopay/sandbox/action', (ctx) => {
    const { db, body, nowIso, env } = ctx;
    const out = sandboxProviderAction(db, {
      action: body.action, provider_payment_id: body.provider_payment_id, mandate_ref: body.mandate_ref, attempt_id: body.attempt_id, nowIso, env
    });
    ctx.ok(out);
  }, { auth: 'platform', roles: ['platform_owner'] });
}
