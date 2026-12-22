import {
  newId, requireString, optionalString, toInt, toPaise, oneOf, bad, conflict, notFound, addDays, parseJson, sha256
} from '../util.js';
import { audit, getSettings, recordUsage } from '../db.js';
import { verifyManagerPin } from '../auth.js';
import { assertFeature, isEnabled, checkQuota } from '../entitlements.js';
import {
  priceOrderItems, createVisit, getOrCreateTableVisit, computeBillTotals, createKotIfEntitled, acceptOrder,
  orderWithItems, visitSummary, nextOrderNumber, nextSequence, restoreInventoryForOrder, makeOrderPublic
} from '../orders-core.js';
import { receiptHtml } from '../receipt.js';

export const ROLES = {
  OWNER: ['owner'],
  MANAGE: ['owner', 'manager'],
  FRONT: ['owner', 'manager', 'cashier'],
  SERVICE: ['owner', 'manager', 'waiter', 'cashier'],
  KITCHEN: ['owner', 'manager', 'kitchen'],
  REPORT: ['owner', 'manager', 'cashier'],
  ALL: ['owner', 'manager', 'waiter', 'cashier', 'kitchen']
};

export function staffAudit(ctx, params) {
  return audit(ctx.db, {
    actorId: ctx.user.id, actorRole: ctx.user.role, restaurantId: ctx.user.restaurant_id,
    requestId: ctx.requestId, ip: ctx.ip, now: ctx.nowIso, ...params
  });
}

export function assertApprove(ctx, managerPin) {
  if (ctx.user.role === 'owner' || ctx.user.role === 'manager') return;
  if (!verifyManagerPin(ctx.db, ctx.user.restaurant_id, managerPin)) {
    throw new (class extends Error { constructor() { super('Manager approval is required for this action. Ask a manager for the approval PIN.'); this.status = 403; this.code = 'manager_approval_required'; } })();
  }
}

function cleanVisit(visit) {
  if (!visit) return null;
  const { secret_hash: _s, ...rest } = visit;
  return rest;
}

export function attemptBillDelivery(db, ctx, billId, { channel, recipient }) {
  const bill = db.get('SELECT * FROM bills WHERE id = ?', billId);
  const rid = bill.restaurant_id;
  const featureKey = channel === 'email' ? 'customer_email_bills' : channel === 'whatsapp' ? 'customer_whatsapp_bills' : 'sms';
  assertFeature(db, rid, channel === 'email' ? 'customer_email_bills' : 'customer_whatsapp_bills', ctx.nowIso);
  const metric = channel === 'email' ? 'emails' : channel === 'whatsapp' ? 'whatsapp' : 'sms';
  const quota = checkQuota(db, rid, metric, ctx.nowIso, 1);
  if (!quota.allowed) {
    return { channel, delivered: false, reason: 'quota_exceeded', quota };
  }
  const integration = db.get("SELECT * FROM integration_configs WHERE key = ?", channel);
  const envVal = integration?.env_var ? ctx.env[integration.env_var] : null;
  const outId = newId('ntf_');
  if (!envVal) {
    db.run("INSERT INTO notification_outbox (id, restaurant_id, channel, recipient, template, payload_json, status, ref, created_at) VALUES (?, ?, ?, ?, 'bill_receipt', ?, 'suppressed_provider_not_configured', ?, ?)",
      outId, rid, channel, recipient || null, JSON.stringify({ bill_id: billId }), `bill:${billId}:${channel}`, ctx.nowIso);
    return { channel, delivered: false, reason: 'provider_not_configured', message: `${channel === 'email' ? 'Email' : 'WhatsApp'} delivery is not configured on this server; the receipt is available on screen and for print.` };
  }
  if (envVal === 'simulate-failure') {
    db.run("INSERT INTO notification_outbox (id, restaurant_id, channel, recipient, template, payload_json, status, ref, created_at) VALUES (?, ?, ?, ?, 'bill_receipt', ?, 'failed_provider', ?, ?)",
      outId, rid, channel, recipient || null, JSON.stringify({ bill_id: billId }), `bill:${billId}:${channel}`, ctx.nowIso);
    return { channel, delivered: false, reason: 'provider_failed', message: 'The messaging provider is unavailable. The receipt was not sent.' };
  }
  db.run("INSERT INTO notification_outbox (id, restaurant_id, channel, recipient, template, payload_json, status, ref, created_at) VALUES (?, ?, ?, ?, 'bill_receipt', ?, 'queued_local_adapter', ?, ?)",
    outId, rid, channel, recipient || null, JSON.stringify({ bill_id: billId }), `bill:${billId}:${channel}`, ctx.nowIso);
  recordUsage(db, { restaurantId: rid, metric, quantity: 1, ref: `bill:${billId}:${channel}`, now: ctx.nowIso });
  return { channel, delivered: true, reason: 'queued_local_adapter', outbox_id: outId, message: 'Handed to the local provider adapter for delivery.' };
}

function finalizeExistingBill(ctx, visit, bill) {
  const { db, nowIso } = ctx;
  db.run("UPDATE order_visits SET status = 'closed', closed_at = ? WHERE id = ?", nowIso, visit.id);
  const orders = db.all('SELECT * FROM orders WHERE visit_id = ?', visit.id);
  for (const o of orders) {
    if (['void', 'rejected'].includes(o.status)) continue;
    db.run("UPDATE orders SET status = 'settled', payment_status = 'paid', settled_at = COALESCE(settled_at, ?), updated_at = ? WHERE id = ?", nowIso, nowIso, o.id);
    db.run("UPDATE kot_tickets SET status = 'served', updated_at = ? WHERE order_id = ? AND status != 'void'", nowIso, o.id);
  }
  db.run("UPDATE assistance_requests SET status = 'resolved', resolved_at = ? WHERE visit_id = ? AND status != 'resolved'", nowIso, visit.id);
  return { bill, snapshot: parseJson(bill.snapshot_json, null), already_paid: true };
}

