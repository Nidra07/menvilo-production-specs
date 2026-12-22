import { newId, addMonths, addDays, parseJson, conflict, bad, HttpError } from './util.js';
import { audit, getPlatformSettings } from './db.js';

export function nextInvoiceNumber(db, nowIso) {
  const d = new Date(nowIso);
  const prefix = `INV-${String(d.getUTCFullYear()).slice(2)}${String(d.getUTCMonth() + 1).padStart(2, '0')}-`;
  const row = db.get("SELECT number FROM invoices WHERE number LIKE ? ORDER BY number DESC LIMIT 1", `${prefix}%`);
  let seq = 1;
  if (row) seq = parseInt(row.number.slice(prefix.length), 10) + 1;
  return `${prefix}${String(seq).padStart(5, '0')}`;
}

export function invoiceTotals(db, invoiceId) {
  const inv = db.get('SELECT * FROM invoices WHERE id = ?', invoiceId);
  if (!inv) return null;
  const paid = db.get("SELECT COALESCE(SUM(amount_paise),0) AS s FROM payments WHERE invoice_id = ? AND status = 'confirmed'", invoiceId);
  const refunded = db.get("SELECT COALESCE(SUM(amount_paise),0) AS s FROM adjustments WHERE invoice_id = ? AND type IN ('refund','credit')", invoiceId);
  const paidPaise = Number(paid.s || 0);
  const adjustedPaise = Number(refunded.s || 0);
  return {
    total_paise: inv.total_paise,
    paid_paise: paidPaise,
    adjusted_paise: adjustedPaise,
    balance_paise: Math.max(0, inv.total_paise - paidPaise),
    net_collected_paise: paidPaise - adjustedPaise
  };
}

export function createInvoice(db, opts) {
  const {
    restaurantId, subscriptionId = null, planCode = null, purpose = 'subscription', description,
    periodStart = null, periodEnd = null, amountPaise, discountPaise = 0, taxEnabled = false, taxPaise = 0,
    dueDate = null, createdBy = null, priceVersionId = null, notes = null, nowIso
  } = opts;
  if (!Number.isInteger(amountPaise) || amountPaise < 0) throw bad('Invoice amount must be a non-negative integer (paise)');
  const total = amountPaise - discountPaise + taxPaise;
  if (total < 0) throw bad('Invoice total cannot be negative');
  if (purpose === 'subscription') {
    const existing = db.get(
      "SELECT * FROM invoices WHERE restaurant_id = ? AND purpose = 'subscription' AND period_start = ? AND period_end = ? AND status != 'void'",
      restaurantId, periodStart, periodEnd
    );
    if (existing) return { invoice: existing, created: false };
  }
  const id = newId('inv_');
  const number = nextInvoiceNumber(db, nowIso);
  db.run(
    `INSERT INTO invoices (id, number, restaurant_id, subscription_id, plan_code, purpose, description, period_start, period_end, amount_paise, discount_paise, tax_enabled, tax_paise, total_paise, status, due_date, created_by, created_at, price_version_id, notes)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?, ?)`,
    id, number, restaurantId, subscriptionId, planCode, purpose, description, periodStart, periodEnd, amountPaise,
    discountPaise, taxEnabled ? 1 : 0, taxPaise, total, dueDate, createdBy, nowIso, priceVersionId, notes
  );
  const invoice = db.get('SELECT * FROM invoices WHERE id = ?', id);
  return { invoice, created: true };
}

export function ensurePeriodInvoice(db, subscription, { createdBy = null, nowIso, graceDays = null } = {}) {
  const settings = getPlatformSettings(db);
  const grace = graceDays ?? Number(settings.billing_grace_days ?? 0);
  const periodStart = subscription.current_period_start || subscription.started_at || nowIso;
  const periodEnd = subscription.current_period_end || addMonths(periodStart, subscription.billing_cycle_months || 1);
  if (subscription.paid_through && subscription.paid_through >= periodEnd) {
    return { invoice: null, created: false, alreadyPaid: true };
  }
  const planVersion = db.get('SELECT * FROM plan_versions WHERE id = ?', subscription.plan_version_id);
  const name = planVersion ? `${planVersion.name} plan` : `${subscription.plan_code} plan`;
  const res = createInvoice(db, {
    restaurantId: subscription.restaurant_id,
    subscriptionId: subscription.id,
    planCode: subscription.plan_code,
    purpose: 'subscription',
    description: `${name} — ${subscription.billing_cycle_months} month${subscription.billing_cycle_months > 1 ? 's' : ''} (${periodStart.slice(0, 10)} to ${periodEnd.slice(0, 10)})`,
    periodStart,
    periodEnd,
    amountPaise: subscription.agreed_price_paise,
    dueDate: addDays(nowIso, grace),
    createdBy,
    priceVersionId: subscription.plan_version_id,
    nowIso
  });
  return res;
}

