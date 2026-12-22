import {
  newId, requireString, optionalString, toInt, toPaise, oneOf, bad, conflict, notFound, addDays, addMonths,
  parseJson, toCsv, parseDate, startOfDayIso
} from '../util.js';
import { audit, getSettings, recordUsage } from '../db.js';
import {
  computeEntitlements, assertFeature, isEnabled, planLimitsFor, monthlyUsage, planVersionView, allPublishedPlans, publishedPlanVersion
} from '../entitlements.js';
import { createInvoice, invoiceTotals, nextInvoiceNumber } from '../billing.js';
import {
  startMandateAuthorization, cancelMandate, mandateView, syncMandateFromProvider, processSandboxAuthorization
} from '../autopay.js';
import { ROLES, staffAudit } from './staff-orders.js';

const { OWNER, MANAGE, FRONT, SERVICE, REPORT, ALL } = ROLES;

function planLimit(db, rid, nowIso, key) {
  const limits = planLimitsFor(db, rid, nowIso);
  return Number(limits[key] ?? 0);
}

function parseRange(query, nowIso) {
  const to = query.to ? parseDate(query.to, 'to').slice(0, 10) : nowIso.slice(0, 10);
  const from = query.from ? parseDate(query.from, 'from').slice(0, 10) : to;
  if (from > to) throw bad('"from" date must be on or before "to" date');
  const fromIso = `${from}T00:00:00.000Z`;
  const toIso = addDays(`${to}T00:00:00.000Z`, 1);
  return { from, to, fromIso, toIso };
}

function computeSales(db, rid, range) {
  const bills = db.all('SELECT * FROM bills WHERE restaurant_id = ? AND paid_at >= ? AND paid_at < ? ORDER BY paid_at ASC', rid, range.fromIso, range.toIso);
  const totals = { bill_count: bills.length, subtotal_paise: 0, discount_paise: 0, tax_paise: 0, total_paise: 0 };
  const byMethod = {};
  for (const b of bills) {
    totals.subtotal_paise += b.subtotal_paise;
    totals.discount_paise += b.discount_paise;
    totals.tax_paise += b.tax_paise;
    totals.total_paise += b.total_paise;
    const m = b.payment_method || 'other';
    if (!byMethod[m]) byMethod[m] = { method: m, count: 0, total_paise: 0 };
    byMethod[m].count += 1;
    byMethod[m].total_paise += b.total_paise;
  }
  const orderCounts = db.all('SELECT status, COUNT(*) AS c FROM orders WHERE restaurant_id = ? AND created_at >= ? AND created_at < ? GROUP BY status', rid, range.fromIso, range.toIso);
  const orders = {};
  for (const r of orderCounts) orders[r.status] = r.c;
  const voided = db.get("SELECT COUNT(*) AS c, COALESCE(SUM(total_paise),0) AS s FROM orders WHERE restaurant_id = ? AND status = 'void' AND updated_at >= ? AND updated_at < ?", rid, range.fromIso, range.toIso);
  const rejected = db.get("SELECT COUNT(*) AS c FROM orders WHERE restaurant_id = ? AND status = 'rejected' AND updated_at >= ? AND updated_at < ?", rid, range.fromIso, range.toIso);
  const expenses = db.get("SELECT COALESCE(SUM(amount_paise),0) AS s FROM restaurant_expenses WHERE restaurant_id = ? AND status = 'active' AND expense_date >= ? AND expense_date <= ?", rid, range.from, range.to);
  return {
    bills, totals,
    payment_breakdown: Object.values(byMethod),
    orders_by_status: orders,
    void_count: voided.c, voided_value_paise: Number(voided.s || 0),
    rejected_count: rejected.c,
    expenses_paise: Number(expenses.s || 0)
  };
}

