import {
  newId, requireString, optionalString, toInt, toPaise, oneOf, bad, conflict, notFound, forbidden,
  isEmail, validatePassword, hashPassword, randomToken, addDays, parseJson, startOfDayIso
} from '../util.js';
import {
  audit, getSettings, saveSettings, recordUsage, DEFAULT_RESTAURANT_SETTINGS
} from '../db.js';
import { createPasswordResetToken, publicUser } from '../auth.js';
import { computeEntitlements, assertFeature, isEnabled, planLimitsFor, monthlyUsage, checkQuota } from '../entitlements.js';
import { ROLES, staffAudit, registerStaffOrderRoutes } from './staff-orders.js';
import { registerStaffExtraRoutes } from './staff-extras.js';

const { OWNER, MANAGE, SERVICE, REPORT, ALL } = ROLES;

export function cleanSettings(settings) {
  const { manager_pin_hash: pinHash, version, ...rest } = settings;
  return { ...rest, has_manager_pin: Boolean(pinHash), version };
}

export function planLimit(db, rid, nowIso, key) {
  const limits = planLimitsFor(db, rid, nowIso);
  return Number(limits[key] ?? 0);
}

function restaurantRow(db, rid) {
  return db.get('SELECT * FROM restaurants WHERE id = ?', rid);
}

export function createStaffRoutes(r) {
  registerStaffOrderRoutes(r);
  registerStaffCoreRoutes(r);
  registerStaffExtraRoutes(r);
}

