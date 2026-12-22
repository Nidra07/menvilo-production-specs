import { newId, randomToken, sha256, bad, conflict, notFound, toInt, addDays } from './util.js';
import { getSettings, audit } from './db.js';
import { isEnabled, planLimitsFor } from './entitlements.js';

export const ACTIVE_ORDER_STATUSES = ['pending', 'confirmed', 'accepted', 'preparing', 'ready', 'served'];
export const KOT_ELIGIBLE_STATUSES = ['accepted', 'preparing', 'ready', 'served'];

export function priceOrderItems(db, restaurantId, items) {
  if (!Array.isArray(items) || items.length === 0) throw bad('At least one item is required');
  if (items.length > 100) throw bad('Too many items in one order');
  const lines = [];
  let subtotal = 0;
  for (const raw of items) {
    if (!raw || typeof raw !== 'object') throw bad('Invalid item');
    const itemId = typeof raw.item_id === 'string' ? raw.item_id : null;
    if (!itemId) throw bad('Each item needs an item_id');
    const qty = toInt(raw.qty === undefined ? 1 : raw.qty, 'Quantity', { min: 1, max: 99 });
    const menuItem = db.get('SELECT * FROM menu_items WHERE id = ? AND restaurant_id = ?', itemId, restaurantId);
    if (!menuItem) throw bad('One of the selected items is not available for this restaurant');
    const category = db.get('SELECT active FROM menu_categories WHERE id = ?', menuItem.category_id);
    if (!menuItem.available || menuItem.sold_out || (category && !category.active)) {
      throw conflict('item_unavailable', `"${menuItem.name}" is currently unavailable`);
    }
    const notes = raw.notes === undefined || raw.notes === null || raw.notes === '' ? null : String(raw.notes).slice(0, 200);
    const lineTotal = menuItem.price_paise * qty;
    subtotal += lineTotal;
    lines.push({
      menu_item_id: menuItem.id, name: menuItem.name, price_paise: menuItem.price_paise, qty, notes,
      diet: menuItem.diet, line_total_paise: lineTotal, gst_rate_bps: menuItem.gst_rate_bps
    });
  }
  return { lines, subtotal };
}

export function nextOrderNumber(db, restaurantId) {
  const row = db.get('SELECT COALESCE(MAX(number), 0) AS m FROM orders WHERE restaurant_id = ?', restaurantId);
  return Number(row.m) + 1;
}

export function nextSequence(db, table, restaurantId, column = 'number') {
  const row = db.get(`SELECT COALESCE(MAX(CAST(${column} AS INTEGER)), 0) AS m FROM ${table} WHERE restaurant_id = ?`, restaurantId);
  return Number(row.m) + 1;
}

export function createVisit(db, { restaurantId, type, table = null, customerName = null, customerPhone = null, nowIso }) {
  const id = newId('vis_');
  const secret = randomToken(18);
  const shareToken = randomToken(18);
  db.run(
    `INSERT INTO order_visits (id, restaurant_id, type, table_id, table_label, customer_name, customer_phone, status, secret_hash, share_token, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'open', ?, ?, ?)`,
    id, restaurantId, type, table?.id || null, table?.label || null, customerName, customerPhone, sha256(secret), shareToken, nowIso
  );
  return { visit: db.get('SELECT * FROM order_visits WHERE id = ?', id), secret, shareToken };
}

export function getOrCreateTableVisit(db, { restaurantId, table, customerName, customerPhone, nowIso }) {
  const existing = db.get("SELECT * FROM order_visits WHERE restaurant_id = ? AND table_id = ? AND status = 'open'", restaurantId, table.id);
  if (existing) return { visit: existing, secret: null, created: false };
  const created = createVisit(db, { restaurantId, type: 'dine_in', table, customerName, customerPhone, nowIso });
  return { ...created, created: true };
}

