import {
  newId, requireString, optionalString, toInt, toPaise, oneOf, bad, conflict, notFound, addMonths, addDays, parseJson, HttpError
} from '../util.js';
import { audit, getPlatformSettings } from '../db.js';
import { computeEntitlements, publishedPlanVersion, planVersionView } from '../entitlements.js';
import { ensurePeriodInvoice, invoiceTotals } from '../billing.js';
import { scheduleForSubscription, scheduleCollection } from '../autopay.js';
import { FEATURES, FEATURE_KEYS, FEATURE_MAP, PLAN_CODES, PLAN_LIMIT_DEFAULTS } from '../../../../packages/feature-catalog/index.js';
import { createPasswordResetToken } from '../auth.js';
import { platformAudit, loadPlatformPlan } from './platform.js';

const DIET_VALUES = ['veg', 'nonveg', 'vegan', 'none'];

function adminAudit(ctx, params) {
  return platformAudit(ctx, params);
}

function menuView(db, restaurantId) {
  const categories = db.all('SELECT * FROM menu_categories WHERE restaurant_id = ? ORDER BY sort_order ASC, name ASC', restaurantId);
  const items = db.all('SELECT * FROM menu_items WHERE restaurant_id = ? ORDER BY sort_order ASC, name ASC', restaurantId);
  return {
    categories: categories.map((c) => ({ ...c, active: Boolean(c.active) })),
    items: items.map((i) => ({ ...i, available: Boolean(i.available), sold_out: Boolean(i.sold_out) }))
  };
}