function registerStaffCoreRoutes(r) {
  // ---------- Bootstrap & dashboard ----------
  r.get('/api/staff/bootstrap', (ctx) => {
    const { db, user, nowIso } = ctx;
    const rid = user.restaurant_id;
    const restaurant = restaurantRow(db, rid);
    if (!restaurant) throw notFound('Restaurant not found');
    const settings = getSettings(db, rid);
    const ent = computeEntitlements(db, rid, nowIso, { detail: true });
    const sub = db.get('SELECT id, plan_code, plan_version_id, billing_cycle_months, agreed_price_paise, status, price_status, started_at, current_period_start, current_period_end, paid_through, auto_renew, cancel_at_period_end, cancel_reason, scheduled_plan_code, scheduled_effective_date FROM subscriptions WHERE restaurant_id = ?', rid);
    const pref = db.get('SELECT mode, updated_at FROM payment_preferences WHERE restaurant_id = ?', rid);
    const addons = db.all("SELECT * FROM tenant_addons WHERE restaurant_id = ? AND status IN ('trial','active') ORDER BY created_at DESC", rid);
    const notices = activeNotices(db, rid, nowIso);
    ctx.ok({
      user: publicUser(user),
      restaurant: { id: restaurant.id, name: restaurant.name, slug: restaurant.slug, status: restaurant.status, is_demo: Boolean(restaurant.is_demo), access_enabled: Boolean(restaurant.access_enabled) },
      settings: cleanSettings(settings),
      entitlements: {
        access_allowed: ent.access_allowed, access_reason: ent.access_reason, plan_code: ent.plan_code, effective: ent.effective,
        features: ent.features, limits: ent.limits, grace_days: ent.grace_days
      },
      subscription: sub,
      preference: pref ? pref.mode : 'manual',
      addons: addons.map((a) => ({ id: a.id, addon_code: a.addon_code, feature_key: a.feature_key, status: a.status, trial_ends_at: a.trial_ends_at, ends_at: a.ends_at, decision: a.decision })),
      notices
    });
  }, { auth: 'staff', roles: ALL });

  r.get('/api/staff/dashboard', (ctx) => {
    const { db, nowIso } = ctx;
    const rid = ctx.user.restaurant_id;
    const dayStart = startOfDayIso(nowIso);
    const openVisits = db.get("SELECT COUNT(*) AS c FROM order_visits WHERE restaurant_id = ? AND status = 'open'", rid).c;
    const pendingTakeaway = db.get("SELECT COUNT(*) AS c FROM orders o JOIN order_visits v ON v.id = o.visit_id WHERE o.restaurant_id = ? AND v.type = 'takeaway' AND o.status = 'pending'", rid).c;
    const openAssistance = db.get("SELECT COUNT(*) AS c FROM assistance_requests WHERE restaurant_id = ? AND status = 'open'", rid).c;
    const openKots = db.get("SELECT COUNT(*) AS c FROM kot_tickets k JOIN orders o ON o.id = k.order_id WHERE k.restaurant_id = ? AND k.status IN ('preparing','ready') AND o.status NOT IN ('settled','void','rejected')", rid).c;
    const todayBills = db.get("SELECT COUNT(*) AS c, COALESCE(SUM(total_paise),0) AS s FROM bills WHERE restaurant_id = ? AND paid_at >= ?", rid, dayStart);
    const todayOrders = db.get("SELECT COUNT(*) AS c FROM orders WHERE restaurant_id = ? AND created_at >= ?", rid, dayStart);
    const ent = computeEntitlements(db, rid, nowIso, { detail: false });
    const sub = db.get('SELECT plan_code, status, price_status, current_period_end, paid_through, billing_cycle_months FROM subscriptions WHERE restaurant_id = ?', rid);
    ctx.ok({
      counts: {
        open_visits: openVisits, pending_takeaway: pendingTakeaway, open_assistance: openAssistance, open_kots: openKots,
        today_bills: todayBills.c, today_sales_paise: Number(todayBills.s || 0), today_orders: todayOrders.c
      },
      access: { allowed: ent.access_allowed, reason: ent.access_reason, plan_code: ent.plan_code },
      subscription: sub,
      now: nowIso
    });
  }, { auth: 'staff', roles: ALL });

  // ---------- Menu management ----------
  r.get('/api/staff/menu', (ctx) => {
    const { db } = ctx;
    const rid = ctx.user.restaurant_id;
    const categories = db.all('SELECT * FROM menu_categories WHERE restaurant_id = ? ORDER BY sort_order ASC, name ASC', rid);
    const items = db.all('SELECT * FROM menu_items WHERE restaurant_id = ? ORDER BY sort_order ASC, name ASC', rid);
    ctx.ok({
      categories,
      items: items.map((i) => ({ ...i, available: Boolean(i.available), sold_out: Boolean(i.sold_out) })),
      limits: { menu_items: planLimit(db, rid, ctx.nowIso, 'menu_items') }
    });
  }, { auth: 'staff', roles: SERVICE });

  r.post('/api/staff/menu/categories', (ctx) => {
    const { db, body, nowIso } = ctx;
    const rid = ctx.user.restaurant_id;
    const name = requireString(body.name, 'Category name', { max: 80 });
    const description = optionalString(body.description, 'Description', { max: 300 });
    const sortOrder = body.sort_order === undefined ? 0 : toInt(body.sort_order, 'Sort order', { min: 0, max: 10000 });
    const id = newId('cat_');
    db.run('INSERT INTO menu_categories (id, restaurant_id, name, description, sort_order, active, created_at) VALUES (?, ?, ?, ?, ?, 1, ?)', id, rid, name, description, sortOrder, nowIso);
    staffAudit(ctx, { action: 'menu.category_created', resourceType: 'menu_category', resourceId: id, newValue: { name } });
    ctx.ok({ category: db.get('SELECT * FROM menu_categories WHERE id = ?', id) }, 201);
  }, { auth: 'staff', roles: MANAGE });

  r.put('/api/staff/menu/categories/:id', (ctx) => {
    const { db, params, body, nowIso } = ctx;
    const rid = ctx.user.restaurant_id;
    const cat = db.get('SELECT * FROM menu_categories WHERE id = ? AND restaurant_id = ?', params.id, rid);
    if (!cat) throw notFound('Category not found');
    const name = body.name === undefined ? cat.name : requireString(body.name, 'Category name', { max: 80 });
    const description = body.description === undefined ? cat.description : optionalString(body.description, 'Description', { max: 300 });
    const sortOrder = body.sort_order === undefined ? cat.sort_order : toInt(body.sort_order, 'Sort order', { min: 0, max: 10000 });
    const active = body.active === undefined ? cat.active : (body.active ? 1 : 0);
    db.run('UPDATE menu_categories SET name = ?, description = ?, sort_order = ?, active = ? WHERE id = ?', name, description, sortOrder, active, cat.id);
    staffAudit(ctx, { action: 'menu.category_updated', resourceType: 'menu_category', resourceId: cat.id, oldValue: cat, newValue: { name, active } });
    ctx.ok({ category: db.get('SELECT * FROM menu_categories WHERE id = ?', cat.id) });
  }, { auth: 'staff', roles: MANAGE });

  r.del('/api/staff/menu/categories/:id', (ctx) => {
    const { db, params, nowIso } = ctx;
    const rid = ctx.user.restaurant_id;
    const cat = db.get('SELECT * FROM menu_categories WHERE id = ? AND restaurant_id = ?', params.id, rid);
    if (!cat) throw notFound('Category not found');
    const count = db.get('SELECT COUNT(*) AS c FROM menu_items WHERE category_id = ?', cat.id).c;
    if (count > 0) throw conflict('category_not_empty', 'Move or delete the items in this category first');
    db.run('DELETE FROM menu_categories WHERE id = ?', cat.id);
    staffAudit(ctx, { action: 'menu.category_deleted', resourceType: 'menu_category', resourceId: cat.id, oldValue: { name: cat.name } });
    ctx.ok({ deleted: true });
  }, { auth: 'staff', roles: MANAGE });

  r.post('/api/staff/menu/items', (ctx) => {
    const { db, body, nowIso } = ctx;
    const rid = ctx.user.restaurant_id;
    const categoryId = requireString(body.category_id, 'Category', { max: 80 });
    const cat = db.get('SELECT * FROM menu_categories WHERE id = ? AND restaurant_id = ?', categoryId, rid);
    if (!cat) throw bad('Category not found in this restaurant');
    const limit = planLimit(db, rid, nowIso, 'menu_items');
    const current = db.get('SELECT COUNT(*) AS c FROM menu_items WHERE restaurant_id = ?', rid).c;
    if (limit > 0 && current >= limit) throw conflict('plan_limit_reached', `Your plan allows ${limit} menu items. Remove an item or upgrade to add more.`, { limit, current });
    const name = requireString(body.name, 'Item name', { max: 120 });
    const description = optionalString(body.description, 'Description', { max: 500 });
    const pricePaise = toPaise(body.price_paise, 'Price');
    const diet = body.diet === undefined ? 'none' : oneOf(body.diet, 'Diet', ['veg', 'non_veg', 'egg', 'none']);
    const gstRateBps = body.gst_rate_bps === undefined || body.gst_rate_bps === null || body.gst_rate_bps === '' ? null : toInt(body.gst_rate_bps, 'GST rate (basis points)', { min: 0, max: 5000 });
    const sortOrder = body.sort_order === undefined ? 0 : toInt(body.sort_order, 'Sort order', { min: 0, max: 10000 });
    const imageUrl = optionalString(body.image_url, 'Image URL', { max: 500 });
    const id = newId('mit_');
    db.run('INSERT INTO menu_items (id, restaurant_id, category_id, name, description, price_paise, diet, available, sold_out, image_url, sort_order, gst_rate_bps, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, 1, 0, ?, ?, ?, ?, ?)',
      id, rid, cat.id, name, description, pricePaise, diet, imageUrl, sortOrder, gstRateBps, nowIso, nowIso);
    staffAudit(ctx, { action: 'menu.item_created', resourceType: 'menu_item', resourceId: id, newValue: { name, price_paise: pricePaise, category_id: cat.id } });
    ctx.ok({ item: db.get('SELECT * FROM menu_items WHERE id = ?', id) }, 201);
  }, { auth: 'staff', roles: MANAGE });

  r.put('/api/staff/menu/items/:id', (ctx) => {
    const { db, params, body, nowIso } = ctx;
    const rid = ctx.user.restaurant_id;
    const item = db.get('SELECT * FROM menu_items WHERE id = ? AND restaurant_id = ?', params.id, rid);
    if (!item) throw notFound('Menu item not found');
    let categoryId = item.category_id;
    if (body.category_id !== undefined) {
      const cat = db.get('SELECT id FROM menu_categories WHERE id = ? AND restaurant_id = ?', body.category_id, rid);
      if (!cat) throw bad('Category not found in this restaurant');
      categoryId = cat.id;
    }
    const name = body.name === undefined ? item.name : requireString(body.name, 'Item name', { max: 120 });
    const description = body.description === undefined ? item.description : optionalString(body.description, 'Description', { max: 500 });
    const pricePaise = body.price_paise === undefined ? item.price_paise : toPaise(body.price_paise, 'Price');
    const diet = body.diet === undefined ? item.diet : oneOf(body.diet, 'Diet', ['veg', 'non_veg', 'egg', 'none']);
    const gstRateBps = body.gst_rate_bps === undefined ? item.gst_rate_bps : (body.gst_rate_bps === null || body.gst_rate_bps === '' ? null : toInt(body.gst_rate_bps, 'GST rate (basis points)', { min: 0, max: 5000 }));
    const sortOrder = body.sort_order === undefined ? item.sort_order : toInt(body.sort_order, 'Sort order', { min: 0, max: 10000 });
    const imageUrl = body.image_url === undefined ? item.image_url : optionalString(body.image_url, 'Image URL', { max: 500 });
    db.run('UPDATE menu_items SET category_id = ?, name = ?, description = ?, price_paise = ?, diet = ?, gst_rate_bps = ?, sort_order = ?, image_url = ?, updated_at = ? WHERE id = ?',
      categoryId, name, description, pricePaise, diet, gstRateBps, sortOrder, imageUrl, nowIso, item.id);
    staffAudit(ctx, { action: 'menu.item_updated', resourceType: 'menu_item', resourceId: item.id, oldValue: { name: item.name, price_paise: item.price_paise }, newValue: { name, price_paise: pricePaise } });
    ctx.ok({ item: db.get('SELECT * FROM menu_items WHERE id = ?', item.id) });
  }, { auth: 'staff', roles: MANAGE });

  r.del('/api/staff/menu/items/:id', (ctx) => {
    const { db, params } = ctx;
    const rid = ctx.user.restaurant_id;
    const item = db.get('SELECT * FROM menu_items WHERE id = ? AND restaurant_id = ?', params.id, rid);
    if (!item) throw notFound('Menu item not found');
    db.run('DELETE FROM recipes WHERE restaurant_id = ? AND menu_item_id = ?', rid, item.id);
    db.run('DELETE FROM menu_items WHERE id = ?', item.id);
    staffAudit(ctx, { action: 'menu.item_deleted', resourceType: 'menu_item', resourceId: item.id, oldValue: { name: item.name, price_paise: item.price_paise } });
    ctx.ok({ deleted: true });
  }, { auth: 'staff', roles: MANAGE });

  r.patch('/api/staff/menu/items/:id/availability', (ctx) => {
    const { db, params, body, nowIso } = ctx;
    const rid = ctx.user.restaurant_id;
    const item = db.get('SELECT * FROM menu_items WHERE id = ? AND restaurant_id = ?', params.id, rid);
    if (!item) throw notFound('Menu item not found');
    const available = body.available === undefined ? item.available : (body.available ? 1 : 0);
    const soldOut = body.sold_out === undefined ? item.sold_out : (body.sold_out ? 1 : 0);
    db.run('UPDATE menu_items SET available = ?, sold_out = ?, updated_at = ? WHERE id = ?', available, soldOut, nowIso, item.id);
    staffAudit(ctx, { action: 'menu.item_availability', resourceType: 'menu_item', resourceId: item.id, newValue: { available: Boolean(available), sold_out: Boolean(soldOut) } });
    ctx.ok({ item: db.get('SELECT * FROM menu_items WHERE id = ?', item.id) });
  }, { auth: 'staff', roles: SERVICE });

  // ---------- Floors, areas, tables & QR ----------
  r.get('/api/staff/tables', (ctx) => {
    const { db } = ctx;
    const rid = ctx.user.restaurant_id;
    assertFeature(db, rid, 'table_management', ctx.nowIso);
    const restaurant = restaurantRow(db, rid);
    const floors = db.all('SELECT * FROM floors WHERE restaurant_id = ? ORDER BY sort_order ASC, name ASC', rid);
    const areas = db.all('SELECT * FROM areas WHERE restaurant_id = ? ORDER BY sort_order ASC, name ASC', rid);
    const tables = db.all('SELECT * FROM dining_tables WHERE restaurant_id = ? ORDER BY sort_order ASC, label ASC', rid);
    const openVisits = db.all("SELECT id, table_id FROM order_visits WHERE restaurant_id = ? AND status = 'open' AND table_id IS NOT NULL", rid);
    const openByTable = new Map(openVisits.map((v) => [v.table_id, v.id]));
    ctx.ok({
      floors, areas,
      tables: tables.map((t) => ({
        ...t, active: Boolean(t.active), open_visit_id: openByTable.get(t.id) || null,
        qr_path: `/r/${restaurant.slug}/t/${t.qr_token}`
      })),
      limits: { floors: planLimit(db, rid, ctx.nowIso, 'floors'), areas: planLimit(db, rid, ctx.nowIso, 'areas'), tables: planLimit(db, rid, ctx.nowIso, 'tables') },
      feature_enabled: isEnabled(db, rid, 'qr_menu', ctx.nowIso)
    });
  }, { auth: 'staff', roles: SERVICE });

  r.post('/api/staff/floors', (ctx) => {
    const { db, body, nowIso } = ctx;
    const rid = ctx.user.restaurant_id;
    assertFeature(db, rid, 'table_management', nowIso);
    const limit = planLimit(db, rid, nowIso, 'floors');
    const count = db.get('SELECT COUNT(*) AS c FROM floors WHERE restaurant_id = ?', rid).c;
    if (count >= limit) throw conflict('plan_limit_reached', `Your plan allows ${limit} floor(s).`, { limit });
    const name = requireString(body.name, 'Floor name', { max: 80 });
    const outlet = db.get('SELECT id FROM outlets WHERE restaurant_id = ? ORDER BY is_default DESC LIMIT 1', rid);
    const id = newId('flr_');
    db.run('INSERT INTO floors (id, restaurant_id, outlet_id, name, sort_order, created_at) VALUES (?, ?, ?, ?, ?, ?)', id, rid, outlet?.id || null, name, count, nowIso);
    staffAudit(ctx, { action: 'floor.created', resourceType: 'floor', resourceId: id, newValue: { name } });
    ctx.ok({ floor: db.get('SELECT * FROM floors WHERE id = ?', id) }, 201);
  }, { auth: 'staff', roles: MANAGE });

  r.del('/api/staff/floors/:id', (ctx) => {
    const { db, params, nowIso } = ctx;
    const rid = ctx.user.restaurant_id;
    const floor = db.get('SELECT * FROM floors WHERE id = ? AND restaurant_id = ?', params.id, rid);
    if (!floor) throw notFound('Floor not found');
    const areasCount = db.get('SELECT COUNT(*) AS c FROM areas WHERE floor_id = ?', floor.id).c;
    if (areasCount > 0) throw conflict('floor_not_empty', 'Delete the areas on this floor first');
    db.run('DELETE FROM floors WHERE id = ?', floor.id);
    staffAudit(ctx, { action: 'floor.deleted', resourceType: 'floor', resourceId: floor.id, oldValue: { name: floor.name } });
    ctx.ok({ deleted: true });
  }, { auth: 'staff', roles: MANAGE });

  r.post('/api/staff/areas', (ctx) => {
    const { db, body, nowIso } = ctx;
    const rid = ctx.user.restaurant_id;
    assertFeature(db, rid, 'table_management', nowIso);
    const limit = planLimit(db, rid, nowIso, 'areas');
    const count = db.get('SELECT COUNT(*) AS c FROM areas WHERE restaurant_id = ?', rid).c;
    if (count >= limit) throw conflict('plan_limit_reached', `Your plan allows ${limit} areas.`, { limit });
    const floorId = requireString(body.floor_id, 'Floor', { max: 80 });
    const floor = db.get('SELECT * FROM floors WHERE id = ? AND restaurant_id = ?', floorId, rid);
    if (!floor) throw bad('Floor not found in this restaurant');
    const name = requireString(body.name, 'Area name', { max: 80 });
    const id = newId('ara_');
    db.run('INSERT INTO areas (id, restaurant_id, floor_id, name, sort_order, created_at) VALUES (?, ?, ?, ?, ?, ?)', id, rid, floor.id, name, count, nowIso);
    staffAudit(ctx, { action: 'area.created', resourceType: 'area', resourceId: id, newValue: { name, floor_id: floor.id } });
    ctx.ok({ area: db.get('SELECT * FROM areas WHERE id = ?', id) }, 201);
  }, { auth: 'staff', roles: MANAGE });

  r.del('/api/staff/areas/:id', (ctx) => {
    const { db, params } = ctx;
    const rid = ctx.user.restaurant_id;
    const area = db.get('SELECT * FROM areas WHERE id = ? AND restaurant_id = ?', params.id, rid);
    if (!area) throw notFound('Area not found');
    const tablesCount = db.get('SELECT COUNT(*) AS c FROM dining_tables WHERE area_id = ?', area.id).c;
    if (tablesCount > 0) throw conflict('area_not_empty', 'Move or delete the tables in this area first');
    db.run('DELETE FROM areas WHERE id = ?', area.id);
    staffAudit(ctx, { action: 'area.deleted', resourceType: 'area', resourceId: area.id, oldValue: { name: area.name } });
    ctx.ok({ deleted: true });
  }, { auth: 'staff', roles: MANAGE });

  r.post('/api/staff/tables', (ctx) => {
    const { db, body, nowIso } = ctx;
    const rid = ctx.user.restaurant_id;
    assertFeature(db, rid, 'table_management', nowIso);
    const limit = planLimit(db, rid, nowIso, 'tables');
    const count = db.get('SELECT COUNT(*) AS c FROM dining_tables WHERE restaurant_id = ?', rid).c;
    if (limit > 0 && count >= limit) throw conflict('plan_limit_reached', `Your plan allows ${limit} tables.`, { limit });
    const areaId = requireString(body.area_id, 'Area', { max: 80 });
    const area = db.get('SELECT * FROM areas WHERE id = ? AND restaurant_id = ?', areaId, rid);
    if (!area) throw bad('Area not found in this restaurant');
    const label = requireString(body.label, 'Table label', { max: 40 });
    const dup = db.get('SELECT id FROM dining_tables WHERE restaurant_id = ? AND lower(label) = lower(?)', rid, label);
    if (dup) throw conflict('table_exists', 'A table with this label already exists');
    const capacity = body.capacity === undefined ? 4 : toInt(body.capacity, 'Capacity', { min: 1, max: 100 });
    const id = newId('tbl_');
    const qrToken = randomToken(12).replace(/[^a-zA-Z0-9]/g, '').slice(0, 16) + randomToken(4).replace(/[^a-zA-Z0-9]/g, '').slice(0, 8);
    db.run('INSERT INTO dining_tables (id, restaurant_id, area_id, label, capacity, qr_token, active, sort_order, created_at) VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)', id, rid, area.id, label, capacity, qrToken, count, nowIso);
    const restaurant = restaurantRow(db, rid);
    staffAudit(ctx, { action: 'table.created', resourceType: 'table', resourceId: id, newValue: { label, area_id: area.id } });
    ctx.ok({ table: db.get('SELECT * FROM dining_tables WHERE id = ?', id), qr_path: `/r/${restaurant.slug}/t/${qrToken}` }, 201);
  }, { auth: 'staff', roles: MANAGE });

  r.put('/api/staff/tables/:id', (ctx) => {
    const { db, params, body, nowIso } = ctx;
    const rid = ctx.user.restaurant_id;
    const table = db.get('SELECT * FROM dining_tables WHERE id = ? AND restaurant_id = ?', params.id, rid);
    if (!table) throw notFound('Table not found');
    let areaId = table.area_id;
    if (body.area_id !== undefined && body.area_id !== table.area_id) {
      const area = db.get('SELECT id FROM areas WHERE id = ? AND restaurant_id = ?', body.area_id, rid);
      if (!area) throw bad('Area not found in this restaurant');
      areaId = area.id;
    }
    const label = body.label === undefined ? table.label : requireString(body.label, 'Table label', { max: 40 });
    if (label.toLowerCase() !== table.label.toLowerCase()) {
      const dup = db.get('SELECT id FROM dining_tables WHERE restaurant_id = ? AND lower(label) = lower(?) AND id <> ?', rid, label, table.id);
      if (dup) throw conflict('table_exists', 'A table with this label already exists');
    }
    const capacity = body.capacity === undefined ? table.capacity : toInt(body.capacity, 'Capacity', { min: 1, max: 100 });
    const active = body.active === undefined ? table.active : (body.active ? 1 : 0);
    db.run('UPDATE dining_tables SET area_id = ?, label = ?, capacity = ?, active = ? WHERE id = ?', areaId, label, capacity, active, table.id);
    staffAudit(ctx, { action: 'table.updated', resourceType: 'table', resourceId: table.id, oldValue: { label: table.label, capacity: table.capacity }, newValue: { label, capacity, active: Boolean(active) } });
    ctx.ok({ table: db.get('SELECT * FROM dining_tables WHERE id = ?', table.id) });
  }, { auth: 'staff', roles: MANAGE });

  r.del('/api/staff/tables/:id', (ctx) => {
    const { db, params } = ctx;
    const rid = ctx.user.restaurant_id;
    const table = db.get('SELECT * FROM dining_tables WHERE id = ? AND restaurant_id = ?', params.id, rid);
    if (!table) throw notFound('Table not found');
    const open = db.get("SELECT id FROM order_visits WHERE table_id = ? AND status = 'open'", table.id);
    if (open) throw conflict('table_has_open_visit', 'Close the open visit on this table before deleting it');
    db.run('DELETE FROM dining_tables WHERE id = ?', table.id);
    staffAudit(ctx, { action: 'table.deleted', resourceType: 'table', resourceId: table.id, oldValue: { label: table.label } });
    ctx.ok({ deleted: true });
  }, { auth: 'staff', roles: MANAGE });

  r.post('/api/staff/tables/:id/rotate-qr', (ctx) => {
    const { db, params, body, nowIso } = ctx;
    const rid = ctx.user.restaurant_id;
    const table = db.get('SELECT * FROM dining_tables WHERE id = ? AND restaurant_id = ?', params.id, rid);
    if (!table) throw notFound('Table not found');
    if (body.confirm !== true) throw bad('Confirm the QR rotation. Existing printed QR codes for this table will stop working.');
    const open = db.get("SELECT id FROM order_visits WHERE table_id = ? AND status = 'open'", table.id);
    if (open) throw conflict('table_has_open_visit', 'Close the open visit before rotating this table QR');
    const qrToken = randomToken(18).replace(/[^a-zA-Z0-9]/g, '').slice(0, 24);
    db.run('UPDATE dining_tables SET qr_token = ? WHERE id = ?', qrToken, table.id);
    const restaurant = restaurantRow(db, rid);
    staffAudit(ctx, { action: 'table.qr_rotated', resourceType: 'table', resourceId: table.id, oldValue: { qr_token: table.qr_token.slice(0, 4) + '…' }, newValue: { qr_token: qrToken.slice(0, 4) + '…' } });
    ctx.ok({ table: db.get('SELECT * FROM dining_tables WHERE id = ?', table.id), qr_path: `/r/${restaurant.slug}/t/${qrToken}` });
  }, { auth: 'staff', roles: MANAGE });

  // ---------- Staff management ----------
  r.get('/api/staff/staff', (ctx) => {
    const { db } = ctx;
    const rid = ctx.user.restaurant_id;
    assertFeature(db, rid, 'staff_management', ctx.nowIso);
    const rows = db.all('SELECT id, name, email, phone, role, active, must_change_password, created_at, updated_at FROM users WHERE restaurant_id = ? ORDER BY created_at ASC', rid);
    ctx.ok({ items: rows.map((u) => ({ ...u, active: Boolean(u.active), must_change_password: Boolean(u.must_change_password) })) });
  }, { auth: 'staff', roles: OWNER });

  r.post('/api/staff/staff', (ctx) => {
    const { db, body, nowIso } = ctx;
    const rid = ctx.user.restaurant_id;
    assertFeature(db, rid, 'staff_management', nowIso);
    const name = requireString(body.name, 'Name', { max: 120 });
    const email = requireString(body.email, 'Email', { max: 254 }).toLowerCase();
    if (!isEmail(email)) throw bad('Email address is invalid');
    const phone = optionalString(body.phone, 'Phone', { max: 30 });
    const role = oneOf(body.role, 'Role', ['manager', 'waiter', 'cashier', 'kitchen']);
    const existing = db.get('SELECT id FROM users WHERE email = ?', email);
    if (existing) throw conflict('email_taken', 'A user with this email already exists');
    let password = optionalString(body.password, 'Password', { max: 200 });
    let generated = null;
    if (!password) {
      generated = `Mv-${randomToken(8).replace(/[^a-zA-Z0-9]/g, '').slice(0, 10)}9`;
      password = generated;
    }
    const pwErr = validatePassword(password);
    if (pwErr) throw bad(pwErr);
    const id = newId('usr_');
    db.run('INSERT INTO users (id, restaurant_id, email, name, phone, role, password_hash, active, must_change_password, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)',
      id, rid, email, name, phone, role, hashPassword(password), generated ? 1 : 0, nowIso, nowIso);
    staffAudit(ctx, { action: 'staff.created', resourceType: 'user', resourceId: id, newValue: { email, name, role } });
    const user = db.get('SELECT id, name, email, phone, role, active, must_change_password, created_at FROM users WHERE id = ?', id);
    ctx.ok({ user, temporary_password: generated }, 201);
  }, { auth: 'staff', roles: OWNER });

  r.patch('/api/staff/staff/:id', (ctx) => {
    const { db, params, body, nowIso } = ctx;
    const rid = ctx.user.restaurant_id;
    assertFeature(db, rid, 'staff_management', nowIso);
    const target = db.get('SELECT * FROM users WHERE id = ? AND restaurant_id = ?', params.id, rid);
    if (!target) throw notFound('Staff member not found');
    const name = body.name === undefined ? target.name : requireString(body.name, 'Name', { max: 120 });
    const phone = body.phone === undefined ? target.phone : optionalString(body.phone, 'Phone', { max: 30 });
    let role = target.role;
    if (body.role !== undefined && body.role !== target.role) {
      if (target.role === 'owner') throw conflict('owner_role_locked', 'The restaurant owner role cannot be changed here');
      role = oneOf(body.role, 'Role', ['manager', 'waiter', 'cashier', 'kitchen']);
    }
    let active = target.active;
    if (body.active !== undefined) {
      active = body.active ? 1 : 0;
      if (!active && target.role === 'owner') throw conflict('owner_cannot_be_deactivated', 'The restaurant owner cannot be deactivated');
      if (!active && target.id === ctx.user.id) throw conflict('cannot_deactivate_self', 'You cannot deactivate your own account');
    }
    db.tx(() => {
      db.run('UPDATE users SET name = ?, phone = ?, role = ?, active = ?, updated_at = ? WHERE id = ?', name, phone, role, active, nowIso, target.id);
      if (!active) db.run('UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL', nowIso, target.id);
      staffAudit(ctx, { action: 'staff.updated', resourceType: 'user', resourceId: target.id, oldValue: { name: target.name, role: target.role, active: Boolean(target.active) }, newValue: { name, role, active: Boolean(active) } });
    });
    ctx.ok({ user: db.get('SELECT id, name, email, phone, role, active, must_change_password, created_at FROM users WHERE id = ?', target.id) });
  }, { auth: 'staff', roles: OWNER });

  r.post('/api/staff/staff/:id/reset-password', (ctx) => {
    const { db, params, body, nowIso } = ctx;
    const rid = ctx.user.restaurant_id;
    assertFeature(db, rid, 'staff_management', nowIso);
    const target = db.get('SELECT * FROM users WHERE id = ? AND restaurant_id = ?', params.id, rid);
    if (!target) throw notFound('Staff member not found');
    if (target.id === ctx.user.id) throw conflict('use_change_password', 'Use the change-password screen for your own account');
    const mode = oneOf(body.mode || 'password', 'Reset mode', ['password', 'link']);
    if (mode === 'link') {
      const { token, expiresAt } = createPasswordResetToken(db, target.id, ctx.user.id, nowIso, 30);
      db.run('UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL', nowIso, target.id);
      staffAudit(ctx, { action: 'staff.reset_link_created', resourceType: 'user', resourceId: target.id });
      ctx.ok({ reset_path: `/reset-password?token=${encodeURIComponent(token)}`, expires_at: expiresAt });
    } else {
      let password = optionalString(body.password, 'Password', { max: 200 });
      let generated = null;
      if (!password) {
        generated = `Mv-${randomToken(8).replace(/[^a-zA-Z0-9]/g, '').slice(0, 10)}9`;
        password = generated;
      }
      const pwErr = validatePassword(password);
      if (pwErr) throw bad(pwErr);
      db.tx(() => {
        db.run('UPDATE users SET password_hash = ?, must_change_password = ?, updated_at = ? WHERE id = ?', hashPassword(password), generated ? 1 : 0, nowIso, target.id);
        db.run('UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL', nowIso, target.id);
        staffAudit(ctx, { action: 'staff.password_reset', resourceType: 'user', resourceId: target.id });
      });
      ctx.ok({ temporary_password: generated, must_change_password: Boolean(generated) });
    }
  }, { auth: 'staff', roles: OWNER });

  // ---------- Restaurant settings ----------
  r.get('/api/staff/settings', (ctx) => {
    const settings = getSettings(ctx.db, ctx.user.restaurant_id);
    ctx.ok({ settings: cleanSettings(settings) });
  }, { auth: 'staff', roles: MANAGE });

  r.put('/api/staff/settings', (ctx) => {
    const { db, body, nowIso } = ctx;
    const rid = ctx.user.restaurant_id;
    const current = getSettings(db, rid);
    const expectedVersion = body.expected_version === undefined ? current.version : toInt(body.expected_version, 'Version', { min: 0, max: 1e9 });
    const has = (k) => body[k] !== undefined;
    const next = { ...current };
    if (has('tax_enabled')) next.tax_enabled = Boolean(body.tax_enabled);
    if (has('tax_mode')) next.tax_mode = oneOf(body.tax_mode, 'Tax mode', ['added', 'included']);
    for (const k of ['cgst_bps', 'sgst_bps', 'igst_bps']) if (has(k)) next[k] = toInt(body[k], k, { min: 0, max: 5000 });
    if (next.cgst_bps + next.sgst_bps + next.igst_bps > 5000) throw bad('Combined tax rate cannot exceed 50% (5000 basis points)');
    if (has('service_charge_bps')) next.service_charge_bps = toInt(body.service_charge_bps, 'Service charge', { min: 0, max: 2000 });
    if (has('receipt_header')) next.receipt_header = optionalString(body.receipt_header, 'Receipt header', { max: 200 }) || '';
    if (has('receipt_footer')) next.receipt_footer = optionalString(body.receipt_footer, 'Receipt footer', { max: 200 }) || '';
    if (has('timezone')) next.timezone = requireString(body.timezone, 'Timezone', { max: 64 });
    if (has('hours')) next.hours = optionalString(body.hours, 'Hours', { max: 120 }) || '';
    if (has('auto_accept_qr_orders')) next.auto_accept_qr_orders = Boolean(body.auto_accept_qr_orders);
    if (has('pickup_payment_before_confirm')) next.pickup_payment_before_confirm = Boolean(body.pickup_payment_before_confirm);
    if (has('loyalty_points_per_100_paise')) {
      assertFeature(db, rid, 'crm_loyalty', nowIso);
      next.loyalty_points_per_100_paise = toInt(body.loyalty_points_per_100_paise, 'Loyalty points per ₹100', { min: 0, max: 1000 });
    }
    if (has('loyalty_point_value_paise')) {
      assertFeature(db, rid, 'crm_loyalty', nowIso);
      next.loyalty_point_value_paise = toInt(body.loyalty_point_value_paise, 'Loyalty point value', { min: 0, max: 100000 });
    }
    if (has('gps_guard_enabled') || has('gps_lat') || has('gps_lng') || has('gps_radius_m')) {
      assertFeature(db, rid, 'gps_guard', nowIso);
      if (has('gps_guard_enabled')) next.gps_guard_enabled = Boolean(body.gps_guard_enabled);
      if (has('gps_lat')) next.gps_lat = body.gps_lat === null || body.gps_lat === '' ? null : (() => { const v = Number(body.gps_lat); if (!Number.isFinite(v) || v < -90 || v > 90) throw bad('Latitude must be between -90 and 90'); return v; })();
      if (has('gps_lng')) next.gps_lng = body.gps_lng === null || body.gps_lng === '' ? null : (() => { const v = Number(body.gps_lng); if (!Number.isFinite(v) || v < -180 || v > 180) throw bad('Longitude must be between -180 and 180'); return v; })();
      if (has('gps_radius_m')) next.gps_radius_m = toInt(body.gps_radius_m, 'GPS radius (metres)', { min: 10, max: 10000 });
    }
    if (next.gps_guard_enabled && (next.gps_lat === null || next.gps_lng === null)) throw bad('Set the restaurant latitude and longitude before enabling GPS Guard');
    if (body.clear_manager_pin === true) next.manager_pin_hash = null;
    else if (body.manager_pin !== undefined && body.manager_pin !== null && body.manager_pin !== '') {
      const pin = String(body.manager_pin);
      if (!/^\d{4,6}$/.test(pin)) throw bad('Manager PIN must be 4 to 6 digits');
      next.manager_pin_hash = hashPassword(pin);
    }
    const { version: _v, ...toSave } = next;
    const saved = saveSettings(db, rid, toSave, ctx.user.id, nowIso, expectedVersion);
    staffAudit(ctx, { action: 'settings.updated', resourceType: 'settings', resourceId: rid, oldValue: { tax_enabled: current.tax_enabled, cgst_bps: current.cgst_bps, sgst_bps: current.sgst_bps }, newValue: { tax_enabled: saved.tax_enabled, cgst_bps: saved.cgst_bps, sgst_bps: saved.sgst_bps, manager_pin_changed: body.manager_pin !== undefined || body.clear_manager_pin === true } });
    ctx.ok({ settings: cleanSettings(saved) });
  }, { auth: 'staff', roles: OWNER });

  // ---------- Notifications (announcements) ----------
  r.get('/api/staff/notifications', (ctx) => {
    const { db, nowIso } = ctx;
    const rid = ctx.user.restaurant_id;
    const rows = db.all(
      `SELECT a.id, a.title, a.body, a.publish_at, a.expires_at, a.created_at, ar.read_at
       FROM announcements a
       LEFT JOIN announcement_reads ar ON ar.announcement_id = a.id AND ar.restaurant_id = ?
       WHERE a.status = 'published' AND (a.publish_at IS NULL OR a.publish_at <= ?) AND (a.expires_at IS NULL OR a.expires_at > ?)
         AND (a.audience = 'all' OR EXISTS (SELECT 1 FROM announcement_targets t WHERE t.announcement_id = a.id AND t.restaurant_id = ?))
       ORDER BY COALESCE(a.publish_at, a.created_at) DESC LIMIT 50`,
      rid, nowIso, nowIso, rid
    );
    ctx.ok({ items: rows.map((a) => ({ ...a, read: Boolean(a.read_at) })) });
  }, { auth: 'staff', roles: ALL });

  r.post('/api/staff/notifications/:id/read', (ctx) => {
    const { db, params, nowIso } = ctx;
    const rid = ctx.user.restaurant_id;
    const a = db.get("SELECT id FROM announcements WHERE id = ? AND status = 'published'", params.id);
    if (!a) throw notFound('Notification not found');
    const target = db.get('SELECT 1 AS x FROM announcement_targets WHERE announcement_id = ? AND restaurant_id = ?', a.id, rid);
    const full = db.get('SELECT audience FROM announcements WHERE id = ?', a.id);
    if (full.audience !== 'all' && !target) throw notFound('Notification not found');
    db.run('INSERT OR IGNORE INTO announcement_reads (announcement_id, restaurant_id, read_at) VALUES (?, ?, ?)', a.id, rid, nowIso);
    ctx.ok({ read: true });
  }, { auth: 'staff', roles: ALL });

  // ---------- Support ----------
  r.get('/api/staff/support', (ctx) => {
    const rows = ctx.db.all('SELECT id, subject, priority, status, created_at, updated_at FROM support_tickets WHERE restaurant_id = ? ORDER BY updated_at DESC LIMIT 100', ctx.user.restaurant_id);
    ctx.ok({ items: rows });
  }, { auth: 'staff', roles: ALL });

  r.post('/api/staff/support', (ctx) => {
    const { db, body, nowIso } = ctx;
    const rid = ctx.user.restaurant_id;
    const subject = requireString(body.subject, 'Subject', { max: 160 });
    const description = requireString(body.description, 'Description', { max: 4000 });
    const priority = body.priority === undefined ? 'normal' : oneOf(body.priority, 'Priority', ['low', 'normal', 'high']);
    const id = newId('tkt_');
    db.tx(() => {
      db.run('INSERT INTO support_tickets (id, restaurant_id, subject, description, priority, status, created_by_type, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
        id, rid, subject, description, priority, 'open', 'restaurant', ctx.user.id, nowIso, nowIso);
      db.run('INSERT INTO support_messages (id, ticket_id, author_side, author_id, body, internal, created_at) VALUES (?, ?, ?, ?, ?, 0, ?)',
        newId('tmsg_'), id, 'restaurant', ctx.user.id, description, nowIso);
      staffAudit(ctx, { action: 'support.created', resourceType: 'support_ticket', resourceId: id, newValue: { subject, priority } });
    });
    ctx.ok({ ticket: db.get('SELECT * FROM support_tickets WHERE id = ?', id) }, 201);
  }, { auth: 'staff', roles: ALL });

  r.get('/api/staff/support/:id', (ctx) => {
    const { db, params } = ctx;
    const t = db.get('SELECT * FROM support_tickets WHERE id = ? AND restaurant_id = ?', params.id, ctx.user.restaurant_id);
    if (!t) throw notFound('Ticket not found');
    const messages = db.all('SELECT id, author_side, author_id, body, created_at FROM support_messages WHERE ticket_id = ? AND internal = 0 ORDER BY created_at ASC', t.id);
    ctx.ok({ ticket: t, messages });
  }, { auth: 'staff', roles: ALL });

  r.post('/api/staff/support/:id/messages', (ctx) => {
    const { db, params, body, nowIso } = ctx;
    const t = db.get('SELECT * FROM support_tickets WHERE id = ? AND restaurant_id = ?', params.id, ctx.user.restaurant_id);
    if (!t) throw notFound('Ticket not found');
    if (t.status === 'closed') throw conflict('ticket_closed', 'This ticket is closed. Open a new ticket if you still need help.');
    const text = requireString(body.body, 'Message', { max: 4000 });
    const id = newId('tmsg_');
    db.tx(() => {
      db.run('INSERT INTO support_messages (id, ticket_id, author_side, author_id, body, internal, created_at) VALUES (?, ?, ?, ?, ?, 0, ?)', id, t.id, 'restaurant', ctx.user.id, text, nowIso);
      db.run('UPDATE support_tickets SET status = ?, updated_at = ? WHERE id = ?', t.status === 'resolved' ? 'open' : t.status, nowIso, t.id);
    });
    ctx.ok({ message: db.get('SELECT id, author_side, author_id, body, created_at FROM support_messages WHERE id = ?', id) }, 201);
  }, { auth: 'staff', roles: ALL });
}

export function activeNotices(db, rid, nowIso) {
  const rows = db.all(
    `SELECT id, title, message, target, target_restaurant_id, starts_at, ends_at FROM maintenance_notices
     WHERE status IN ('active','scheduled') AND (starts_at IS NULL OR starts_at <= ?) AND (ends_at IS NULL OR ends_at > ?)
       AND (target = 'all' OR (target = 'restaurant' AND target_restaurant_id = ?))
     ORDER BY created_at DESC LIMIT 10`,
    nowIso, nowIso, rid
  );
  return rows;
}