export function registerStaffExtraRoutes(r) {
  // ---------- Owner subscription, add-ons, trials and AutoPay ----------
  r.get('/api/staff/subscription', (ctx) => {
    const { db, nowIso } = ctx;
    const rid = ctx.user.restaurant_id;
    const sub = db.get('SELECT * FROM subscriptions WHERE restaurant_id = ?', rid);
    const ent = computeEntitlements(db, rid, nowIso, { detail: true });
    const pref = db.get('SELECT mode, updated_at FROM payment_preferences WHERE restaurant_id = ?', rid);
    const invoices = db.all('SELECT * FROM invoices WHERE restaurant_id = ? ORDER BY created_at DESC LIMIT 50', rid)
      .map((inv) => ({ ...inv, totals: invoiceTotals(db, inv.id) }));
    const addonsCatalog = db.all('SELECT * FROM addons WHERE active = 1 ORDER BY name ASC');
    const tenantAddons = db.all('SELECT * FROM tenant_addons WHERE restaurant_id = ? ORDER BY created_at DESC', rid);
    const mandates = db.all('SELECT * FROM mandates WHERE restaurant_id = ? ORDER BY created_at DESC', rid).map(mandateView);
    const plans = allPublishedPlans(db).map(planVersionView);
    const limits = ent.limits || {};
    const usage = {};
    for (const k of ['emails', 'whatsapp', 'sms', 'photo_imports']) usage[k] = { used: monthlyUsage(db, rid, k, nowIso), limit: Number(limits[k] ?? 0) };
    const pv = sub ? db.get('SELECT * FROM plan_versions WHERE id = ?', sub.plan_version_id) : null;
    ctx.ok({
      subscription: sub,
      plan_version: pv,
      entitlements: {
        access_allowed: ent.access_allowed, access_reason: ent.access_reason, plan_code: ent.plan_code, effective: ent.effective,
        features: ent.features, limits, grace_days: ent.grace_days
      },
      preference: pref ? pref.mode : 'manual',
      invoices,
      addons_catalog: addonsCatalog,
      tenant_addons: tenantAddons,
      trials: tenantAddons.filter((a) => a.trial_started_at),
      mandates,
      plans,
      usage
    });
  }, { auth: 'staff', roles: [OWNER, MANAGE] });

  r.post('/api/staff/subscription/preference', (ctx) => {
    const { db, body, nowIso } = ctx;
    const rid = ctx.user.restaurant_id;
    const mode = oneOf(body.mode, 'Payment preference', ['manual', 'autopay']);
    if (mode === 'autopay') {
      const active = db.get("SELECT id FROM mandates WHERE restaurant_id = ? AND status = 'active'", rid);
      if (!active) throw conflict('no_active_mandate', 'Authorize an AutoPay mandate before switching to AutoPay');
      const inv = db.get("SELECT * FROM invoices WHERE restaurant_id = ? AND status IN ('pending','failed','overdue') ORDER BY created_at DESC LIMIT 1", rid);
      if (inv) {
        const total = invoiceTotals(db, inv.id).total;
        const m = db.get('SELECT * FROM mandates WHERE id = ?', active.id);
        if (total > m.max_amount_paise) throw conflict('mandate_amount_mismatch', 'The active mandate cover amount is lower than the outstanding invoice. Re-authorize with the new amount.');
      }
    }
    db.run(`INSERT INTO payment_preferences (restaurant_id, mode, updated_by, updated_at) VALUES (?, ?, ?, ?)
            ON CONFLICT(restaurant_id) DO UPDATE SET mode = excluded.mode, updated_by = excluded.updated_by, updated_at = excluded.updated_at`, rid, mode, ctx.user.id, nowIso);
    staffAudit(ctx, { action: 'subscription.preference_changed', resourceType: 'payment_preference', resourceId: rid, newValue: { mode } });
    ctx.ok({ preference: mode });
  }, { auth: 'staff', roles: [OWNER] });

  r.post('/api/staff/subscription/trials', (ctx) => {
    const { db, body, nowIso } = ctx;
    const rid = ctx.user.restaurant_id;
    const addonCode = requireString(body.addon_code, 'Add-on', { max: 60 });
    const addon = db.get('SELECT * FROM addons WHERE code = ? AND active = 1', addonCode);
    if (!addon) throw notFound('Add-on not found');
    const ent = computeEntitlements(db, rid, nowIso, { detail: true });
    if (ent.effective[addon.feature_key]) throw conflict('already_entitled', 'This feature is already included in your current plan or add-ons');
    const prior = db.get('SELECT id FROM tenant_addons WHERE restaurant_id = ? AND addon_code = ? AND trial_started_at IS NOT NULL', rid, addonCode);
    if (prior) throw conflict('trial_already_used', 'The free trial for this add-on has already been used');
    const trialDays = toInt(addon.trial_days, 'Trial days', { min: 0, max: 90 });
    if (trialDays <= 0) throw conflict('trial_not_offered', 'This add-on does not offer a free trial');
    const id = newId('tadd_');
    const trialEndsAt = addDays(nowIso, trialDays);
    db.tx(() => {
      db.run(`INSERT INTO tenant_addons (id, restaurant_id, addon_code, feature_key, status, trial_started_at, trial_ends_at, decision, created_at, updated_at)
              VALUES (?, ?, ?, ?, 'trial', ?, ?, 'pending', ?, ?)`, id, rid, addonCode, addon.feature_key, nowIso, trialEndsAt, nowIso, nowIso);
      staffAudit(ctx, { action: 'trial.started', resourceType: 'tenant_addon', resourceId: id, newValue: { addon_code: addonCode, trial_ends_at: trialEndsAt } });
    });
    ctx.ok({ trial: db.get('SELECT * FROM tenant_addons WHERE id = ?', id), trial_ends_at: trialEndsAt }, 201);
  }, { auth: 'staff', roles: [OWNER] });

  function loadTrial(db, rid, id) {
    const t = db.get('SELECT * FROM tenant_addons WHERE id = ? AND restaurant_id = ? AND trial_started_at IS NOT NULL', id, rid);
    if (!t) throw notFound('Trial not found');
    return t;
  }

  r.get('/api/staff/subscription/trials/:id/report', (ctx) => {
    const { db, params, query, nowIso } = ctx;
    const rid = ctx.user.restaurant_id;
    const trial = loadTrial(db, rid, params.id);
    const addon = db.get('SELECT * FROM addons WHERE code = ?', trial.addon_code);
    const startIso = trial.trial_started_at;
    const endIso = trial.trial_ends_at < nowIso ? trial.trial_ends_at : nowIso;
    const range = { from: startIso.slice(0, 10), to: endIso.slice(0, 10), fromIso: startIso, toIso: endIso };
    const sales = computeSales(db, rid, range);
    const report = {
      trial_id: trial.id, addon_code: trial.addon_code, addon_name: addon?.name || trial.addon_code, feature_key: trial.feature_key,
      status: trial.status, decision: trial.decision,
      trial_started_at: trial.trial_started_at, trial_ends_at: trial.trial_ends_at,
      report_generated_at: nowIso, report_period: { from: range.from, to: range.to },
      sales: { bill_count: sales.totals.bill_count, total_paise: sales.totals.total_paise, payment_breakdown: sales.payment_breakdown },
      orders_by_status: sales.orders_by_status, void_count: sales.void_count, expenses_paise: sales.expenses_paise
    };
    const format = query.format || 'json';
    if (format === 'csv') {
      const csv = toCsv(
        [{ key: 'metric', label: 'Metric' }, { key: 'value', label: 'Value' }],
        [
          { metric: 'Add-on', value: report.addon_name }, { metric: 'Trial started', value: report.trial_started_at },
          { metric: 'Trial ends', value: report.trial_ends_at }, { metric: 'Paid bills', value: report.sales.bill_count },
          { metric: 'Sales total (paise)', value: report.sales.total_paise }, { metric: 'Voided orders', value: report.void_count },
          { metric: 'Expenses (paise)', value: report.expenses_paise }
        ]
      );
      ctx.raw(200, csv, 'text/csv; charset=utf-8', { 'content-disposition': `attachment; filename="trial-report-${trial.id}.csv"` });
      return;
    }
    if (format === 'html') {
      const html = `<!doctype html><html><head><meta charset="utf-8"><title>Trial report - ${trial.addon_code}</title>
<style>body{font-family:system-ui,sans-serif;max-width:720px;margin:24px auto;padding:0 16px;color:#1f1a17}h1{font-size:22px}table{width:100%;border-collapse:collapse;margin:16px 0}td,th{border-bottom:1px solid #ddd;padding:8px;text-align:left}@media print{.noprint{display:none}}</style></head><body>
<h1>${escapeText(report.addon_name)} — free trial report</h1>
<p>Trial period: ${report.trial_started_at} to ${report.trial_ends_at} (${report.status})</p>
<table><tr><th>Metric</th><th>Value</th></tr>
<tr><td>Paid bills</td><td>${report.sales.bill_count}</td></tr>
<tr><td>Sales total</td><td>${(report.sales.total_paise / 100).toFixed(2)}</td></tr>
<tr><td>Voided orders</td><td>${report.void_count}</td></tr>
<tr><td>Orders by status</td><td>${escapeText(JSON.stringify(report.orders_by_status))}</td></tr>
<tr><td>Expenses</td><td>${(report.expenses_paise / 100).toFixed(2)}</td></tr></table>
<p class="noprint"><button onclick="window.print()">Print report</button></p></body></html>`;
      ctx.raw(200, html, 'text/html; charset=utf-8');
      return;
    }
    ctx.ok({ report });
  }, { auth: 'staff', roles: [OWNER, MANAGE] });

  r.post('/api/staff/subscription/trials/:id/decide', (ctx) => {
    const { db, params, body, nowIso } = ctx;
    const rid = ctx.user.restaurant_id;
    const trial = loadTrial(db, rid, params.id);
    if (trial.decision !== 'pending') throw conflict('trial_already_decided', `This trial was already ${trial.decision}`);
    const decision = oneOf(body.decision, 'Decision', ['accept', 'decline']);
    if (body.accepted_terms !== true) throw bad('Accept the add-on price and duration to continue');
    const addon = db.get('SELECT * FROM addons WHERE code = ?', trial.addon_code);
    if (!addon) throw notFound('Add-on not found');
    if (decision === 'decline') {
      db.run("UPDATE tenant_addons SET decision = 'declined', decided_at = ?, status = CASE WHEN status = 'trial' THEN 'trial' ELSE status END, updated_at = ? WHERE id = ?", nowIso, nowIso, trial.id);
      staffAudit(ctx, { action: 'trial.declined', resourceType: 'tenant_addon', resourceId: trial.id, newValue: { addon_code: trial.addon_code } });
      return ctx.ok({ trial: db.get('SELECT * FROM tenant_addons WHERE id = ?', trial.id) });
    }
    // Accept: create a pending invoice for the add-on; activation happens when the invoice is paid.
    const result = db.tx(() => {
      const dueDate = addDays(nowIso, ctx.platformSettings.billing_grace_days ?? 7);
      const { invoice } = createInvoice(db, {
        restaurantId: rid, purpose: 'addon', description: `${addon.name} — ${addon.duration_months} month(s)`, planCode: null,
        amountPaise: addon.price_paise, dueDate, createdBy: ctx.user.id, nowIso, notes: `trial:${trial.id}`
      });
      db.run("UPDATE tenant_addons SET decision = 'accepted', decided_at = ?, invoice_id = ?, updated_at = ? WHERE id = ?", nowIso, invoice.id, nowIso, trial.id);
      staffAudit(ctx, { action: 'trial.accepted', resourceType: 'tenant_addon', resourceId: trial.id, newValue: { addon_code: trial.addon_code, invoice_id: invoice.id, amount_paise: addon.price_paise } });
      return invoice;
    });
    ctx.ok({ trial: db.get('SELECT * FROM tenant_addons WHERE id = ?', trial.id), invoice: { ...result, totals: invoiceTotals(db, result.id) } });
  }, { auth: 'staff', roles: [OWNER] });

  r.get('/api/staff/subscription/autopay/mandates', (ctx) => {
    const rows = ctx.db.all('SELECT * FROM mandates WHERE restaurant_id = ? ORDER BY created_at DESC', ctx.user.restaurant_id);
    ctx.ok({ items: rows.map(mandateView) });
  }, { auth: 'staff', roles: [OWNER, MANAGE] });

  r.post('/api/staff/subscription/autopay/start', (ctx) => {
    const { db, body, nowIso } = ctx;
    const rid = ctx.user.restaurant_id;
    const planCode = requireString(body.plan_code, 'Plan', { max: 40 });
    const cycleMonths = toInt(body.billing_cycle_months, 'Billing cycle', { min: 1, max: 60 });
    const out = startMandateAuthorization(db, { restaurantId: rid, planCode, cycleMonths, accepted: body.accepted === true, actorId: ctx.user.id, nowIso, env: ctx.env });
    ctx.ok({ existing: out.existing, mandate: mandateView(out.mandate), authorization_url: out.authorization_url, accepted_amount_paise: out.accepted_amount_paise, interval_months: out.interval_months, currency: out.currency || 'INR' });
  }, { auth: 'staff', roles: [OWNER] });

  r.get('/api/staff/subscription/autopay/authorize', (ctx) => {
    const { db, query } = ctx;
    const ref = requireString(query.ref, 'Mandate reference', { max: 100 });
    const m = db.get('SELECT * FROM mandates WHERE provider_ref = ? AND restaurant_id = ?', ref, ctx.user.restaurant_id);
    if (!m) throw notFound('Mandate authorization not found');
    const pv = db.get('SELECT * FROM plan_versions WHERE id = ?', m.plan_version_id);
    ctx.ok({ mandate: mandateView(m), plan_name: pv?.name || m.plan_code, plan_code: m.plan_code, provider: m.provider });
  }, { auth: 'staff', roles: [OWNER] });

  r.post('/api/staff/subscription/autopay/authorize', (ctx) => {
    const { db, body, nowIso } = ctx;
    const ref = requireString(body.ref, 'Mandate reference', { max: 100 });
    const decision = oneOf(body.decision, 'Decision', ['approve', 'decline']);
    const m = db.get('SELECT * FROM mandates WHERE provider_ref = ? AND restaurant_id = ?', ref, ctx.user.restaurant_id);
    if (!m) throw notFound('Mandate authorization not found');
    const out = processSandboxAuthorization(db, { providerRef: ref, decision, actorId: ctx.user.id, nowIso });
    ctx.ok({ status: out.status, mandate: mandateView(out.mandate) });
  }, { auth: 'staff', roles: [OWNER] });

  r.post('/api/staff/subscription/autopay/cancel', (ctx) => {
    const { db, body, nowIso } = ctx;
    if (body.confirm !== true) throw bad('Confirm cancelling AutoPay');
    const m = db.get("SELECT * FROM mandates WHERE restaurant_id = ? AND status IN ('pending','active','paused') ORDER BY created_at DESC LIMIT 1", ctx.user.restaurant_id);
    if (!m) throw conflict('no_active_mandate', 'There is no active AutoPay mandate to cancel');
    const out = cancelMandate(db, { mandateId: m.id, reason: optionalString(body.reason, 'Reason', { max: 300 }), actorId: ctx.user.id, actorRole: 'owner', nowIso });
    db.run("UPDATE provider_state SET state_json = ?, updated_at = ? WHERE provider_ref = ?", JSON.stringify({ status: 'cancelled' }), nowIso, out.provider_ref);
    ctx.ok({ mandate: mandateView(out), preference: 'manual' });
  }, { auth: 'staff', roles: [OWNER] });

  r.post('/api/staff/subscription/autopay/query', (ctx) => {
    const m = ctx.db.get('SELECT * FROM mandates WHERE restaurant_id = ? ORDER BY created_at DESC LIMIT 1', ctx.user.restaurant_id);
    if (!m) throw conflict('no_mandate', 'No AutoPay mandate exists to query');
    const out = syncMandateFromProvider(ctx.db, { mandateId: m.id, nowIso: ctx.nowIso, env: ctx.env });
    ctx.ok({ ...out, mandate: mandateView(ctx.db.get('SELECT * FROM mandates WHERE id = ?', m.id)) });
  }, { auth: 'staff', roles: [OWNER] });

  // ---------- Reports ----------
  r.get('/api/staff/reports/summary', (ctx) => {
    const { db, query, nowIso } = ctx;
    const rid = ctx.user.restaurant_id;
    assertFeature(db, rid, 'reports_basic', nowIso);
    const range = parseRange(query, nowIso);
    const sales = computeSales(db, rid, range);
    ctx.ok({
      range: { from: range.from, to: range.to },
      totals: sales.totals, payment_breakdown: sales.payment_breakdown, orders_by_status: sales.orders_by_status,
      void_count: sales.void_count, rejected_count: sales.rejected_count, expenses_paise: sales.expenses_paise,
      net_after_expenses_paise: sales.totals.total_paise - sales.expenses_paise
    });
  }, { auth: 'staff', roles: REPORT });

  r.get('/api/staff/reports/detailed', (ctx) => {
    const { db, query, nowIso } = ctx;
    const rid = ctx.user.restaurant_id;
    assertFeature(db, rid, 'reports_basic', nowIso);
    assertFeature(db, rid, 'reports_detailed', nowIso);
    const range = parseRange(query, nowIso);
    const sales = computeSales(db, rid, range);
    const items = db.all(
      `SELECT oi.name_snapshot AS name, SUM(oi.qty) AS qty, SUM(oi.line_total_paise) AS total_paise
       FROM order_items oi JOIN orders o ON o.id = oi.order_id
       WHERE o.restaurant_id = ? AND o.status = 'settled' AND o.settled_at >= ? AND o.settled_at < ?
       GROUP BY oi.name_snapshot ORDER BY qty DESC`, rid, range.fromIso, range.toIso
    );
    const hourly = db.all(
      `SELECT substr(paid_at, 12, 2) AS hour, COUNT(*) AS bills, SUM(total_paise) AS total_paise
       FROM bills WHERE restaurant_id = ? AND paid_at >= ? AND paid_at < ? GROUP BY substr(paid_at, 12, 2) ORDER BY hour`, rid, range.fromIso, range.toIso
    );
    const staffRows = db.all(
      `SELECT COALESCE(u.name, 'Unknown') AS staff, b.created_by AS user_id, COUNT(*) AS bills, SUM(b.total_paise) AS total_paise
       FROM bills b LEFT JOIN users u ON u.id = b.created_by
       WHERE b.restaurant_id = ? AND b.paid_at >= ? AND b.paid_at < ? GROUP BY b.created_by ORDER BY bills DESC`, rid, range.fromIso, range.toIso
    );
    const auditDetailed = isEnabled(db, rid, 'audit_detailed', nowIso);
    const voids = db.all(
      `SELECT o.id, o.number, o.total_paise, o.void_reason, o.voided_at, o.updated_at, u.name AS voided_by_name
       FROM orders o LEFT JOIN users u ON u.id = o.voided_by
       WHERE o.restaurant_id = ? AND o.status = 'void' AND o.updated_at >= ? AND o.updated_at < ? ORDER BY o.updated_at DESC`, rid, range.fromIso, range.toIso
    );
    const discounts = db.all(
      `SELECT b.id, b.bill_number, b.discount_paise, b.discount_reason, b.paid_at, u.name AS created_by_name
       FROM bills b LEFT JOIN users u ON u.id = b.created_by
       WHERE b.restaurant_id = ? AND b.discount_paise > 0 AND b.paid_at >= ? AND b.paid_at < ? ORDER BY b.paid_at DESC`, rid, range.fromIso, range.toIso
    );
    ctx.ok({
      range: { from: range.from, to: range.to },
      totals: sales.totals,
      items: items.map((i) => ({ ...i, qty: Number(i.qty), total_paise: Number(i.total_paise) })),
      hourly: hourly.map((h) => ({ ...h, bills: Number(h.bills), total_paise: Number(h.total_paise) })),
      staff: staffRows.map((s) => ({ ...s, bills: Number(s.bills), total_paise: Number(s.total_paise) })),
      voids: auditDetailed ? voids : { gated: true, reason: 'feature_not_entitled', feature: 'audit_detailed', count: voids.length },
      discounts: auditDetailed ? discounts : { gated: true, reason: 'feature_not_entitled', feature: 'audit_detailed', count: discounts.length }
    });
  }, { auth: 'staff', roles: REPORT });

  r.get('/api/staff/reports/export.csv', (ctx) => {
    const { db, query, nowIso } = ctx;
    const rid = ctx.user.restaurant_id;
    assertFeature(db, rid, 'reports_basic', nowIso);
    const type = oneOf(query.type || 'summary', 'Export type', ['summary', 'payments', 'items', 'voids', 'discounts', 'expenses']);
    if (['items', 'voids', 'discounts'].includes(type)) assertFeature(db, rid, 'reports_detailed', nowIso);
    if (type === 'voids') assertFeature(db, rid, 'audit_detailed', nowIso);
    const range = parseRange(query, nowIso);
    const sales = computeSales(db, rid, range);
    let csv = '';
    if (type === 'summary') {
      csv = toCsv([{ key: 'metric', label: 'Metric' }, { key: 'value', label: 'Value' }], [
        { metric: 'From', value: range.from }, { metric: 'To', value: range.to },
        { metric: 'Paid bills', value: sales.totals.bill_count }, { metric: 'Subtotal (paise)', value: sales.totals.subtotal_paise },
        { metric: 'Discount (paise)', value: sales.totals.discount_paise }, { metric: 'Tax (paise)', value: sales.totals.tax_paise },
        { metric: 'Total (paise)', value: sales.totals.total_paise }, { metric: 'Voided orders', value: sales.void_count },
        { metric: 'Rejected orders', value: sales.rejected_count }, { metric: 'Expenses (paise)', value: sales.expenses_paise }
      ]);
    } else if (type === 'payments') {
      csv = toCsv([{ key: 'method', label: 'Method' }, { key: 'count', label: 'Bills' }, { key: 'total_paise', label: 'Total (paise)' }], sales.payment_breakdown);
    } else if (type === 'items') {
      const items = db.all(
        `SELECT oi.name_snapshot AS name, SUM(oi.qty) AS qty, SUM(oi.line_total_paise) AS total_paise
         FROM order_items oi JOIN orders o ON o.id = oi.order_id
         WHERE o.restaurant_id = ? AND o.status = 'settled' AND o.settled_at >= ? AND o.settled_at < ?
         GROUP BY oi.name_snapshot ORDER BY qty DESC`, rid, range.fromIso, range.toIso
      );
      csv = toCsv([{ key: 'name', label: 'Item' }, { key: 'qty', label: 'Quantity sold' }, { key: 'total_paise', label: 'Total (paise)' }], items);
    } else if (type === 'voids') {
      const voids = db.all(
        `SELECT o.created_at, o.void_reason, o.total_paise, u.name AS voided_by FROM orders o LEFT JOIN users u ON u.id = o.voided_by
         WHERE o.restaurant_id = ? AND o.status = 'void' AND o.updated_at >= ? AND o.updated_at < ? ORDER BY o.updated_at DESC`, rid, range.fromIso, range.toIso
      );
      csv = toCsv([{ key: 'created_at', label: 'Order created' }, { key: 'voided_by', label: 'Voided by' }, { key: 'void_reason', label: 'Reason' }, { key: 'total_paise', label: 'Value (paise)' }], voids);
    } else if (type === 'discounts') {
      const rows = db.all(
        `SELECT b.bill_number, b.paid_at, b.discount_paise, b.discount_reason, u.name AS created_by FROM bills b LEFT JOIN users u ON u.id = b.created_by
         WHERE b.restaurant_id = ? AND b.discount_paise > 0 AND b.paid_at >= ? AND b.paid_at < ? ORDER BY b.paid_at DESC`, rid, range.fromIso, range.toIso
      );
      csv = toCsv([{ key: 'bill_number', label: 'Bill' }, { key: 'paid_at', label: 'Paid at' }, { key: 'created_by', label: 'Staff' }, { key: 'discount_paise', label: 'Discount (paise)' }, { key: 'discount_reason', label: 'Reason' }], rows);
    } else {
      const rows = db.all("SELECT expense_date, category, amount_paise, notes, status FROM restaurant_expenses WHERE restaurant_id = ? AND expense_date >= ? AND expense_date <= ? ORDER BY expense_date ASC", rid, range.from, range.to);
      csv = toCsv([{ key: 'expense_date', label: 'Date' }, { key: 'category', label: 'Category' }, { key: 'amount_paise', label: 'Amount (paise)' }, { key: 'notes', label: 'Notes' }, { key: 'status', label: 'Status' }], rows);
    }
    ctx.raw(200, csv, 'text/csv; charset=utf-8', { 'content-disposition': `attachment; filename="menvilo-${type}-${range.from}-to-${range.to}.csv"` });
    return;
  }, { auth: 'staff', roles: REPORT });

  // ---------- Inventory ----------
  function requireInventory(ctx) {
    assertFeature(ctx.db, ctx.user.restaurant_id, 'inventory', ctx.nowIso);
  }
  r.get('/api/staff/inventory', (ctx) => {
    const { db, nowIso } = ctx;
    requireInventory(ctx);
    const rid = ctx.user.restaurant_id;
    const items = db.all('SELECT * FROM inventory_items WHERE restaurant_id = ? ORDER BY name ASC', rid);
    const movements = db.all('SELECT * FROM inventory_movements WHERE restaurant_id = ? ORDER BY created_at DESC LIMIT 100', rid);
    ctx.ok({ items, movements, limits: { inventories: planLimit(db, rid, nowIso, 'inventories') } });
  }, { auth: 'staff', roles: [OWNER, MANAGE, 'kitchen'] });

  r.post('/api/staff/inventory/items', (ctx) => {
    const { db, body, nowIso } = ctx;
    requireInventory(ctx);
    const rid = ctx.user.restaurant_id;
    const name = requireString(body.name, 'Item name', { max: 120 });
    const unit = requireString(body.unit, 'Unit', { max: 20 });
    const lowStock = body.low_stock_milli === undefined || body.low_stock_milli === null || body.low_stock_milli === '' ? null : toInt(body.low_stock_milli, 'Low stock level', { min: 0, max: 1e12 });
    const opening = body.opening_stock_milli === undefined ? 0 : toInt(body.opening_stock_milli, 'Opening stock', { min: 0, max: 1e12 });
    const id = newId('inv_');
    db.tx(() => {
      db.run('INSERT INTO inventory_items (id, restaurant_id, name, unit, stock_milli, low_stock_milli, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)', id, rid, name, unit, opening, lowStock, nowIso);
      if (opening > 0) db.run('INSERT INTO inventory_movements (id, restaurant_id, item_id, delta_milli, reason, ref_type, ref_id, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)', newId('imv_'), rid, id, opening, 'opening', 'manual', null, ctx.user.id, nowIso);
      staffAudit(ctx, { action: 'inventory.item_created', resourceType: 'inventory_item', resourceId: id, newValue: { name, unit, opening } });
    });
    ctx.ok({ item: db.get('SELECT * FROM inventory_items WHERE id = ?', id) }, 201);
  }, { auth: 'staff', roles: MANAGE });

  r.put('/api/staff/inventory/items/:id', (ctx) => {
    const { db, params, body, nowIso } = ctx;
    requireInventory(ctx);
    const rid = ctx.user.restaurant_id;
    const item = db.get('SELECT * FROM inventory_items WHERE id = ? AND restaurant_id = ?', params.id, rid);
    if (!item) throw notFound('Inventory item not found');
    const name = body.name === undefined ? item.name : requireString(body.name, 'Item name', { max: 120 });
    const unit = body.unit === undefined ? item.unit : requireString(body.unit, 'Unit', { max: 20 });
    const lowStock = body.low_stock_milli === undefined ? item.low_stock_milli : (body.low_stock_milli === null || body.low_stock_milli === '' ? null : toInt(body.low_stock_milli, 'Low stock level', { min: 0, max: 1e12 }));
    db.run('UPDATE inventory_items SET name = ?, unit = ?, low_stock_milli = ? WHERE id = ?', name, unit, lowStock, item.id);
    staffAudit(ctx, { action: 'inventory.item_updated', resourceType: 'inventory_item', resourceId: item.id, oldValue: { name: item.name }, newValue: { name, unit } });
    ctx.ok({ item: db.get('SELECT * FROM inventory_items WHERE id = ?', item.id) });
  }, { auth: 'staff', roles: MANAGE });

  r.post('/api/staff/inventory/movements', (ctx) => {
    const { db, body, nowIso } = ctx;
    requireInventory(ctx);
    const rid = ctx.user.restaurant_id;
    const itemId = requireString(body.item_id, 'Item', { max: 80 });
    const type = oneOf(body.type, 'Movement type', ['inward', 'waste', 'adjustment']);
    const qtyMilli = toInt(body.quantity_milli, 'Quantity (milli-units)', { min: 1, max: 1e12 });
    const reason = optionalString(body.reason, 'Reason', { max: 200 }) || type;
    const movement = db.tx(() => {
      const item = db.get('SELECT * FROM inventory_items WHERE id = ? AND restaurant_id = ?', itemId, rid);
      if (!item) throw notFound('Inventory item not found');
      const delta = type === 'inward' ? qtyMilli : type === 'waste' ? -qtyMilli : qtyMilli;
      const nextStock = item.stock_milli + delta;
      if (nextStock < 0) throw conflict('insufficient_stock', `Only ${item.stock_milli} milli-${item.unit} in stock`);
      db.run('UPDATE inventory_items SET stock_milli = ? WHERE id = ?', nextStock, item.id);
      const mid = newId('imv_');
      db.run('INSERT INTO inventory_movements (id, restaurant_id, item_id, delta_milli, reason, ref_type, ref_id, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)', mid, rid, item.id, delta, reason, 'manual', null, ctx.user.id, nowIso);
      staffAudit(ctx, { action: 'inventory.movement', resourceType: 'inventory_item', resourceId: item.id, newValue: { type, delta_milli: delta, reason, stock_after: nextStock } });
      return db.get('SELECT * FROM inventory_movements WHERE id = ?', mid);
    });
    ctx.ok({ movement, item: db.get('SELECT * FROM inventory_items WHERE id = ?', itemId) }, 201);
  }, { auth: 'staff', roles: MANAGE });

  r.get('/api/staff/inventory/recipes', (ctx) => {
    requireInventory(ctx);
    const rid = ctx.user.restaurant_id;
    const rows = ctx.db.all('SELECT r.*, m.name AS menu_item_name, i.name AS inventory_item_name FROM recipes r JOIN menu_items m ON m.id = r.menu_item_id JOIN inventory_items i ON i.id = r.inventory_item_id WHERE r.restaurant_id = ? ORDER BY r.menu_item_id', rid);
    ctx.ok({ items: rows });
  }, { auth: 'staff', roles: [OWNER, MANAGE, 'kitchen'] });

  r.put('/api/staff/inventory/recipes/:menuItemId', (ctx) => {
    const { db, params, body, nowIso } = ctx;
    requireInventory(ctx);
    const rid = ctx.user.restaurant_id;
    const menuItem = db.get('SELECT * FROM menu_items WHERE id = ? AND restaurant_id = ?', params.menuItemId, rid);
    if (!menuItem) throw notFound('Menu item not found');
    if (!Array.isArray(body.lines)) throw bad('lines must be an array');
    const lines = body.lines.map((l) => {
      const inv = db.get('SELECT * FROM inventory_items WHERE id = ? AND restaurant_id = ?', requireString(l.inventory_item_id, 'Inventory item', { max: 80 }), rid);
      if (!inv) throw bad('Inventory item not found in this restaurant');
      return { inventory_item_id: inv.id, qty_milli: toInt(l.qty_milli, 'Quantity (milli-units)', { min: 1, max: 1e12 }) };
    });
    db.tx(() => {
      db.run('DELETE FROM recipes WHERE restaurant_id = ? AND menu_item_id = ?', rid, menuItem.id);
      for (const l of lines) db.run('INSERT INTO recipes (id, restaurant_id, menu_item_id, inventory_item_id, qty_milli) VALUES (?, ?, ?, ?, ?)', newId('rcp_'), rid, menuItem.id, l.inventory_item_id, l.qty_milli);
      staffAudit(ctx, { action: 'inventory.recipe_updated', resourceType: 'recipe', resourceId: menuItem.id, newValue: { lines: lines.length } });
    });
    ctx.ok({ recipe: db.all('SELECT * FROM recipes WHERE restaurant_id = ? AND menu_item_id = ?', rid, menuItem.id) });
  }, { auth: 'staff', roles: MANAGE });

  // ---------- Expenses ----------
  function requireExpenses(ctx) { assertFeature(ctx.db, ctx.user.restaurant_id, 'expenses', ctx.nowIso); }
  r.get('/api/staff/expenses', (ctx) => {
    requireExpenses(ctx);
    const rows = ctx.db.all('SELECT * FROM restaurant_expenses WHERE restaurant_id = ? ORDER BY expense_date DESC, created_at DESC LIMIT 300', ctx.user.restaurant_id);
    ctx.ok({ items: rows });
  }, { auth: 'staff', roles: MANAGE });

  r.post('/api/staff/expenses', (ctx) => {
    const { db, body, nowIso } = ctx;
    requireExpenses(ctx);
    const rid = ctx.user.restaurant_id;
    const category = requireString(body.category, 'Category', { max: 80 });
    const amountPaise = toPaise(body.amount_paise, 'Amount');
    if (amountPaise <= 0) throw bad('Amount must be greater than zero');
    const expenseDate = body.expense_date ? parseDate(body.expense_date, 'Expense date').slice(0, 10) : nowIso.slice(0, 10);
    const notes = optionalString(body.notes, 'Notes', { max: 500 });
    const id = newId('exp_');
    db.run('INSERT INTO restaurant_expenses (id, restaurant_id, category, amount_paise, expense_date, notes, status, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)', id, rid, category, amountPaise, expenseDate, notes, 'active', ctx.user.id, nowIso);
    staffAudit(ctx, { action: 'expense.created', resourceType: 'expense', resourceId: id, newValue: { category, amount_paise: amountPaise, expense_date: expenseDate } });
    ctx.ok({ expense: db.get('SELECT * FROM restaurant_expenses WHERE id = ?', id) }, 201);
  }, { auth: 'staff', roles: MANAGE });

  r.put('/api/staff/expenses/:id', (ctx) => {
    const { db, params, body } = ctx;
    requireExpenses(ctx);
    const rid = ctx.user.restaurant_id;
    const exp = db.get('SELECT * FROM restaurant_expenses WHERE id = ? AND restaurant_id = ?', params.id, rid);
    if (!exp) throw notFound('Expense not found');
    if (exp.status === 'void') throw conflict('expense_void', 'Voided expenses cannot be edited');
    const category = body.category === undefined ? exp.category : requireString(body.category, 'Category', { max: 80 });
    const amountPaise = body.amount_paise === undefined ? exp.amount_paise : toPaise(body.amount_paise, 'Amount');
    if (amountPaise <= 0) throw bad('Amount must be greater than zero');
    const expenseDate = body.expense_date === undefined ? exp.expense_date : parseDate(body.expense_date, 'Expense date').slice(0, 10);
    const notes = body.notes === undefined ? exp.notes : optionalString(body.notes, 'Notes', { max: 500 });
    db.run('UPDATE restaurant_expenses SET category = ?, amount_paise = ?, expense_date = ?, notes = ? WHERE id = ?', category, amountPaise, expenseDate, notes, exp.id);
    staffAudit(ctx, { action: 'expense.updated', resourceType: 'expense', resourceId: exp.id, oldValue: { amount_paise: exp.amount_paise }, newValue: { amount_paise: amountPaise } });
    ctx.ok({ expense: db.get('SELECT * FROM restaurant_expenses WHERE id = ?', exp.id) });
  }, { auth: 'staff', roles: MANAGE });

  r.post('/api/staff/expenses/:id/void', (ctx) => {
    const { db, params, body } = ctx;
    requireExpenses(ctx);
    const rid = ctx.user.restaurant_id;
    const exp = db.get('SELECT * FROM restaurant_expenses WHERE id = ? AND restaurant_id = ?', params.id, rid);
    if (!exp) throw notFound('Expense not found');
    if (exp.status === 'void') throw conflict('already_void', 'Expense is already void');
    const reason = requireString(body.reason, 'Void reason', { max: 300 });
    db.run("UPDATE restaurant_expenses SET status = 'void', void_reason = ? WHERE id = ?", reason, exp.id);
    staffAudit(ctx, { action: 'expense.voided', resourceType: 'expense', resourceId: exp.id, oldValue: { amount_paise: exp.amount_paise }, newValue: { reason } });
    ctx.ok({ expense: db.get('SELECT * FROM restaurant_expenses WHERE id = ?', exp.id) });
  }, { auth: 'staff', roles: MANAGE });

  // ---------- Customers & loyalty ----------
  function requireCrm(ctx) { assertFeature(ctx.db, ctx.user.restaurant_id, 'crm_loyalty', ctx.nowIso); }
  r.get('/api/staff/customers', (ctx) => {
    requireCrm(ctx);
    const q = optionalString(ctx.query.q, 'Search', { max: 80 });
    const rows = q
      ? ctx.db.all('SELECT * FROM customers WHERE restaurant_id = ? AND (phone LIKE ? OR name LIKE ?) ORDER BY updated_at DESC LIMIT 100', ctx.user.restaurant_id, `%${q}%`, `%${q}%`)
      : ctx.db.all('SELECT * FROM customers WHERE restaurant_id = ? ORDER BY updated_at DESC LIMIT 100', ctx.user.restaurant_id);
    ctx.ok({ items: rows.map((c) => ({ ...c, consent: Boolean(c.consent) })) });
  }, { auth: 'staff', roles: MANAGE });

  r.get('/api/staff/customers/:id', (ctx) => {
    requireCrm(ctx);
    const c = ctx.db.get('SELECT * FROM customers WHERE id = ? AND restaurant_id = ?', ctx.params.id, ctx.user.restaurant_id);
    if (!c) throw notFound('Customer not found');
    const bills = ctx.db.all('SELECT id, bill_number, total_paise, paid_at, payment_method FROM bills WHERE restaurant_id = ? AND customer_name = ? ORDER BY paid_at DESC LIMIT 50', ctx.user.restaurant_id, c.name || '');
    ctx.ok({ customer: { ...c, consent: Boolean(c.consent) }, bills });
  }, { auth: 'staff', roles: MANAGE });

  r.patch('/api/staff/customers/:id', (ctx) => {
    const { db, params, body, nowIso } = ctx;
    requireCrm(ctx);
    const c = db.get('SELECT * FROM customers WHERE id = ? AND restaurant_id = ?', params.id, ctx.user.restaurant_id);
    if (!c) throw notFound('Customer not found');
    const consent = body.consent === undefined ? c.consent : (body.consent ? 1 : 0);
    const name = body.name === undefined ? c.name : optionalString(body.name, 'Name', { max: 120 });
    const email = body.email === undefined ? c.email : optionalString(body.email, 'Email', { max: 254 });
    db.run('UPDATE customers SET consent = ?, name = ?, email = ?, updated_at = ? WHERE id = ?', consent, name, email, nowIso, c.id);
    staffAudit(ctx, { action: 'customer.updated', resourceType: 'customer', resourceId: c.id, newValue: { consent: Boolean(consent) } });
    ctx.ok({ customer: { ...db.get('SELECT * FROM customers WHERE id = ?', c.id), consent: Boolean(consent) } });
  }, { auth: 'staff', roles: MANAGE });

  // ---------- Reservations ----------
  function requireReservations(ctx) { assertFeature(ctx.db, ctx.user.restaurant_id, 'reservations', ctx.nowIso); }
  const ACTIVE_RES = ['requested', 'confirmed', 'seated'];
  function checkReservationConflict(db, rid, { tableId, date, startTime, endTime, excludeId = null }) {
    if (!tableId) return;
    const rows = db.all(`SELECT * FROM reservations WHERE restaurant_id = ? AND table_id = ? AND date = ? AND status IN ('requested','confirmed','seated')`, rid, tableId, date);
    for (const row of rows) {
      if (excludeId && row.id === excludeId) continue;
      if (row.start_time < endTime && startTime < row.end_time) throw conflict('reservation_conflict', `Table already reserved ${row.start_time}–${row.end_time}`);
    }
  }
  r.get('/api/staff/reservations', (ctx) => {
    requireReservations(ctx);
    const date = ctx.query.date ? parseDate(ctx.query.date, 'Date').slice(0, 10) : null;
    const rows = date
      ? ctx.db.all('SELECT * FROM reservations WHERE restaurant_id = ? AND date = ? ORDER BY start_time ASC', ctx.user.restaurant_id, date)
      : ctx.db.all('SELECT * FROM reservations WHERE restaurant_id = ? AND date >= ? ORDER BY date ASC, start_time ASC LIMIT 200', ctx.user.restaurant_id, ctx.nowIso.slice(0, 10));
    ctx.ok({ items: rows });
  }, { auth: 'staff', roles: SERVICE });

  r.post('/api/staff/reservations', (ctx) => {
    const { db, body, nowIso } = ctx;
    requireReservations(ctx);
    const rid = ctx.user.restaurant_id;
    const date = parseDate(body.date, 'Date').slice(0, 10);
    const startTime = requireString(body.start_time, 'Start time', { max: 5 });
    const endTime = requireString(body.end_time, 'End time', { max: 5 });
    if (!/^\d{2}:\d{2}$/.test(startTime) || !/^\d{2}:\d{2}$/.test(endTime) || startTime >= endTime) throw bad('End time must be after start time (HH:MM)');
    const partySize = toInt(body.party_size, 'Party size', { min: 1, max: 200 });
    const guestName = requireString(body.guest_name, 'Guest name', { max: 120 });
    const phone = optionalString(body.phone, 'Phone', { max: 30 });
    const note = optionalString(body.note, 'Note', { max: 500 });
    let tableId = optionalString(body.table_id, 'Table', { max: 80 });
    if (tableId) {
      const t = db.get('SELECT id FROM dining_tables WHERE id = ? AND restaurant_id = ?', tableId, rid);
      if (!t) throw bad('Table not found in this restaurant');
    }
    checkReservationConflict(db, rid, { tableId, date, startTime, endTime });
    const id = newId('res_');
    db.run('INSERT INTO reservations (id, restaurant_id, table_id, date, start_time, end_time, party_size, guest_name, phone, note, status, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      id, rid, tableId, date, startTime, endTime, partySize, guestName, phone, note, 'requested', ctx.user.id, nowIso, nowIso);
    staffAudit(ctx, { action: 'reservation.created', resourceType: 'reservation', resourceId: id, newValue: { date, startTime, endTime, partySize, tableId } });
    ctx.ok({ reservation: db.get('SELECT * FROM reservations WHERE id = ?', id) }, 201);
  }, { auth: 'staff', roles: MANAGE });

  r.put('/api/staff/reservations/:id', (ctx) => {
    const { db, params, body, nowIso } = ctx;
    requireReservations(ctx);
    const rid = ctx.user.restaurant_id;
    const res = db.get('SELECT * FROM reservations WHERE id = ? AND restaurant_id = ?', params.id, rid);
    if (!res) throw notFound('Reservation not found');
    const date = body.date === undefined ? res.date : parseDate(body.date, 'Date').slice(0, 10);
    const startTime = body.start_time === undefined ? res.start_time : requireString(body.start_time, 'Start time', { max: 5 });
    const endTime = body.end_time === undefined ? res.end_time : requireString(body.end_time, 'End time', { max: 5 });
    if (startTime >= endTime) throw bad('End time must be after start time (HH:MM)');
    const partySize = body.party_size === undefined ? res.party_size : toInt(body.party_size, 'Party size', { min: 1, max: 200 });
    const guestName = body.guest_name === undefined ? res.guest_name : requireString(body.guest_name, 'Guest name', { max: 120 });
    const phone = body.phone === undefined ? res.phone : optionalString(body.phone, 'Phone', { max: 30 });
    const note = body.note === undefined ? res.note : optionalString(body.note, 'Note', { max: 500 });
    let tableId = body.table_id === undefined ? res.table_id : optionalString(body.table_id, 'Table', { max: 80 });
    if (tableId && tableId !== res.table_id) {
      const t = db.get('SELECT id FROM dining_tables WHERE id = ? AND restaurant_id = ?', tableId, rid);
      if (!t) throw bad('Table not found in this restaurant');
    }
    if (ACTIVE_RES.includes(res.status)) checkReservationConflict(db, rid, { tableId, date, startTime, endTime, excludeId: res.id });
    db.run('UPDATE reservations SET table_id = ?, date = ?, start_time = ?, end_time = ?, party_size = ?, guest_name = ?, phone = ?, note = ?, updated_at = ? WHERE id = ?',
      tableId, date, startTime, endTime, partySize, guestName, phone, note, nowIso, res.id);
    staffAudit(ctx, { action: 'reservation.updated', resourceType: 'reservation', resourceId: res.id, oldValue: { date: res.date, start_time: res.start_time }, newValue: { date, start_time: startTime } });
    ctx.ok({ reservation: db.get('SELECT * FROM reservations WHERE id = ?', res.id) });
  }, { auth: 'staff', roles: MANAGE });

  r.post('/api/staff/reservations/:id/status', (ctx) => {
    const { db, params, body, nowIso } = ctx;
    requireReservations(ctx);
    const rid = ctx.user.restaurant_id;
    const res = db.get('SELECT * FROM reservations WHERE id = ? AND restaurant_id = ?', params.id, rid);
    if (!res) throw notFound('Reservation not found');
    const status = oneOf(body.status, 'Status', ['requested', 'confirmed', 'seated', 'cancelled', 'no_show']);
    if (status !== res.status && ['requested', 'confirmed', 'seated'].includes(status)) {
      checkReservationConflict(db, rid, { tableId: res.table_id, date: res.date, startTime: res.start_time, endTime: res.end_time, excludeId: res.id });
    }
    db.run('UPDATE reservations SET status = ?, updated_at = ? WHERE id = ?', status, nowIso, res.id);
    staffAudit(ctx, { action: 'reservation.status_changed', resourceType: 'reservation', resourceId: res.id, oldValue: { status: res.status }, newValue: { status } });
    ctx.ok({ reservation: db.get('SELECT * FROM reservations WHERE id = ?', res.id) });
  }, { auth: 'staff', roles: SERVICE });

  // ---------- Restaurant audit ----------
  r.get('/api/staff/audit', (ctx) => {
    const { db, query, nowIso } = ctx;
    const rid = ctx.user.restaurant_id;
    assertFeature(db, rid, 'audit_detailed', nowIso);
    const limit = Math.min(200, Math.max(1, Number(query.limit) || 50));
    const offset = Math.max(0, Number(query.offset) || 0);
    const rows = db.all('SELECT id, actor_id, actor_role, action, resource_type, resource_id, old_value, new_value, reason, created_at FROM audit_events WHERE restaurant_id = ? ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?', rid, limit, offset);
    const total = db.get('SELECT COUNT(*) AS c FROM audit_events WHERE restaurant_id = ?', rid).c;
    ctx.ok({ items: rows.map((a) => ({ ...a, old_value: parseJson(a.old_value), new_value: parseJson(a.new_value) })), total, limit, offset });
  }, { auth: 'staff', roles: OWNER });
}

function escapeText(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