export function computeBillTotals(db, restaurantId, lines, discountPaise, settings) {
  const subtotal = lines.reduce((s, l) => s + l.line_total_paise, 0);
  if (!Number.isInteger(discountPaise) || discountPaise < 0) throw bad('Discount must be a non-negative integer (paise)');
  if (discountPaise > subtotal) throw bad('Discount cannot exceed the order subtotal');
  let tax = 0;
  if (settings.tax_enabled) {
    const mode = settings.tax_mode === 'included' ? 'included' : 'added';
    const defaultRate = settings.igst_bps > 0 ? settings.igst_bps : ((settings.cgst_bps || 0) + (settings.sgst_bps || 0));
    const factor = subtotal > 0 ? (subtotal - discountPaise) / subtotal : 1;
    for (const l of lines) {
      const rate = l.gst_rate_bps === null || l.gst_rate_bps === undefined ? defaultRate : l.gst_rate_bps;
      if (!rate) continue;
      const net = l.line_total_paise * factor;
      if (mode === 'included') tax += Math.round((net * rate) / (10000 + rate));
      else tax += Math.round((net * rate) / 10000);
    }
  }
  const total = settings.tax_enabled && settings.tax_mode === 'included'
    ? subtotal - discountPaise
    : subtotal - discountPaise + tax;
  return { subtotal_paise: subtotal, discount_paise: discountPaise, tax_paise: tax, total_paise: Math.max(0, total) };
}

export function createKotIfEntitled(db, order, nowIso, settings) {
  if (!isEnabled(db, order.restaurant_id, 'kot_kds', nowIso)) return null;
  if (order.status === 'pending' || order.status === 'rejected' || order.status === 'void') return null;
  if (db.get('SELECT id FROM kot_tickets WHERE order_id = ?', order.id)) return db.get('SELECT * FROM kot_tickets WHERE order_id = ?', order.id);
  const seq = nextSequence(db, 'kot_tickets', order.restaurant_id, 'sequence');
  const etaMinutes = Number(settings.prep_eta_minutes) > 0 ? Number(settings.prep_eta_minutes) : 15;
  const etaAt = order.eta_at || new Date(new Date(nowIso).getTime() + etaMinutes * 60000).toISOString();
  const id = newId('kot_');
  const token = `K-${String(seq).padStart(3, '0')}`;
  db.run(
    `INSERT INTO kot_tickets (id, restaurant_id, order_id, visit_id, token, sequence, status, station, eta_at, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, 'preparing', 'kitchen', ?, ?, ?)`,
    id, order.restaurant_id, order.id, order.visit_id, token, seq, etaAt, nowIso, nowIso
  );
  if (!order.eta_at) db.run('UPDATE orders SET eta_at = ?, updated_at = ? WHERE id = ?', etaAt, nowIso, order.id);
  return db.get('SELECT * FROM kot_tickets WHERE id = ?', id);
}

export function deductInventoryForOrder(db, orderId, nowIso, actorId = null) {
  const order = db.get('SELECT * FROM orders WHERE id = ?', orderId);
  if (!order) return 0;
  if (!isEnabled(db, order.restaurant_id, 'inventory', nowIso)) return 0;
  const already = db.get("SELECT id FROM inventory_movements WHERE ref_type = 'order' AND ref_id = ? AND reason = 'order_consumption' LIMIT 1", orderId);
  if (already) return 0;
  const lines = db.all('SELECT * FROM order_items WHERE order_id = ?', orderId);
  let moved = 0;
  for (const line of lines) {
    if (!line.menu_item_id) continue;
    const recipes = db.all('SELECT * FROM recipes WHERE restaurant_id = ? AND menu_item_id = ?', order.restaurant_id, line.menu_item_id);
    for (const rec of recipes) {
      const delta = -(rec.qty_milli * line.qty);
      if (delta === 0) continue;
      db.run('UPDATE inventory_items SET stock_milli = stock_milli + ? WHERE id = ? AND restaurant_id = ?', delta, rec.inventory_item_id, order.restaurant_id);
      db.run("INSERT INTO inventory_movements (id, restaurant_id, item_id, delta_milli, reason, ref_type, ref_id, created_by, created_at) VALUES (?, ?, ?, ?, 'order_consumption', 'order', ?, ?, ?)",
        newId('imv_'), order.restaurant_id, rec.inventory_item_id, delta, orderId, actorId, nowIso);
      moved += 1;
    }
  }
  return moved;
}