export function extendSubscriptionAfterPayment(db, invoice, nowIso) {
  if (!invoice.subscription_id || invoice.purpose !== 'subscription') return;
  const sub = db.get('SELECT * FROM subscriptions WHERE id = ?', invoice.subscription_id);
  if (!sub) return;
  const periodEnd = invoice.period_end;
  const paidThrough = !sub.paid_through || sub.paid_through < periodEnd ? periodEnd : sub.paid_through;
  const overdue = sub.current_period_end && sub.current_period_end < nowIso && paidThrough < nowIso;
  db.run(
    `UPDATE subscriptions SET paid_through = ?, price_status = ?, current_period_end = CASE WHEN current_period_end IS NULL OR current_period_end < ? THEN ? ELSE current_period_end END, updated_at = ? WHERE id = ?`,
    paidThrough, overdue ? 'overdue' : 'paid', periodEnd, periodEnd, nowIso, sub.id
  );
  if (sub.scheduled_plan_code && sub.scheduled_effective_date && paidThrough >= sub.scheduled_effective_date) {
    db.run(
      `UPDATE subscriptions SET plan_code = ?, plan_version_id = ?, billing_cycle_months = ?, agreed_price_paise = (SELECT COALESCE(json_extract(prices_json, '$.' || ?), agreed_price_paise) FROM plan_versions WHERE id = ?), scheduled_plan_code = NULL, scheduled_cycle_months = NULL, scheduled_price_version_id = NULL, scheduled_effective_date = NULL, updated_at = ? WHERE id = ?`,
      sub.scheduled_plan_code, sub.scheduled_price_version_id, sub.scheduled_cycle_months || sub.billing_cycle_months,
      String(sub.scheduled_cycle_months || sub.billing_cycle_months), sub.scheduled_price_version_id, nowIso, sub.id
    );
  }
}

export function applyPayment(db, opts) {
  const {
    invoiceId, amountPaise, method, reference = null, notes = null, idempotencyKey,
    recordedBy = null, nowIso, actorRole = 'platform_owner', requestId = null, ip = null, source = 'manual'
  } = opts;
  if (!Number.isInteger(amountPaise) || amountPaise <= 0) throw bad('Payment amount must be a positive integer (paise)');
  if (!idempotencyKey) throw bad('Idempotency key is required');
  const existingPayment = db.get('SELECT * FROM payments WHERE idempotency_key = ?', idempotencyKey);
  if (existingPayment) return { payment: existingPayment, duplicate: true, invoice: db.get('SELECT * FROM invoices WHERE id = ?', existingPayment.invoice_id) };
  return db.tx(() => {
    const invoice = db.get('SELECT * FROM invoices WHERE id = ?', invoiceId);
    if (!invoice) throw new HttpError(404, 'not_found', 'Invoice not found');
    if (invoice.status === 'void') throw conflict('invoice_void', 'This invoice is void and cannot take payment');
    const totals = invoiceTotals(db, invoiceId);
    if (totals.balance_paise <= 0) throw conflict('invoice_already_paid', 'This invoice is already paid');
    if (amountPaise > totals.balance_paise) {
      throw new HttpError(400, 'overpayment', `Payment exceeds the outstanding balance of ₹${(totals.balance_paise / 100).toFixed(2)}`, { balance_paise: totals.balance_paise });
    }
    const payId = newId('pay_');
    db.run(
      `INSERT INTO payments (id, invoice_id, restaurant_id, amount_paise, method, reference, status, notes, idempotency_key, recorded_by, paid_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?, 'confirmed', ?, ?, ?, ?, ?)`,
      payId, invoice.id, invoice.restaurant_id, amountPaise, method, reference, notes, idempotencyKey, recordedBy, nowIso, nowIso
    );
    const newPaid = totals.paid_paise + amountPaise;
    const fullyPaid = newPaid >= invoice.total_paise;
    db.run(
      'UPDATE invoices SET status = ?, paid_at = ? WHERE id = ?',
      fullyPaid ? 'paid' : 'partial', fullyPaid ? nowIso : null, invoice.id
    );
    if (fullyPaid) {
      extendSubscriptionAfterPayment(db, invoice, nowIso);
      if (invoice.purpose === 'addon') activateAddonForInvoice(db, invoice, nowIso);
    }
    audit(db, {
      actorId: recordedBy, actorRole, restaurantId: invoice.restaurant_id, action: 'payment.recorded',
      resourceType: 'invoice', resourceId: invoice.id, newValue: { amount_paise: amountPaise, method, reference, source }, requestId, ip, now: nowIso
    });
    const payment = db.get('SELECT * FROM payments WHERE id = ?', payId);
    return { payment, duplicate: false, invoice: db.get('SELECT * FROM invoices WHERE id = ?', invoice.id) };
  });
}