export function settleVisitInternal(ctx, visit, opts) {
  const { db, nowIso, user } = ctx;
  const rid = visit.restaurant_id;
  const settings = getSettings(db, rid);
  const existingBill = db.get('SELECT * FROM bills WHERE visit_id = ?', visit.id);
  if (existingBill) return finalizeExistingBill(ctx, visit, existingBill);
  if (visit.status !== 'open') throw conflict('visit_closed', 'This visit is already closed');
  const method = oneOf(opts.method, 'Payment method', ['cash', 'upi']);
  const reference = optionalString(opts.reference, 'Payment reference', { max: 120 });
  if (method === 'upi' && opts.requireUpiReference && !reference) throw bad('UPI reference is required when configured');
  const discountPaise = opts.discount_paise === undefined ? 0 : toPaise(opts.discount_paise, 'Discount');
  const discountReason = optionalString(opts.discount_reason, 'Discount reason', { max: 300 });
  if (discountPaise > 0) {
    if (!discountReason) throw bad('A reason is required for discounts');
    assertApprove(ctx, opts.manager_pin);
  }
  const orders = db.all('SELECT * FROM orders WHERE visit_id = ? ORDER BY created_at ASC', visit.id);
  const active = orders.filter((o) => !['void', 'rejected'].includes(o.status));
  if (active.length === 0) throw conflict('empty_visit', 'There are no active orders to bill');
  const closeVisit = opts.close_visit !== false;
  const lines = db.all(
    `SELECT oi.*, mi.gst_rate_bps FROM order_items oi JOIN orders o ON o.id = oi.order_id
     LEFT JOIN menu_items mi ON mi.id = oi.menu_item_id
     WHERE o.visit_id = ? AND o.status NOT IN ('void','rejected') ORDER BY oi.created_at ASC`, visit.id
  );
  const subtotal = lines.reduce((s, l) => s + l.line_total_paise, 0);
  let redeemPoints = 0; let loyaltyValue = 0; let customer = null; let effectiveDiscount = discountPaise;
  if (opts.redeem_points) {
    assertFeature(db, rid, 'crm_loyalty', nowIso);
    redeemPoints = toInt(opts.redeem_points, 'Redeem points', { min: 1, max: 10000000 });
    const perPoint = Number(settings.loyalty_point_value_paise || 0);
    if (perPoint <= 0) throw bad('Loyalty point redemption is not configured for this restaurant');
    const phone = optionalString(opts.customer_phone, 'Customer phone', { max: 30 });
    if (!phone) throw bad('Customer phone is required to redeem points');
    customer = db.get('SELECT * FROM customers WHERE restaurant_id = ? AND phone = ?', rid, phone);
    if (!customer || customer.points < redeemPoints) throw conflict('insufficient_points', 'The customer does not have enough loyalty points');
    loyaltyValue = redeemPoints * perPoint;
    if (loyaltyValue > subtotal - discountPaise) throw bad('Loyalty value cannot exceed the bill amount after discount');
    effectiveDiscount = discountPaise + loyaltyValue;
  }
  const totals = computeBillTotals(db, rid, lines, effectiveDiscount, settings);
  let tendered = null; let change = 0;
  if (method === 'cash' && opts.tendered_paise !== undefined && opts.tendered_paise !== null) {
    tendered = toPaise(opts.tendered_paise, 'Cash tendered');
    if (tendered < totals.total_paise) throw bad('Cash tendered is less than the bill total', { total_paise: totals.total_paise });
    change = tendered - totals.total_paise;
  }
  // Finalize pending takeaway orders and create KOTs where needed
  for (const o of active) {
    if (o.status === 'pending') {
      if (o.channel === 'qr' && visit.type === 'takeaway') {
        db.run("UPDATE orders SET status = 'accepted', confirmed_at = COALESCE(confirmed_at, ?), accepted_at = COALESCE(accepted_at, ?), payment_status = 'paid', updated_at = ? WHERE id = ?", nowIso, nowIso, nowIso, o.id);
        createKotIfEntitled(db, db.get('SELECT * FROM orders WHERE id = ?', o.id), nowIso, settings);
      } else if (o.channel === 'qr') {
        db.run("UPDATE orders SET status = 'accepted', confirmed_at = COALESCE(confirmed_at, ?), accepted_at = COALESCE(accepted_at, ?), updated_at = ? WHERE id = ?", nowIso, nowIso, nowIso, o.id);
        createKotIfEntitled(db, db.get('SELECT * FROM orders WHERE id = ?', o.id), nowIso, settings);
      } else if (visit.type === 'takeaway') {
        db.run("UPDATE orders SET status = 'accepted', confirmed_at = COALESCE(confirmed_at, ?), accepted_at = COALESCE(accepted_at, ?), payment_status = 'paid', updated_at = ? WHERE id = ?", nowIso, nowIso, nowIso, o.id);
        createKotIfEntitled(db, db.get('SELECT * FROM orders WHERE id = ?', o.id), nowIso, settings);
      } else {
        db.run("UPDATE orders SET status = 'confirmed', updated_at = ? WHERE id = ?", nowIso, o.id);
      }
    }
  }
  const restaurant = db.get('SELECT * FROM restaurants WHERE id = ?', rid);
  const billNo = db.get('SELECT COUNT(*) AS c FROM bills WHERE restaurant_id = ?', rid).c + 1;
  const billNumber = `B-${String(billNo).padStart(4, '0')}`;
  const customerPhone = optionalString(opts.customer_phone, 'Customer phone', { max: 30 }) || visit.customer_phone;
  const customerName = optionalString(opts.customer_name, 'Customer name', { max: 120 }) || visit.customer_name;
  const customerEmail = optionalString(opts.customer_email, 'Customer email', { max: 254 });
  const shareToken = sha256(`${visit.id}:${newId('share')}`).slice(0, 32);
  const freshOrders = db.all('SELECT * FROM orders WHERE visit_id = ? ORDER BY created_at ASC', visit.id).map((o) => ({ ...o, items: db.all('SELECT * FROM order_items WHERE order_id = ? ORDER BY created_at ASC', o.id) }));
  const billId = newId('bil_');
  // Loyalty earn: requires feature, phone, configured rate, and customer consent if provided
  let pointsEarned = 0;
  const earnRate = Number(settings.loyalty_points_per_100_paise || 0);
  const consentFlag = opts.customer_consent;
  if (isEnabled(db, rid, 'crm_loyalty', nowIso) && customerPhone) {
    let cust = db.get('SELECT * FROM customers WHERE restaurant_id = ? AND phone = ?', rid, customerPhone);
    if (!cust) {
      const cid = newId('cus_');
      db.run('INSERT INTO customers (id, restaurant_id, phone, name, email, consent, points, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?)',
        cid, rid, customerPhone, customerName, customerEmail, consentFlag === true ? 1 : 0, nowIso, nowIso);
      cust = db.get('SELECT * FROM customers WHERE id = ?', cid);
    } else if (consentFlag !== undefined) {
      db.run('UPDATE customers SET consent = ?, name = COALESCE(?, name), email = COALESCE(?, email), updated_at = ? WHERE id = ?',
        consentFlag === true ? 1 : 0, customerName, customerEmail, nowIso, cust.id);
    }
    if (earnRate > 0) {
      pointsEarned = Math.floor(totals.total_paise / 10000) * earnRate;
      if (pointsEarned > 0) db.run('UPDATE customers SET points = points + ?, updated_at = ? WHERE id = ?', pointsEarned, nowIso, cust.id);
    }
  }
  if (redeemPoints > 0 && customer) {
    const res = db.run('UPDATE customers SET points = points - ?, updated_at = ? WHERE id = ? AND points >= ?', redeemPoints, nowIso, customer.id, redeemPoints);
    if (res.changes !== 1) throw conflict('insufficient_points', 'The customer does not have enough loyalty points');
  }
  const taxMode = settings.tax_enabled ? (settings.tax_mode === 'included' ? 'included' : 'added') : 'disabled';
  const snapshot = {
    bill_number: billNumber, bill_id: billId, issued_at: nowIso,
    restaurant: { id: restaurant.id, name: restaurant.name, address: restaurant.address, phone: restaurant.phone, gstin: restaurant.gstin, fssai: restaurant.fssai, timezone: settings.timezone },
    receipt_header: settings.receipt_header, receipt_footer: settings.receipt_footer,
    tax: { tax_enabled: Boolean(settings.tax_enabled), tax_mode: taxMode, cgst_bps: settings.cgst_bps, sgst_bps: settings.sgst_bps, igst_bps: settings.igst_bps, gstin: restaurant.gstin },
    visit: { id: visit.id, type: visit.type, table_label: visit.table_label },
    orders: freshOrders.filter((o) => !['void', 'rejected'].includes(o.status)).map((o) => ({ id: o.id, number: o.number, channel: o.channel, items: o.items.map((i) => ({ name: i.name, qty: i.qty, price_paise: i.price_paise, line_total_paise: i.line_total_paise, notes: i.notes, diet: i.diet })) })),
    totals: { subtotal_paise: subtotal, discount_paise: discountPaise + loyaltyValue, tax_paise: totals.tax_paise, total_paise: totals.total_paise },
    discount_reason: discountReason,
    loyalty: { points_redeemed: redeemPoints, points_value_paise: loyaltyValue, points_earned: pointsEarned },
    customer_name: customerName, customer_phone: customerPhone,
    payment: { method, reference, amount_paise: totals.total_paise, tendered_paise: tendered, change_paise: change, verified_by: user.id, verified_by_role: user.role }
  };
  db.run(
    `INSERT INTO bills (id, restaurant_id, visit_id, bill_number, customer_name, subtotal_paise, discount_paise, tax_paise, total_paise, payment_method, paid_at, snapshot_json, share_token, created_by, created_at, discount_reason)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    billId, rid, visit.id, billNumber, customerName, subtotal, effectiveDiscount, totals.tax_paise, totals.total_paise, method, nowIso, JSON.stringify(snapshot), shareToken, user.id, nowIso, discountReason
  );
  if (closeVisit) {
    db.run("UPDATE order_visits SET status = 'closed', closed_at = ? WHERE id = ?", nowIso, visit.id);
    for (const o of active) {
      db.run("UPDATE orders SET status = 'settled', payment_status = 'paid', settled_at = COALESCE(settled_at, ?), updated_at = ? WHERE id = ?", nowIso, nowIso, o.id);
      db.run("UPDATE kot_tickets SET status = 'served', updated_at = ? WHERE order_id = ? AND status != 'void'", nowIso, o.id);
    }
    db.run("UPDATE assistance_requests SET status = 'resolved', resolved_at = ? WHERE visit_id = ? AND status != 'resolved'", nowIso, visit.id);
  } else {
    for (const o of freshOrders) {
      if (!['void', 'rejected'].includes(o.status)) {
        db.run("UPDATE orders SET payment_status = 'paid', updated_at = ? WHERE id = ?", nowIso, o.id);
      }
    }
  }
  staffAudit(ctx, {
    action: discountPaise > 0 || redeemPoints > 0 ? 'bill.settled_with_discount' : 'bill.settled', resourceType: 'bill', resourceId: billId,
    reason: discountReason, newValue: { total_paise: totals.total_paise, discount_paise: discountPaise, loyalty_value_paise: loyaltyValue, method, order_count: active.length }
  });
  let delivery = null;
  if (opts.send_via === 'email' || opts.send_via === 'whatsapp') {
    const channel = opts.send_via;
    const recipient = channel === 'email' ? customerEmail : customerPhone;
    if (!recipient) {
      delivery = { channel, delivered: false, reason: 'missing_recipient', message: channel === 'email' ? 'Customer email is required.' : 'Customer phone is required.' };
    } else {
      delivery = attemptBillDelivery(db, ctx, billId, { channel, recipient });
    }
  }
  const bill = db.get('SELECT * FROM bills WHERE id = ?', billId);
  return { bill, snapshot, delivery, change_paise: change, totals };
}

export function registerStaffOrderRoutes(r) {
  r.get('/api/staff/orders', (ctx) => {
    const { db } = ctx;
    const rid = ctx.user.restaurant_id;
    const status = ctx.query.status || '';
    const channel = ctx.query.channel || '';
    const visitId = ctx.query.visit_id || '';
    const date = ctx.query.date || '';
    const rows = db.all(
      `SELECT * FROM orders WHERE restaurant_id = ?
         AND (? = '' OR status = ?) AND (? = '' OR channel = ?) AND (? = '' OR visit_id = ?)
         AND (? = '' OR substr(created_at, 1, 10) = ?)
       ORDER BY created_at DESC LIMIT 200`,
      rid, status, status, channel, channel, visitId, visitId, date, date
    );
    ctx.ok({ items: rows.map((o) => orderWithItems(db, o.id)) });
  }, { auth: 'staff', roles: [...ROLES.SERVICE, 'kitchen'] });

  r.get('/api/staff/orders/:id', (ctx) => {
    const order = orderWithItems(ctx.db, ctx.params.id);
    if (!order || order.restaurant_id !== ctx.user.restaurant_id) throw notFound('Order not found');
    ctx.ok({ order, visit: cleanVisit(ctx.db.get('SELECT * FROM order_visits WHERE id = ?', order.visit_id)) });
  }, { auth: 'staff', roles: [...ROLES.SERVICE, 'kitchen'] });

  r.post('/api/staff/orders', (ctx) => {
    const { db, body, nowIso } = ctx;
    const rid = ctx.user.restaurant_id;
    const type = oneOf(body.type || 'dine_in', 'Order type', ['dine_in', 'takeaway']);
    if (type === 'takeaway') assertFeature(db, rid, 'takeaway', nowIso);
    else {
      assertFeature(db, rid, 'manual_orders', nowIso);
      if (body.table_id) assertFeature(db, rid, 'table_management', nowIso);
    }
    const idemKey = optionalString(body.idempotency_key, 'Idempotency key', { max: 120 });
    if (idemKey) {
      const existing = db.get('SELECT * FROM orders WHERE restaurant_id = ? AND idempotency_key = ?', rid, idemKey);
      if (existing) return ctx.ok({ order: orderWithItems(db, existing.id), visit_id: existing.visit_id, duplicate: true });
    }
    const tableId = optionalString(body.table_id, 'Table', { max: 100 });
    let table = null;
    if (tableId) {
      table = db.get('SELECT * FROM dining_tables WHERE id = ? AND restaurant_id = ? AND active = 1', tableId, rid);
      if (!table) throw bad('Table not found or inactive');
    }
    if (type === 'takeaway' && tableId) throw bad('Takeaway orders cannot be attached to a table');
    const customerName = optionalString(body.customer_name, 'Customer name', { max: 120 });
    const customerPhone = optionalString(body.customer_phone, 'Customer phone', { max: 30 });
    const note = optionalString(body.note, 'Note', { max: 500 });
    const { lines, subtotal } = priceOrderItems(db, rid, body.items);
    const channel = ctx.user.role === 'waiter' ? 'waiter' : ctx.user.role === 'cashier' ? 'cashier' : 'manual';
    const settings = getSettings(db, rid);
    const result = db.tx(() => {
      let visit;
      if (body.visit_id) {
        visit = db.get("SELECT * FROM order_visits WHERE id = ? AND restaurant_id = ? AND status = 'open'", body.visit_id, rid);
        if (!visit) throw notFound('Open visit not found');
        if (tableId && visit.table_id && visit.table_id !== tableId) throw bad('Visit is attached to a different table');
      } else if (table) {
        const res = getOrCreateTableVisit(db, { restaurantId: rid, table, customerName, customerPhone, nowIso });
        visit = res.visit;
      } else {
        visit = createVisit(db, { restaurantId: rid, type, table: null, customerName, customerPhone, nowIso }).visit;
      }
      const orderId = newId('ord_');
      const number = nextOrderNumber(db, rid);
      const outlet = db.get('SELECT id FROM outlets WHERE restaurant_id = ? AND is_default = 1', rid);
      db.run(
        `INSERT INTO orders (id, restaurant_id, outlet_id, visit_id, number, channel, status, table_id, table_label, customer_name, customer_phone, note, subtotal_paise, discount_paise, tax_paise, total_paise, payment_status, placed_by_user_id, idempotency_key, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?, ?, ?, 0, 0, ?, 'unpaid', ?, ?, ?, ?)`,
        orderId, rid, outlet?.id || null, visit.id, number, channel, visit.table_id, visit.table_label, customerName, customerPhone, note, subtotal, subtotal, ctx.user.id, idemKey, nowIso, nowIso
      );
      for (const l of lines) {
        db.run('INSERT INTO order_items (id, order_id, restaurant_id, menu_item_id, name, price_paise, qty, notes, diet, line_total_paise, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
          newId('oit_'), orderId, rid, l.menu_item_id, l.name, l.price_paise, l.qty, l.notes, l.diet, l.line_total_paise, nowIso);
      }
      let order = db.get('SELECT * FROM orders WHERE id = ?', orderId);
      if (type === 'dine_in') {
        order = acceptOrder(db, order, nowIso, { actorId: ctx.user.id, settings });
      }
      staffAudit(ctx, { action: 'order.created', resourceType: 'order', resourceId: orderId, newValue: { type, channel, table_label: order.table_label, total_paise: subtotal, items: lines.length } });
      return { order: orderWithItems(db, orderId), visit_id: visit.id };
    });
    ctx.ok({ ...result, duplicate: false }, 201);
  }, { auth: 'staff', roles: ROLES.SERVICE });

  r.post('/api/staff/orders/:id/accept', (ctx) => {
    const { db, params, nowIso } = ctx;
    const order = db.get('SELECT * FROM orders WHERE id = ? AND restaurant_id = ?', params.id, ctx.user.restaurant_id);
    if (!order) throw notFound('Order not found');
    if (order.status !== 'pending') throw conflict('invalid_transition', `Order is already ${order.status}`);
    if (order.restaurant_id && db.get('SELECT type FROM order_visits WHERE id = ?', order.visit_id)?.type === 'takeaway' && order.payment_status !== 'paid') {
      throw conflict('payment_required', 'Takeaway orders must be paid and confirmed at the counter before acceptance');
    }
    const settings = getSettings(db, order.restaurant_id);
    const updated = db.tx(() => {
      const o = acceptOrder(db, order, nowIso, { actorId: ctx.user.id, settings });
      staffAudit(ctx, { action: 'order.accepted', resourceType: 'order', resourceId: order.id });
      return o;
    });
    ctx.ok({ order: orderWithItems(db, updated.id) });
  }, { auth: 'staff', roles: ROLES.FRONT });

  r.post('/api/staff/orders/:id/confirm', (ctx) => {
    const { db, params, body, nowIso } = ctx;
    const rid = ctx.user.restaurant_id;
    const order = db.get('SELECT * FROM orders WHERE id = ? AND restaurant_id = ?', params.id, rid);
    if (!order) throw notFound('Order not found');
    assertFeature(db, rid, 'takeaway', nowIso);
    const visit = db.get('SELECT * FROM order_visits WHERE id = ?', order.visit_id);
    if (visit.type !== 'takeaway') throw conflict('not_takeaway', 'Only takeaway orders use counter confirmation');
    if (order.status !== 'pending') throw conflict('invalid_transition', `Order is already ${order.status}`);
    const method = oneOf(body.method, 'Payment method', ['cash', 'upi']);
    const result = db.tx(() => settleVisitInternal(ctx, visit, {
      method, reference: body.reference, tendered_paise: body.tendered_paise, customer_name: body.customer_name,
      customer_phone: body.customer_phone, customer_email: body.customer_email, send_via: body.send_via, close_visit: false
    }));
    staffAudit(ctx, { action: 'order.takeaway_confirmed', resourceType: 'order', resourceId: order.id, newValue: { bill_id: result.bill.id, method } });
    return ctx.ok({ ...result, order: orderWithItems(db, order.id), visit_id: visit.id });
  }, { auth: 'staff', roles: ROLES.FRONT });

  r.post('/api/staff/orders/:id/reject', (ctx) => {
    const { db, params, body, nowIso } = ctx;
    const rid = ctx.user.restaurant_id;
    const order = db.get('SELECT * FROM orders WHERE id = ? AND restaurant_id = ?', params.id, rid);
    if (!order) throw notFound('Order not found');
    if (order.status !== 'pending') throw conflict('invalid_transition', `Only pending orders can be rejected (this one is ${order.status})`);
    const reason = requireString(body.reason, 'Reason', { max: 300 });
    db.tx(() => {
      db.run("UPDATE orders SET status = 'rejected', void_reason = ?, voided_by = ?, payment_status = CASE WHEN payment_status = 'paid' THEN payment_status ELSE 'unpaid' END, updated_at = ? WHERE id = ?", reason, ctx.user.id, nowIso, order.id);
      const remaining = db.get("SELECT COUNT(*) AS c FROM orders WHERE visit_id = ? AND status NOT IN ('void','rejected')", order.visit_id).c;
      const bill = db.get('SELECT id FROM bills WHERE visit_id = ?', order.visit_id);
      if (remaining === 0 && !bill) db.run("UPDATE order_visits SET status = 'closed', closed_at = ? WHERE id = ? AND status = 'open'", nowIso, order.visit_id);
      staffAudit(ctx, { action: 'order.rejected', resourceType: 'order', resourceId: order.id, reason, newValue: { total_paise: order.total_paise } });
    });
    ctx.ok({ order: orderWithItems(db, order.id) });
  }, { auth: 'staff', roles: ROLES.FRONT });

  r.post('/api/staff/orders/:id/kitchen-status', (ctx) => {
    const { db, params, body, nowIso } = ctx;
    const rid = ctx.user.restaurant_id;
    assertFeature(db, rid, 'kot_kds', nowIso);
    const order = db.get('SELECT * FROM orders WHERE id = ? AND restaurant_id = ?', params.id, rid);
    if (!order) throw notFound('Order not found');
    if (['pending', 'void', 'rejected', 'settled'].includes(order.status)) throw conflict('invalid_transition', `Order is ${order.status} and cannot be updated in the kitchen`);
    const status = oneOf(body.status, 'Kitchen status', ['preparing', 'ready']);
    if (status === 'preparing' && order.status === 'ready') throw conflict('invalid_transition', 'A ready order cannot return to preparing');
    if (status === 'preparing') db.run("UPDATE orders SET status = 'preparing', preparing_at = COALESCE(preparing_at, ?), updated_at = ? WHERE id = ?", nowIso, nowIso, order.id);
    else db.run("UPDATE orders SET status = 'ready', ready_at = COALESCE(ready_at, ?), preparing_at = COALESCE(preparing_at, ?), updated_at = ? WHERE id = ?", nowIso, nowIso, nowIso, order.id);
    db.run('UPDATE kot_tickets SET status = ?, updated_at = ? WHERE order_id = ?', status === 'ready' ? 'ready' : 'preparing', nowIso, order.id);
    staffAudit(ctx, { action: `order.kitchen_${status}`, resourceType: 'order', resourceId: order.id });
    ctx.ok({ order: orderWithItems(db, order.id) });
  }, { auth: 'staff', roles: ROLES.KITCHEN });

  r.post('/api/staff/orders/:id/eta', (ctx) => {
    const { db, params, body, nowIso } = ctx;
    const rid = ctx.user.restaurant_id;
    assertFeature(db, rid, 'kot_kds', nowIso);
    const order = db.get('SELECT * FROM orders WHERE id = ? AND restaurant_id = ?', params.id, rid);
    if (!order) throw notFound('Order not found');
    if (['pending', 'void', 'rejected', 'settled', 'served'].includes(order.status)) throw conflict('invalid_transition', `Order is ${order.status} and cannot have its ETA changed`);
    const add = toInt(body.add_minutes, 'Add minutes', { min: 1, max: 120 });
    if (![5, 10, 15].includes(add)) throw bad('ETA can only be extended by 5, 10 or 15 minutes');
    const base = order.eta_at ? new Date(order.eta_at) : new Date(nowIso);
    const floorTime = new Date(nowIso).getTime();
    const from = Math.max(base.getTime(), floorTime);
    const newEta = new Date(from + add * 60000).toISOString();
    db.tx(() => {
      db.run('UPDATE orders SET eta_at = ?, updated_at = ? WHERE id = ?', newEta, nowIso, order.id);
      db.run('UPDATE kot_tickets SET eta_at = ?, updated_at = ? WHERE order_id = ?', newEta, nowIso, order.id);
      staffAudit(ctx, { action: 'order.eta_extended', resourceType: 'order', resourceId: order.id, oldValue: { eta_at: order.eta_at }, newValue: { eta_at: newEta, added_minutes: add } });
    });
    ctx.ok({ order: orderWithItems(db, order.id), eta_at: newEta, added_minutes: add });
  }, { auth: 'staff', roles: ROLES.KITCHEN });

  r.post('/api/staff/orders/:id/served', (ctx) => {
    const { db, params, nowIso } = ctx;
    const order = db.get('SELECT * FROM orders WHERE id = ? AND restaurant_id = ?', params.id, ctx.user.restaurant_id);
    if (!order) throw notFound('Order not found');
    if (!['accepted', 'preparing', 'ready'].includes(order.status)) throw conflict('invalid_transition', `Order is ${order.status} and cannot be marked served`);
    db.run("UPDATE orders SET status = 'served', served_at = COALESCE(served_at, ?), updated_at = ? WHERE id = ?", nowIso, nowIso, order.id);
    db.run("UPDATE kot_tickets SET status = 'served', updated_at = ? WHERE order_id = ?", nowIso, order.id);
    staffAudit(ctx, { action: 'order.served', resourceType: 'order', resourceId: order.id });
    ctx.ok({ order: orderWithItems(db, order.id) });
  }, { auth: 'staff', roles: ROLES.SERVICE });

  r.post('/api/staff/orders/:id/void', (ctx) => {
    const { db, params, body, nowIso } = ctx;
    const rid = ctx.user.restaurant_id;
    const order = db.get('SELECT * FROM orders WHERE id = ? AND restaurant_id = ?', params.id, rid);
    if (!order) throw notFound('Order not found');
    if (['settled', 'void', 'rejected'].includes(order.status)) throw conflict('invalid_void', `A ${order.status} order cannot be voided`);
    const reason = requireString(body.reason, 'Void reason', { max: 300 });
    if (ctx.user.role === 'waiter' || ctx.user.role === 'cashier') {
      if (!verifyManagerPin(db, rid, body.manager_pin)) {
        const err = new Error('Manager approval PIN is required to void orders'); err.status = 403; err.code = 'manager_approval_required'; throw err;
      }
    }
    const bill = db.get('SELECT id FROM bills WHERE visit_id = ?', order.visit_id);
    if (bill && order.payment_status === 'paid') throw conflict('payment_recorded', 'Paid orders cannot be voided; issue a refund adjustment instead');
    db.tx(() => {
      db.run("UPDATE orders SET status = 'void', void_reason = ?, voided_by = ?, updated_at = ? WHERE id = ?", reason, ctx.user.id, nowIso, order.id);
      db.run("UPDATE kot_tickets SET status = 'void', updated_at = ? WHERE order_id = ?", nowIso, order.id);
      const restored = restoreInventoryForOrder(db, order.id, nowIso, ctx.user.id);
      const remaining = db.get("SELECT COUNT(*) AS c FROM orders WHERE visit_id = ? AND status NOT IN ('void','rejected')", order.visit_id).c;
      if (remaining === 0 && !bill) db.run("UPDATE order_visits SET status = 'closed', closed_at = ? WHERE id = ? AND status = 'open'", nowIso, order.visit_id);
      staffAudit(ctx, { action: 'order.voided', resourceType: 'order', resourceId: order.id, reason, oldValue: { status: order.status, total_paise: order.total_paise }, newValue: { status: 'void', inventory_restored: restored } });
    });
    ctx.ok({ order: orderWithItems(db, order.id) });
  }, { auth: 'staff', roles: ROLES.SERVICE });

  // ---------- Kitchen Display ----------
  r.get('/api/staff/kitchen/kots', (ctx) => {
    const { db, nowIso } = ctx;
    const rid = ctx.user.restaurant_id;
    assertFeature(db, rid, 'kot_kds', nowIso);
    const filter = ctx.query.status || 'active';
    const rows = db.all(
      `SELECT k.*, o.number AS order_number, o.status AS order_status, o.table_label, o.channel, o.customer_name, o.notes AS order_note, o.visit_id
       FROM kot_tickets k JOIN orders o ON o.id = k.order_id
       WHERE k.restaurant_id = ? AND k.status != 'void'
         AND (? = 'all' OR (? = 'ready' AND k.status = 'ready') OR (? = 'active' AND k.status IN ('preparing','ready') AND o.status NOT IN ('settled','served','void','rejected')))
       ORDER BY k.created_at ASC`, rid, filter, filter, filter
    );
    const items = rows.map((k) => ({
      ...k,
      order: orderWithItems(db, k.order_id),
      waiting_seconds: Math.max(0, Math.floor((new Date(nowIso) - new Date(k.created_at)) / 1000)),
      eta_overdue: k.eta_at ? k.eta_at < nowIso : false
    }));
    ctx.ok({ items, now: nowIso });
  }, { auth: 'staff', roles: ROLES.KITCHEN });

  // ---------- Visits & bills ----------
  r.get('/api/staff/visits', (ctx) => {
    const { db } = ctx;
    const rid = ctx.user.restaurant_id;
    const status = ctx.query.status || 'open';
    const visits = db.all('SELECT * FROM order_visits WHERE restaurant_id = ? AND (? = \'all\' OR status = ?) ORDER BY created_at DESC LIMIT 100', rid, status, status);
    const items = visits.map((v) => {
      const s = visitSummary(db, v.id);
      return {
        id: v.id, type: v.type, table_id: v.table_id, table_label: v.table_label, customer_name: v.customer_name,
        status: v.status, created_at: v.created_at, closed_at: v.closed_at, order_count: s.orders.length,
        active_orders: s.orders.filter((o) => !['void', 'rejected'].includes(o.status)).length,
        preview_total_paise: s.preview.total_paise, bill_id: s.bill?.id || null, bill_number: s.bill?.bill_number || null,
        orders: s.orders.map((o) => ({ id: o.id, number: o.number, status: o.status, channel: o.channel, payment_status: o.payment_status, total_paise: o.total_paise }))
      };
    });
    ctx.ok({ items });
  }, { auth: 'staff', roles: ROLES.SERVICE });

  r.get('/api/staff/visits/:id', (ctx) => {
    const s = visitSummary(ctx.db, ctx.params.id);
    if (!s || s.visit.restaurant_id !== ctx.user.restaurant_id) throw notFound('Visit not found');
    ctx.ok({ ...s, visit: cleanVisit(s.visit), bill: s.bill ? { ...s.bill, snapshot: parseJson(s.bill.snapshot_json, null) } : null });
  }, { auth: 'staff', roles: ROLES.SERVICE });

  r.post('/api/staff/visits/:id/settle', (ctx) => {
    const { db, params, body } = ctx;
    const visit = db.get('SELECT * FROM order_visits WHERE id = ? AND restaurant_id = ?', params.id, ctx.user.restaurant_id);
    if (!visit) throw notFound('Visit not found');
    assertFeature(db, visit.restaurant_id, 'core_pos', ctx.nowIso);
    const result = db.tx(() => settleVisitInternal(ctx, visit, body));
    ctx.ok(result, result.already_paid ? 200 : 201);
  }, { auth: 'staff', roles: ROLES.FRONT });

  r.post('/api/staff/visits/:id/close-empty', (ctx) => {
    const { db, params, nowIso } = ctx;
    const visit = db.get('SELECT * FROM order_visits WHERE id = ? AND restaurant_id = ?', params.id, ctx.user.restaurant_id);
    if (!visit) throw notFound('Visit not found');
    if (visit.status !== 'open') throw conflict('visit_closed', 'Visit is already closed');
    const active = db.get("SELECT COUNT(*) AS c FROM orders WHERE visit_id = ? AND status NOT IN ('void','rejected')", visit.id).c;
    if (active > 0) throw conflict('visit_has_orders', 'Settle or void the active orders before closing this visit');
    db.run("UPDATE order_visits SET status = 'closed', closed_at = ? WHERE id = ?", nowIso, visit.id);
    staffAudit(ctx, { action: 'visit.closed_empty', resourceType: 'visit', resourceId: visit.id });
    ctx.ok({ closed: true });
  }, { auth: 'staff', roles: ROLES.MANAGE });

  r.get('/api/staff/bills', (ctx) => {
    const { db } = ctx;
    const rid = ctx.user.restaurant_id;
    const from = ctx.query.from || '0000';
    const to = ctx.query.to || '9999';
    const rows = db.all('SELECT * FROM bills WHERE restaurant_id = ? AND paid_at >= ? AND paid_at <= ? ORDER BY paid_at DESC LIMIT 200', rid, from, to);
    ctx.ok({ items: rows.map((b) => ({ ...b, snapshot: parseJson(b.snapshot_json, null) })) });
  }, { auth: 'staff', roles: ROLES.SERVICE });

  r.get('/api/staff/bills/:id', (ctx) => {
    const bill = ctx.db.get('SELECT * FROM bills WHERE id = ? AND restaurant_id = ?', ctx.params.id, ctx.user.restaurant_id);
    if (!bill) throw notFound('Bill not found');
    assertFeature(ctx.db, ctx.user.restaurant_id, 'core_pos', ctx.nowIso);
    ctx.ok({ bill: { ...bill, snapshot: parseJson(bill.snapshot_json, null) } });
  }, { auth: 'staff', roles: ROLES.SERVICE });

  r.get('/api/staff/bills/:id/receipt', (ctx) => {
    const { db } = ctx;
    assertFeature(db, ctx.user.restaurant_id, 'receipts', ctx.nowIso);
    const bill = db.get('SELECT * FROM bills WHERE id = ? AND restaurant_id = ?', ctx.params.id, ctx.user.restaurant_id);
    if (!bill) throw notFound('Bill not found');
    const snapshot = { ...parseJson(bill.snapshot_json, {}), reprint: bill.reprint_count > 0, reprint_count: bill.reprint_count };
    const format = ctx.query.format || 'json';
    if (format === 'html') return ctx.raw(200, receiptHtml(snapshot), 'text/html; charset=utf-8');
    ctx.ok({ bill: { id: bill.id, bill_number: bill.bill_number, paid_at: bill.paid_at, reprint_count: bill.reprint_count }, snapshot, receipt_html_path: `/api/staff/bills/${bill.id}/receipt?format=html` });
  }, { auth: 'staff', roles: ROLES.SERVICE });

  r.post('/api/staff/bills/:id/reprint', (ctx) => {
    const { db, params } = ctx;
    assertFeature(db, ctx.user.restaurant_id, 'receipts', ctx.nowIso);
    const bill = db.get('SELECT * FROM bills WHERE id = ? AND restaurant_id = ?', params.id, ctx.user.restaurant_id);
    if (!bill) throw notFound('Bill not found');
    db.run('UPDATE bills SET reprint_count = reprint_count + 1 WHERE id = ?', bill.id);
    staffAudit(ctx, { action: 'bill.reprinted', resourceType: 'bill', resourceId: bill.id, newValue: { reprint_count: bill.reprint_count + 1 } });
    const updated = db.get('SELECT * FROM bills WHERE id = ?', bill.id);
    ctx.ok({ bill: { id: updated.id, reprint_count: updated.reprint_count }, snapshot: { ...parseJson(updated.snapshot_json, {}), reprint: true, reprint_count: updated.reprint_count } });
  }, { auth: 'staff', roles: ROLES.SERVICE });

  r.post('/api/staff/bills/:id/deliver', (ctx) => {
    const { db, params, body, nowIso } = ctx;
    const bill = db.get('SELECT * FROM bills WHERE id = ? AND restaurant_id = ?', params.id, ctx.user.restaurant_id);
    if (!bill) throw notFound('Bill not found');
    const channel = oneOf(body.channel, 'Channel', ['email', 'whatsapp']);
    const recipient = requireString(body.recipient, 'Recipient', { max: 254 });
    const delivery = attemptBillDelivery(db, ctx, bill.id, { channel, recipient });
    staffAudit(ctx, { action: 'bill.delivery_requested', resourceType: 'bill', resourceId: bill.id, newValue: { channel, delivered: delivery.delivered, reason: delivery.reason } });
    ctx.ok({ delivery, now: nowIso });
  }, { auth: 'staff', roles: ROLES.SERVICE });

  // ---------- Table assistance ----------
  r.get('/api/staff/assistance', (ctx) => {
    const { db } = ctx;
    assertFeature(db, ctx.user.restaurant_id, 'table_assistance', ctx.nowIso);
    const status = ctx.query.status || 'open';
    const rows = db.all("SELECT * FROM assistance_requests WHERE restaurant_id = ? AND (? = 'all' OR status = ?) ORDER BY created_at DESC LIMIT 100", ctx.user.restaurant_id, status, status);
    ctx.ok({ items: rows });
  }, { auth: 'staff', roles: ROLES.SERVICE });

  r.post('/api/staff/assistance/:id/ack', (ctx) => {
    const { db, params, nowIso } = ctx;
    assertFeature(db, ctx.user.restaurant_id, 'table_assistance', nowIso);
    const req = db.get('SELECT * FROM assistance_requests WHERE id = ? AND restaurant_id = ?', params.id, ctx.user.restaurant_id);
    if (!req) throw notFound('Request not found');
    if (req.status !== 'open') throw conflict('invalid_state', `Request is already ${req.status}`);
    db.run("UPDATE assistance_requests SET status = 'acknowledged', acknowledged_at = ?, acknowledged_by = ? WHERE id = ?", nowIso, ctx.user.id, req.id);
    staffAudit(ctx, { action: 'assistance.acknowledged', resourceType: 'assistance', resourceId: req.id });
    ctx.ok(db.get('SELECT * FROM assistance_requests WHERE id = ?', req.id));
  }, { auth: 'staff', roles: ROLES.SERVICE });

  r.post('/api/staff/assistance/:id/resolve', (ctx) => {
    const { db, params, nowIso } = ctx;
    assertFeature(db, ctx.user.restaurant_id, 'table_assistance', nowIso);
    const req = db.get('SELECT * FROM assistance_requests WHERE id = ? AND restaurant_id = ?', params.id, ctx.user.restaurant_id);
    if (!req) throw notFound('Request not found');
    if (req.status === 'resolved') throw conflict('invalid_state', 'Request is already resolved');
    db.run("UPDATE assistance_requests SET status = 'resolved', acknowledged_at = COALESCE(acknowledged_at, ?), acknowledged_by = COALESCE(acknowledged_by, ?), resolved_at = ? WHERE id = ?", nowIso, ctx.user.id, nowIso, req.id);
    staffAudit(ctx, { action: 'assistance.resolved', resourceType: 'assistance', resourceId: req.id });
    ctx.ok(db.get('SELECT * FROM assistance_requests WHERE id = ?', req.id));
  }, { auth: 'staff', roles: ROLES.SERVICE });
}