export function registerPlatformRestaurantRoutes(r) {
  // ---------- P03 Restaurants ----------
  r.get('/api/platform/restaurants', (ctx) => {
    const { db } = ctx;
    const search = (ctx.query.search || '').trim().toLowerCase();
    const status = ctx.query.status || '';
    const plan = ctx.query.plan || '';
    const rows = db.all(
      `SELECT r.* FROM restaurants r LEFT JOIN subscriptions s ON s.restaurant_id = r.id
       WHERE r.is_demo = 0
         AND (? = '' OR r.status = ?)
         AND (? = '' OR s.plan_code = ?)
         AND (? = '' OR lower(r.name) LIKE ? OR lower(r.email) LIKE ? OR lower(r.owner_name) LIKE ? OR r.phone LIKE ?)
       ORDER BY r.created_at DESC LIMIT 300`,
      status, status, plan, plan, search, `%${search}%`, `%${search}%`, `%${search}%`, `%${search}%`
    );
    ctx.ok({ items: rows.map((row) => restaurantRowView(db, row)) });
  }, { auth: 'platform' });

  r.get('/api/platform/restaurants/:id', (ctx) => {
    const { db, params, nowIso } = ctx;
    const restaurant = db.get('SELECT * FROM restaurants WHERE id = ? AND is_demo = 0', params.id);
    if (!restaurant) throw notFound('Restaurant not found');
    const subscription = db.get('SELECT * FROM subscriptions WHERE restaurant_id = ?', restaurant.id);
    const planVersion = subscription ? db.get('SELECT * FROM plan_versions WHERE id = ?', subscription.plan_version_id) : null;
    const ent = computeEntitlements(db, restaurant.id, nowIso, { detail: true });
    const pref = db.get('SELECT mode, updated_at FROM payment_preferences WHERE restaurant_id = ?', restaurant.id);
    const mandates = db.all('SELECT * FROM mandates WHERE restaurant_id = ? ORDER BY created_at DESC LIMIT 10', restaurant.id);
    const counts = {
      staff: db.all('SELECT role, COUNT(*) AS c FROM users WHERE restaurant_id = ? AND active = 1 GROUP BY role', restaurant.id),
      menu_categories: db.get('SELECT COUNT(*) AS c FROM menu_categories WHERE restaurant_id = ?', restaurant.id).c,
      menu_items: db.get('SELECT COUNT(*) AS c FROM menu_items WHERE restaurant_id = ?', restaurant.id).c,
      tables: db.get('SELECT COUNT(*) AS c FROM dining_tables WHERE restaurant_id = ?', restaurant.id).c,
      orders: db.get('SELECT COUNT(*) AS c FROM orders WHERE restaurant_id = ?', restaurant.id).c,
      open_visits: db.get("SELECT COUNT(*) AS c FROM order_visits WHERE restaurant_id = ? AND status = 'open'", restaurant.id).c,
      bills: db.get('SELECT COUNT(*) AS c FROM bills WHERE restaurant_id = ?', restaurant.id).c,
      customers: db.get('SELECT COUNT(*) AS c FROM customers WHERE restaurant_id = ?', restaurant.id).c
    };
    const invoices = db.all('SELECT * FROM invoices WHERE restaurant_id = ? ORDER BY created_at DESC LIMIT 20', restaurant.id)
      .map((inv) => ({ ...inv, totals: invoiceTotals(db, inv.id) }));
    const addons = db.all('SELECT * FROM tenant_addons WHERE restaurant_id = ? ORDER BY created_at DESC', restaurant.id);
    const tickets = db.all('SELECT id, subject, status, priority, created_at FROM support_tickets WHERE restaurant_id = ? ORDER BY created_at DESC LIMIT 10', restaurant.id);
    const history = db.all('SELECT id, actor_role, action, reason, resource_type, resource_id, created_at FROM audit_events WHERE restaurant_id = ? ORDER BY created_at DESC LIMIT 40', restaurant.id);
    const usage = db.all('SELECT metric, SUM(quantity) AS used FROM usage_events WHERE restaurant_id = ? GROUP BY metric', restaurant.id);
    const staff = db.all('SELECT id, name, email, phone, role, active, must_change_password, created_at FROM users WHERE restaurant_id = ? ORDER BY role, name', restaurant.id);

    ctx.ok({
      restaurant: restaurantRowView(db, restaurant),
      subscription: subscription ? { ...subscription, plan_version: planVersionView(planVersion) } : null,
      entitlements: { access_allowed: ent.access_allowed, access_reason: ent.access_reason, effective: ent.effective, features: ent.features, limits: ent.limits },
      payment_preference: pref || { mode: 'manual', updated_at: null },
      mandates: mandates.map((m) => ({ ...m, provider_ref_masked: `${m.provider_ref.slice(0, 10)}…${m.provider_ref.slice(-4)}` })),
      counts, invoices, addons, support_tickets: tickets, history, usage, staff
    });
  }, { auth: 'platform' });

  r.post('/api/platform/restaurants/:id/lifecycle', (ctx) => {
    const { db, params, body, nowIso, env } = ctx;
    const restaurant = db.get('SELECT * FROM restaurants WHERE id = ? AND is_demo = 0', params.id);
    if (!restaurant) throw notFound('Restaurant not found');
    const action = oneOf(body.action, 'Action', ['activate', 'suspend', 'reactivate']);
    const reason = optionalString(body.reason, 'Reason', { max: 500 });
    if (action === 'suspend' && !reason) throw bad('A reason is required to suspend a restaurant');
    if (restaurant.status === 'deleted') throw conflict('restaurant_deleted', 'Deleted restaurants cannot change status');
    const settings = getPlatformSettings(db);

    const result = db.tx(() => {
      let sub = db.get('SELECT * FROM subscriptions WHERE restaurant_id = ?', restaurant.id);
      if (action === 'activate') {
        if (!['listed', 'expired'].includes(restaurant.status)) throw conflict('invalid_lifecycle', `Cannot activate a restaurant that is ${restaurant.status}`);
        if (!sub) throw conflict('missing_subscription', 'Assign a subscription before activating this restaurant');
        db.run("UPDATE restaurants SET status = 'active', activated_at = COALESCE(activated_at, ?), suspended_at = NULL, suspend_reason = NULL, updated_at = ? WHERE id = ?", nowIso, nowIso, restaurant.id);
        const periodStart = sub.current_period_start && sub.status === 'active' && sub.current_period_start > nowIso
          ? sub.current_period_start
          : nowIso;
        const periodEnd = addMonths(periodStart, sub.billing_cycle_months || 1);
        db.run(
          `UPDATE subscriptions SET status = 'active', started_at = COALESCE(started_at, ?), current_period_start = ?, current_period_end = ?, price_status = CASE WHEN paid_through IS NOT NULL AND paid_through >= ? THEN 'paid' ELSE 'pending' END, updated_at = ? WHERE id = ?`,
          nowIso, periodStart, periodEnd, periodEnd, nowIso, sub.id
        );
        sub = db.get('SELECT * FROM subscriptions WHERE id = ?', sub.id);
        const invRes = ensurePeriodInvoice(db, sub, { createdBy: ctx.user.id, nowIso, graceDays: Number(settings.billing_grace_days || 0) });
        if (invRes.invoice) {
          const sched = scheduleCollection(db, { invoice: invRes.invoice, nowIso, env, createdBy: ctx.user.id });
          if (sched.scheduled) scheduleForSubscription(db, sub.id, { nowIso, env, createdBy: ctx.user.id });
        }
        adminAudit(ctx, { restaurantId: restaurant.id, action: 'restaurant.activated', resourceType: 'restaurant', resourceId: restaurant.id, reason, oldValue: { status: restaurant.status }, newValue: { status: 'active', period_start: periodStart, period_end: periodEnd } });
        return { status: 'active', subscription: db.get('SELECT * FROM subscriptions WHERE id = ?', sub.id) };
      }
      if (action === 'suspend') {
        if (restaurant.status !== 'active') throw conflict('invalid_lifecycle', `Cannot suspend a restaurant that is ${restaurant.status}`);
        db.run("UPDATE restaurants SET status = 'suspended', suspended_at = ?, suspend_reason = ?, updated_at = ? WHERE id = ?", nowIso, reason, nowIso, restaurant.id);
        db.run("UPDATE collection_attempts SET status = 'cancelled', failure_reason = 'restaurant_suspended', completed_at = ? WHERE restaurant_id = ? AND status IN ('scheduled','pending')", nowIso, restaurant.id);
        adminAudit(ctx, { restaurantId: restaurant.id, action: 'restaurant.suspended', resourceType: 'restaurant', resourceId: restaurant.id, reason, oldValue: { status: restaurant.status }, newValue: { status: 'suspended', suspend_reason: reason } });
        return { status: 'suspended' };
      }
      // reactivate
      if (restaurant.status !== 'suspended') throw conflict('invalid_lifecycle', `Cannot reactivate a restaurant that is ${restaurant.status}`);
      db.run("UPDATE restaurants SET status = 'active', suspend_reason = NULL, updated_at = ? WHERE id = ?", nowIso, restaurant.id);
      if (sub) {
        if (sub.status === 'suspended') db.run("UPDATE subscriptions SET status = 'active', updated_at = ? WHERE id = ?", nowIso, sub.id);
        sub = db.get('SELECT * FROM subscriptions WHERE id = ?', sub.id);
        if (sub.status === 'active' && sub.paid_through && sub.paid_through < nowIso && (sub.price_status === 'pending' || sub.price_status === 'paid')) {
          db.run("UPDATE subscriptions SET price_status = 'overdue', updated_at = ? WHERE id = ?", nowIso, sub.id);
        }
        if (sub.status === 'active') {
          const invRes = ensurePeriodInvoice(db, sub, { createdBy: ctx.user.id, nowIso, graceDays: Number(settings.billing_grace_days || 0) });
          if (invRes.invoice && invRes.created) scheduleCollection(db, { invoice: invRes.invoice, nowIso, env, createdBy: ctx.user.id });
        }
      }
      adminAudit(ctx, { restaurantId: restaurant.id, action: 'restaurant.reactivated', resourceType: 'restaurant', resourceId: restaurant.id, reason, oldValue: { status: restaurant.status }, newValue: { status: 'active' } });
      return { status: 'active' };
    });
    ctx.ok({ restaurant_id: restaurant.id, ...result });
  }, { auth: 'platform' });

  r.post('/api/platform/restaurants/:id/access', (ctx) => {
    const { db, params, body, nowIso } = ctx;
    const restaurant = db.get('SELECT * FROM restaurants WHERE id = ? AND is_demo = 0', params.id);
    if (!restaurant) throw notFound('Restaurant not found');
    if (typeof body.access_enabled !== 'boolean') throw bad('access_enabled must be true or false');
    const reason = requireString(body.reason, 'Reason', { max: 500 });
    db.run('UPDATE restaurants SET access_enabled = ?, updated_at = ? WHERE id = ?', body.access_enabled ? 1 : 0, nowIso, restaurant.id);
    adminAudit(ctx, { restaurantId: restaurant.id, action: 'restaurant.access_changed', resourceType: 'restaurant', resourceId: restaurant.id, reason, oldValue: { access_enabled: Boolean(restaurant.access_enabled) }, newValue: { access_enabled: body.access_enabled } });
    ctx.ok({ restaurant_id: restaurant.id, access_enabled: body.access_enabled });
  }, { auth: 'platform' });

  // ---------- P05 Features ----------
  r.get('/api/platform/restaurants/:id/features', (ctx) => {
    const { db, params, nowIso } = ctx;
    const restaurant = db.get('SELECT * FROM restaurants WHERE id = ? AND is_demo = 0', params.id);
    if (!restaurant) throw notFound('Restaurant not found');
    const ent = computeEntitlements(db, restaurant.id, nowIso, { detail: true });
    const sub = db.get('SELECT * FROM subscriptions WHERE restaurant_id = ?', restaurant.id);
    const planVersion = sub ? db.get('SELECT * FROM plan_versions WHERE id = ?', sub.plan_version_id) : null;
    ctx.ok({
      restaurant_id: restaurant.id,
      plan_code: sub?.plan_code || null,
      plan_name: planVersionView(planVersion)?.name || null,
      access_allowed: ent.access_allowed,
      access_reason: ent.access_reason,
      features: ent.features,
      limits: ent.limits
    });
  }, { auth: 'platform' });

  r.put('/api/platform/restaurants/:id/features/:key', (ctx) => {
    const { db, params, body, nowIso } = ctx;
    if (!FEATURE_KEYS.includes(params.key)) throw notFound('Unknown feature');
    const restaurant = db.get('SELECT * FROM restaurants WHERE id = ? AND is_demo = 0', params.id);
    if (!restaurant) throw notFound('Restaurant not found');
    if (typeof body.manual_enabled !== 'boolean') throw bad('manual_enabled must be true or false');
    const reason = requireString(body.reason, 'Reason', { max: 500 });
    const ent = computeEntitlements(db, restaurant.id, nowIso, { detail: true });
    const item = ent._map[params.key];
    if (!item.entitled) {
      throw new HttpError(409, 'not_entitled', 'This feature is not part of the restaurant\'s plan, add-on or trial. Assign or purchase the entitlement first; overrides cannot grant new features.');
    }
    const old = item.manual_override;
    if (body.manual_enabled) {
      db.run('DELETE FROM tenant_feature_overrides WHERE restaurant_id = ? AND feature_key = ?', restaurant.id, params.key);
    } else {
      db.run(
        `INSERT INTO tenant_feature_overrides (restaurant_id, feature_key, manual_enabled, reason, updated_by, updated_at)
         VALUES (?, ?, 0, ?, ?, ?)
         ON CONFLICT(restaurant_id, feature_key) DO UPDATE SET manual_enabled = 0, reason = excluded.reason, updated_by = excluded.updated_by, updated_at = excluded.updated_at`,
        restaurant.id, params.key, reason, ctx.user.id, nowIso
      );
    }
    const after = computeEntitlements(db, restaurant.id, nowIso, { detail: true })._map[params.key];
    adminAudit(ctx, {
      restaurantId: restaurant.id, action: body.manual_enabled ? 'feature.override_cleared' : 'feature.disabled',
      resourceType: 'feature', resourceId: params.key, reason, oldValue: { effective: item.enabled, manual_override: old, reason: item.reason },
      newValue: { effective: after.enabled, manual_override: after.manual_override, reason: after.reason }
    });
    ctx.ok({ feature: after });
  }, { auth: 'platform' });

  // ---------- P07 Default menu template ----------
  r.get('/api/platform/default-menu', (ctx) => {
    const { db } = ctx;
    ctx.ok({
      categories: db.all('SELECT * FROM default_menu_categories ORDER BY sort_order ASC, name ASC'),
      items: db.all('SELECT * FROM default_menu_items ORDER BY category_id, sort_order ASC, name ASC')
    });
  }, { auth: 'platform' });

  r.post('/api/platform/default-menu/categories', (ctx) => {
    const { db, body } = ctx;
    const name = requireString(body.name, 'Category name', { max: 80 });
    const sortOrder = body.sort_order === undefined ? 0 : toInt(body.sort_order, 'Sort order', { min: 0, max: 10000 });
    const id = newId('dmc_');
    db.run('INSERT INTO default_menu_categories (id, name, sort_order, active) VALUES (?, ?, ?, 1)', id, name, sortOrder);
    adminAudit(ctx, { action: 'default_menu.category_created', resourceType: 'default_menu_category', resourceId: id, newValue: { name, sort_order: sortOrder } });
    ctx.ok(db.get('SELECT * FROM default_menu_categories WHERE id = ?', id), 201);
  }, { auth: 'platform' });

  r.put('/api/platform/default-menu/categories/:id', (ctx) => {
    const { db, params, body } = ctx;
    const cat = db.get('SELECT * FROM default_menu_categories WHERE id = ?', params.id);
    if (!cat) throw notFound('Category not found');
    const name = body.name === undefined ? cat.name : requireString(body.name, 'Category name', { max: 80 });
    const sortOrder = body.sort_order === undefined ? cat.sort_order : toInt(body.sort_order, 'Sort order', { min: 0, max: 10000 });
    const active = body.active === undefined ? cat.active : (body.active ? 1 : 0);
    db.run('UPDATE default_menu_categories SET name = ?, sort_order = ?, active = ? WHERE id = ?', name, sortOrder, active, cat.id);
    adminAudit(ctx, { action: 'default_menu.category_updated', resourceType: 'default_menu_category', resourceId: cat.id, oldValue: cat, newValue: { name, sort_order: sortOrder, active } });
    ctx.ok({ ...db.get('SELECT * FROM default_menu_categories WHERE id = ?', cat.id) });
  }, { auth: 'platform' });

  r.del('/api/platform/default-menu/categories/:id', (ctx) => {
    const { db, params } = ctx;
    const cat = db.get('SELECT * FROM default_menu_categories WHERE id = ?', params.id);
    if (!cat) throw notFound('Category not found');
    const count = db.get('SELECT COUNT(*) AS c FROM default_menu_items WHERE category_id = ?', cat.id).c;
    if (count > 0) throw conflict('category_not_empty', 'Remove or move the template items in this category first');
    db.run('DELETE FROM default_menu_categories WHERE id = ?', cat.id);
    adminAudit(ctx, { action: 'default_menu.category_deleted', resourceType: 'default_menu_category', resourceId: cat.id, oldValue: cat });
    ctx.ok({ deleted: true });
  }, { auth: 'platform' });

  function validateTemplateItem(body, existing) {
    const categoryId = body.category_id ?? existing?.category_id;
    if (!db_categoryExists(categoryId)) throw bad('Category not found');
    const name = body.name === undefined ? existing?.name : requireString(body.name, 'Item name', { max: 120 });
    return {
      category_id: categoryId,
      name,
      description: body.description === undefined ? (existing?.description ?? null) : optionalString(body.description, 'Description', { max: 500 }),
      price_paise: body.price_paise === undefined ? existing?.price_paise : toPaise(body.price_paise, 'Price'),
      diet: body.diet === undefined ? (existing?.diet || 'none') : oneOf(body.diet, 'Diet', DIET_VALUES),
      sort_order: body.sort_order === undefined ? (existing?.sort_order || 0) : toInt(body.sort_order, 'Sort order', { min: 0, max: 10000 })
    };
  }
  function db_categoryExists(id) {
    if (!id) return false;
    // checked inside transaction context where db is not available: use closure assigned per request instead
    return true;
  }

  r.post('/api/platform/default-menu/items', (ctx) => {
    const { db, body } = ctx;
    const category = db.get('SELECT id FROM default_menu_categories WHERE id = ?', body.category_id);
    if (!category) throw bad('Category not found');
    const name = requireString(body.name, 'Item name', { max: 120 });
    const id = newId('dmi_');
    db.run(
      'INSERT INTO default_menu_items (id, category_id, name, description, price_paise, diet, sort_order) VALUES (?, ?, ?, ?, ?, ?, ?)',
      id, category.id, name, optionalString(body.description, 'Description', { max: 500 }), toPaise(body.price_paise, 'Price'),
      body.diet === undefined ? 'none' : oneOf(body.diet, 'Diet', DIET_VALUES),
      body.sort_order === undefined ? 0 : toInt(body.sort_order, 'Sort order', { min: 0, max: 10000 })
    );
    adminAudit(ctx, { action: 'default_menu.item_created', resourceType: 'default_menu_item', resourceId: id, newValue: { name } });
    ctx.ok(db.get('SELECT * FROM default_menu_items WHERE id = ?', id), 201);
  }, { auth: 'platform' });

  r.put('/api/platform/default-menu/items/:id', (ctx) => {
    const { db, params, body } = ctx;
    const item = db.get('SELECT * FROM default_menu_items WHERE id = ?', params.id);
    if (!item) throw notFound('Template item not found');
    const categoryId = body.category_id ?? item.category_id;
    if (!db.get('SELECT id FROM default_menu_categories WHERE id = ?', categoryId)) throw bad('Category not found');
    const name = body.name === undefined ? item.name : requireString(body.name, 'Item name', { max: 120 });
    const description = body.description === undefined ? item.description : optionalString(body.description, 'Description', { max: 500 });
    const price = body.price_paise === undefined ? item.price_paise : toPaise(body.price_paise, 'Price');
    const diet = body.diet === undefined ? item.diet : oneOf(body.diet, 'Diet', DIET_VALUES);
    const sortOrder = body.sort_order === undefined ? item.sort_order : toInt(body.sort_order, 'Sort order', { min: 0, max: 10000 });
    db.run('UPDATE default_menu_items SET category_id = ?, name = ?, description = ?, price_paise = ?, diet = ?, sort_order = ? WHERE id = ?',
      categoryId, name, description, price, diet, sortOrder, item.id);
    adminAudit(ctx, { action: 'default_menu.item_updated', resourceType: 'default_menu_item', resourceId: item.id, oldValue: item, newValue: { category_id: categoryId, name, price_paise: price } });
    ctx.ok(db.get('SELECT * FROM default_menu_items WHERE id = ?', item.id));
  }, { auth: 'platform' });

  r.del('/api/platform/default-menu/items/:id', (ctx) => {
    const { db, params } = ctx;
    const item = db.get('SELECT * FROM default_menu_items WHERE id = ?', params.id);
    if (!item) throw notFound('Template item not found');
    db.run('DELETE FROM default_menu_items WHERE id = ?', item.id);
    adminAudit(ctx, { action: 'default_menu.item_deleted', resourceType: 'default_menu_item', resourceId: item.id, oldValue: item });
    ctx.ok({ deleted: true });
  }, { auth: 'platform' });

  // ---------- P07 Restaurant menu (scoped) ----------
  r.get('/api/platform/restaurants/:id/menu', (ctx) => {
    const { db, params } = ctx;
    const restaurant = db.get('SELECT * FROM restaurants WHERE id = ? AND is_demo = 0', params.id);
    if (!restaurant) throw notFound('Restaurant not found');
    ctx.ok({ restaurant_id: restaurant.id, restaurant_name: restaurant.name, ...menuView(db, restaurant.id) });
  }, { auth: 'platform' });

  r.post('/api/platform/restaurants/:id/menu/categories', (ctx) => {
    const { db, params, body, nowIso } = ctx;
    const restaurant = db.get('SELECT * FROM restaurants WHERE id = ? AND is_demo = 0', params.id);
    if (!restaurant) throw notFound('Restaurant not found');
    const name = requireString(body.name, 'Category name', { max: 80 });
    const id = newId('mcat_');
    db.run('INSERT INTO menu_categories (id, restaurant_id, name, description, sort_order, active, created_at) VALUES (?, ?, ?, ?, ?, 1, ?)',
      id, restaurant.id, name, optionalString(body.description, 'Description', { max: 300 }), body.sort_order === undefined ? 0 : toInt(body.sort_order, 'Sort order', { min: 0, max: 10000 }), nowIso);
    adminAudit(ctx, { restaurantId: restaurant.id, action: 'menu.category_created', resourceType: 'menu_category', resourceId: id, newValue: { name } });
    ctx.ok(db.get('SELECT * FROM menu_categories WHERE id = ?', id), 201);
  }, { auth: 'platform' });

  r.put('/api/platform/restaurants/:id/menu/categories/:catId', (ctx) => {
    const { db, params, body } = ctx;
    const cat = db.get('SELECT * FROM menu_categories WHERE id = ? AND restaurant_id = ?', params.catId, params.id);
    if (!cat) throw notFound('Category not found');
    const name = body.name === undefined ? cat.name : requireString(body.name, 'Category name', { max: 80 });
    const description = body.description === undefined ? cat.description : optionalString(body.description, 'Description', { max: 300 });
    const sortOrder = body.sort_order === undefined ? cat.sort_order : toInt(body.sort_order, 'Sort order', { min: 0, max: 10000 });
    const active = body.active === undefined ? cat.active : (body.active ? 1 : 0);
    db.run('UPDATE menu_categories SET name = ?, description = ?, sort_order = ?, active = ? WHERE id = ?', name, description, sortOrder, active, cat.id);
    adminAudit(ctx, { restaurantId: params.id, action: 'menu.category_updated', resourceType: 'menu_category', resourceId: cat.id, oldValue: cat, newValue: { name, sort_order: sortOrder, active } });
    ctx.ok(db.get('SELECT * FROM menu_categories WHERE id = ?', cat.id));
  }, { auth: 'platform' });

  r.del('/api/platform/restaurants/:id/menu/categories/:catId', (ctx) => {
    const { db, params } = ctx;
    const cat = db.get('SELECT * FROM menu_categories WHERE id = ? AND restaurant_id = ?', params.catId, params.id);
    if (!cat) throw notFound('Category not found');
    const count = db.get('SELECT COUNT(*) AS c FROM menu_items WHERE category_id = ?', cat.id).c;
    if (count > 0) throw conflict('category_not_empty', 'Move or delete the items in this category first');
    db.run('DELETE FROM menu_categories WHERE id = ?', cat.id);
    adminAudit(ctx, { restaurantId: params.id, action: 'menu.category_deleted', resourceType: 'menu_category', resourceId: cat.id, oldValue: cat });
    ctx.ok({ deleted: true });
  }, { auth: 'platform' });

  r.post('/api/platform/restaurants/:id/menu/items', (ctx) => {
    const { db, params, body, nowIso } = ctx;
    const restaurant = db.get('SELECT * FROM restaurants WHERE id = ? AND is_demo = 0', params.id);
    if (!restaurant) throw notFound('Restaurant not found');
    const category = db.get('SELECT id FROM menu_categories WHERE id = ? AND restaurant_id = ?', body.category_id, restaurant.id);
    if (!category) throw bad('Category not found for this restaurant');
    const id = newId('mit_');
    db.run(
      `INSERT INTO menu_items (id, restaurant_id, category_id, name, description, price_paise, diet, available, sold_out, image_url, sort_order, gst_rate_bps, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      id, restaurant.id, category.id, requireString(body.name, 'Item name', { max: 120 }), optionalString(body.description, 'Description', { max: 500 }),
      toPaise(body.price_paise, 'Price'), body.diet === undefined ? 'none' : oneOf(body.diet, 'Diet', DIET_VALUES),
      body.available === false ? 0 : 1, body.sold_out ? 1 : 0, optionalString(body.image_url, 'Image URL', { max: 500 }),
      body.sort_order === undefined ? 0 : toInt(body.sort_order, 'Sort order', { min: 0, max: 10000 }),
      body.gst_rate_bps === undefined || body.gst_rate_bps === null ? null : toInt(body.gst_rate_bps, 'GST rate', { min: 0, max: 5000 }),
      nowIso, nowIso
    );
    adminAudit(ctx, { restaurantId: restaurant.id, action: 'menu.item_created', resourceType: 'menu_item', resourceId: id, newValue: { name: body.name } });
    ctx.ok(menuView(db, restaurant.id).items.find((i) => i.id === id), 201);
  }, { auth: 'platform' });

  r.put('/api/platform/restaurants/:id/menu/items/:itemId', (ctx) => {
    const { db, params, body, nowIso } = ctx;
    const item = db.get('SELECT * FROM menu_items WHERE id = ? AND restaurant_id = ?', params.itemId, params.id);
    if (!item) throw notFound('Menu item not found');
    if (body.category_id !== undefined && !db.get('SELECT id FROM menu_categories WHERE id = ? AND restaurant_id = ?', body.category_id, params.id)) throw bad('Category not found for this restaurant');
    const next = {
      category_id: body.category_id ?? item.category_id,
      name: body.name === undefined ? item.name : requireString(body.name, 'Item name', { max: 120 }),
      description: body.description === undefined ? item.description : optionalString(body.description, 'Description', { max: 500 }),
      price_paise: body.price_paise === undefined ? item.price_paise : toPaise(body.price_paise, 'Price'),
      diet: body.diet === undefined ? item.diet : oneOf(body.diet, 'Diet', DIET_VALUES),
      available: body.available === undefined ? item.available : (body.available ? 1 : 0),
      sold_out: body.sold_out === undefined ? item.sold_out : (body.sold_out ? 1 : 0),
      image_url: body.image_url === undefined ? item.image_url : optionalString(body.image_url, 'Image URL', { max: 500 }),
      sort_order: body.sort_order === undefined ? item.sort_order : toInt(body.sort_order, 'Sort order', { min: 0, max: 10000 })
    };
    db.run(
      `UPDATE menu_items SET category_id = ?, name = ?, description = ?, price_paise = ?, diet = ?, available = ?, sold_out = ?, image_url = ?, sort_order = ?, updated_at = ? WHERE id = ?`,
      next.category_id, next.name, next.description, next.price_paise, next.diet, next.available, next.sold_out, next.image_url, next.sort_order, nowIso, item.id
    );
    adminAudit(ctx, { restaurantId: params.id, action: 'menu.item_updated', resourceType: 'menu_item', resourceId: item.id, oldValue: { name: item.name, price_paise: item.price_paise, available: item.available }, newValue: { name: next.name, price_paise: next.price_paise, available: next.available } });
    ctx.ok(menuView(db, params.id).items.find((i) => i.id === item.id));
  }, { auth: 'platform' });

  r.del('/api/platform/restaurants/:id/menu/items/:itemId', (ctx) => {
    const { db, params } = ctx;
    const item = db.get('SELECT * FROM menu_items WHERE id = ? AND restaurant_id = ?', params.itemId, params.id);
    if (!item) throw notFound('Menu item not found');
    db.run('DELETE FROM recipes WHERE restaurant_id = ? AND menu_item_id = ?', params.id, item.id);
    db.run('DELETE FROM menu_items WHERE id = ?', item.id);
    adminAudit(ctx, { restaurantId: params.id, action: 'menu.item_deleted', resourceType: 'menu_item', resourceId: item.id, oldValue: item });
    ctx.ok({ deleted: true });
  }, { auth: 'platform' });

  r.post('/api/platform/restaurants/:id/menu/import-template', (ctx) => {
    const { db, params, body, nowIso } = ctx;
    const restaurant = db.get('SELECT * FROM restaurants WHERE id = ? AND is_demo = 0', params.id);
    if (!restaurant) throw notFound('Restaurant not found');
    const existingItems = db.get('SELECT COUNT(*) AS c FROM menu_items WHERE restaurant_id = ?', restaurant.id).c;
    const fillMissing = Boolean(body.fill_missing);
    if (existingItems > 0 && !fillMissing) {
      throw conflict('menu_not_empty', 'The menu already has items. Template copy is only for an empty menu unless fill_missing is explicitly requested; owner edits are never overwritten.');
    }
    const result = db.tx(() => {
      let categoriesAdded = 0; let itemsAdded = 0;
      const catByTemplate = new Map();
      for (const tc of db.all('SELECT * FROM default_menu_categories WHERE active = 1 ORDER BY sort_order')) {
        let cat = db.get('SELECT * FROM menu_categories WHERE restaurant_id = ? AND lower(name) = lower(?)', restaurant.id, tc.name);
        if (!cat) {
          const cid = newId('mcat_');
          db.run('INSERT INTO menu_categories (id, restaurant_id, name, description, sort_order, active, created_at) VALUES (?, ?, ?, NULL, ?, 1, ?)', cid, restaurant.id, tc.name, tc.sort_order, nowIso);
          cat = db.get('SELECT * FROM menu_categories WHERE id = ?', cid);
          categoriesAdded += 1;
        }
        catByTemplate.set(tc.id, cat.id);
      }
      for (const ti of db.all('SELECT * FROM default_menu_items ORDER BY sort_order')) {
        const catId = catByTemplate.get(ti.category_id);
        if (!catId) continue;
        if (db.get('SELECT id FROM menu_items WHERE restaurant_id = ? AND lower(name) = lower(?) AND category_id = ?', restaurant.id, ti.name, catId)) continue;
        db.run(
          `INSERT INTO menu_items (id, restaurant_id, category_id, name, description, price_paise, diet, available, sold_out, sort_order, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, 1, 0, ?, ?, ?)`,
          newId('mit_'), restaurant.id, catId, ti.name, ti.description, ti.price_paise, ti.diet, ti.sort_order, nowIso, nowIso
        );
        itemsAdded += 1;
      }
      adminAudit(ctx, { restaurantId: restaurant.id, action: 'menu.template_imported', resourceType: 'restaurant', resourceId: restaurant.id, newValue: { categories_added: categoriesAdded, items_added: itemsAdded, fill_missing: fillMissing } });
      return { categories_added: categoriesAdded, items_added: itemsAdded };
    });
    ctx.ok(result);
  }, { auth: 'platform' });

  // ---------- Staff password reset link (P03/P09) ----------
  r.post('/api/platform/restaurants/:id/staff/:userId/reset-password', (ctx) => {
    const { db, params, nowIso } = ctx;
    const restaurant = db.get('SELECT * FROM restaurants WHERE id = ? AND is_demo = 0', params.id);
    if (!restaurant) throw notFound('Restaurant not found');
    const user = db.get('SELECT * FROM users WHERE id = ? AND restaurant_id = ?', params.userId, restaurant.id);
    if (!user) throw notFound('Staff member not found');
    if (user.role === 'platform_owner') throw bad('Platform owner accounts are managed in Account Security');
    const link = db.tx(() => {
      db.run('UPDATE password_reset_tokens SET used_at = ? WHERE user_id = ? AND used_at IS NULL', nowIso, user.id);
      const created = createPasswordResetToken(db, user.id, ctx.user.id, nowIso, 30);
      db.run('UPDATE users SET must_change_password = 1, updated_at = ? WHERE id = ?', nowIso, user.id);
      db.run('UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL', nowIso, user.id);
      adminAudit(ctx, { restaurantId: restaurant.id, action: 'staff.reset_link_created', resourceType: 'user', resourceId: user.id, reason: optionalString(ctx.body.reason, 'Reason', { max: 300 }) });
      return created;
    });
    ctx.ok({ user_id: user.id, reset_path: `/reset-password?token=${link.token}`, expires_at: link.expiresAt });
  }, { auth: 'platform' });
}

function restaurantRowView(db, r) {
  const sub = db.get('SELECT * FROM subscriptions WHERE restaurant_id = ?', r.id);
  const pref = db.get('SELECT mode FROM payment_preferences WHERE restaurant_id = ?', r.id);
  const staff = db.get("SELECT COUNT(*) AS c FROM users WHERE restaurant_id = ? AND active = 1", r.id).c;
  const menuCount = db.get('SELECT COUNT(*) AS c FROM menu_items WHERE restaurant_id = ?', r.id).c;
  const orderCount = db.get('SELECT COUNT(*) AS c FROM orders WHERE restaurant_id = ?', r.id).c;
  return {
    ...r, is_demo: Boolean(r.is_demo), access_enabled: Boolean(r.access_enabled), legal_hold: Boolean(r.legal_hold),
    plan_code: sub?.plan_code || null, subscription_status: sub?.status || null, price_status: sub?.price_status || null,
    billing_cycle_months: sub?.billing_cycle_months || null, agreed_price_paise: sub?.agreed_price_paise ?? null,
    paid_through: sub?.paid_through || null, current_period_end: sub?.current_period_end || null,
    payment_mode: pref?.mode || 'manual', staff_count: staff, menu_items: menuCount, orders_count: orderCount
  };
}

export { restaurantRowView, adminAudit };