function activateAddonForInvoice(db, invoice, nowIso) {
  const addonRow = db.get('SELECT * FROM tenant_addons WHERE invoice_id = ?', invoice.id);
  if (!addonRow) return;
  const addon = db.get('SELECT * FROM addons WHERE code = ?', addonRow.addon_code);
  const months = addon?.duration_months || 12;
  db.run(
    "UPDATE tenant_addons SET status = 'active', started_at = ?, ends_at = ?, updated_at = ? WHERE id = ?",
    nowIso, addMonths(nowIso, months), nowIso, addonRow.id
  );
  audit(db, { actorId: null, actorRole: 'system', restaurantId: invoice.restaurant_id, action: 'addon.activated', resourceType: 'tenant_addon', resourceId: addonRow.id, newValue: { addon_code: addonRow.addon_code, ends_at: addMonths(nowIso, months) }, now: nowIso });
}

export function recordAdjustment(db, { invoiceId, type, amountPaise, reason, recordedBy, actorRole = 'platform_owner', nowIso, requestId, ip }) {
  if (!['refund', 'credit', 'adjustment'].includes(type)) throw bad('Adjustment type must be refund, credit or adjustment');
  if (!Number.isInteger(amountPaise) || amountPaise <= 0) throw bad('Adjustment amount must be a positive integer (paise)');
  return db.tx(() => {
    const invoice = db.get('SELECT * FROM invoices WHERE id = ?', invoiceId);
    if (!invoice) throw new HttpError(404, 'not_found', 'Invoice not found');
    const totals = invoiceTotals(db, invoiceId);
    if (amountPaise > totals.paid_paise - totals.adjusted_paise) {
      throw conflict('adjustment_exceeds_collected', 'Adjustment cannot exceed the net collected amount on this invoice', { net_collected_paise: totals.paid_paise - totals.adjusted_paise });
    }
    const id = newId('adj_');
    db.run('INSERT INTO adjustments (id, invoice_id, restaurant_id, type, amount_paise, reason, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      id, invoiceId, invoice.restaurant_id, type, amountPaise, reason, recordedBy, nowIso);
    audit(db, { actorId: recordedBy, actorRole, restaurantId: invoice.restaurant_id, action: 'invoice.adjustment', resourceType: 'invoice', resourceId: invoiceId, reason, newValue: { type, amount_paise: amountPaise }, requestId, ip, now: nowIso });
    return db.get('SELECT * FROM adjustments WHERE id = ?', id);
  });
}

export function planPriceFor(planVersionRow, cycleMonths) {
  const prices = parseJson(planVersionRow?.prices_json, {});
  const price = prices[String(cycleMonths)];
  if (price === undefined || price === null) return null;
  return Number(price);
}

export function periodEndFor(startIso, cycleMonths) {
  return addMonths(startIso, cycleMonths);
}