export function restoreInventoryForOrder(db, orderId, nowIso, actorId = null) {
  const order = db.get('SELECT * FROM orders WHERE id = ?', orderId);
  if (!order) return 0;
  const already = db.get("SELECT id FROM inventory_movements WHERE ref_type = 'order' AND ref_id = ? AND reason = 'order_void_restore' LIMIT 1", orderId);
  if (already) return 0;
  const moves = db.all("SELECT * FROM inventory_movements WHERE ref_type = 'order' AND ref_id = ? AND reason = 'order_consumption'", orderId);
  let restored = 0;
  for (const m of moves) {
    if (!m.delta_milli || m.delta_milli >= 0) continue;
    const delta = -m.delta_milli;
    db.run('UPDATE inventory_items SET stock_milli = stock_milli + ? WHERE id = ? AND restaurant_id = ?', delta, m.item_id, order.restaurant_id);
    db.run("INSERT INTO inventory_movements (id, restaurant_id, item_id, delta_milli, reason, ref_type, ref_id, created_by, created_at) VALUES (?, ?, ?, ?, 'order_void_restore', 'order', ?, ?, ?)",
      newId('imv_'), order.restaurant_id, m.item_id, delta, orderId, actorId, nowIso);
    restored += 1;
  }
  return restored;
}

export function acceptOrder(db, order, nowIso, { actorId = null, settings = null } = {}) {
  const s = settings || getSettings(db, order.restaurant_id);
  const updatedStatus = ['pending', 'confirmed'].includes(order.status) ? 'accepted' : order.status;
  if (updatedStatus === 'accepted') {
    db.run("UPDATE orders SET status = 'accepted', confirmed_at = COALESCE(confirmed_at, ?), accepted_at = COALESCE(accepted_at, ?), updated_at = ? WHERE id = ?", nowIso, nowIso, nowIso, order.id);
  }
  const fresh = db.get('SELECT * FROM orders WHERE id = ?', order.id);
  createKotIfEntitled(db, fresh, nowIso, s);
  deductInventoryForOrder(db, order.id, nowIso, actorId);
  return db.get('SELECT * FROM orders WHERE id = ?', order.id);
}

export function orderWithItems(db, orderId) {
  const order = db.get('SELECT * FROM orders WHERE id = ?', orderId);
  if (!order) return null;
  return {
    ...order,
    items: db.all('SELECT * FROM order_items WHERE order_id = ? ORDER BY created_at ASC, id ASC', orderId),
    kot: db.get('SELECT * FROM kot_tickets WHERE order_id = ?', orderId)
  };
}

export function visitSummary(db, visitId) {
  const visit = db.get('SELECT * FROM order_visits WHERE id = ?', visitId);
  if (!visit) return null;
  const orders = db.all('SELECT * FROM orders WHERE visit_id = ? ORDER BY created_at ASC, id ASC', visitId).map((o) => ({ ...o, items: db.all('SELECT * FROM order_items WHERE order_id = ? ORDER BY created_at ASC', o.id), kot: db.get('SELECT * FROM kot_tickets WHERE order_id = ?', o.id) }));
  const bill = db.get('SELECT * FROM bills WHERE visit_id = ?', visitId);
  const settings = getSettings(db, visit.restaurant_id);
  const active = orders.filter((o) => !['void', 'rejected'].includes(o.status));
  const lines = active.flatMap((o) => o.items);
  const subtotal = lines.reduce((s, l) => s + l.line_total_paise, 0);
  const preview = computeBillTotals(db, visit.restaurant_id, lines, 0, settings);
  return { visit, orders, bill, preview };
}

export function makeOrderPublic(order, visitSecret = null) {
  const base = {
    id: order.id, number: order.number, status: order.status, channel: order.channel, table_label: order.table_label,
    visit_id: order.visit_id, subtotal_paise: order.subtotal_paise, discount_paise: order.discount_paise, tax_paise: order.tax_paise,
    total_paise: order.total_paise, payment_status: order.payment_status, note: order.note, eta_at: order.eta_at,
    created_at: order.created_at, accepted_at: order.accepted_at, ready_at: order.ready_at, served_at: order.served_at,
    settled_at: order.settled_at, void_reason: order.void_reason,
    items: (order.items || []).map((i) => ({ name: i.name, qty: i.qty, price_paise: i.price_paise, line_total_paise: i.line_total_paise, notes: i.notes, diet: i.diet }))
  };
  if (visitSecret) base.visit_secret = visitSecret;
  return base;
}
