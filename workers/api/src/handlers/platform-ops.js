import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {
  newId, requireString, optionalString, toInt, toPaise, oneOf, bad, conflict, notFound, addDays, parseJson, toCsv, maskMiddle, redact, sha256, startOfDayIso
} from '../util.js';
import { audit, getPlatformSettings, setPlatformSetting, getSettings, recordUsage, DEFAULT_PLATFORM_SETTINGS } from '../db.js';
import { verifyCurrentPassword, createPasswordResetToken, publicUser } from '../auth.js';
import { expireAddons, monthlyUsage, planLimitsFor, checkQuota } from '../entitlements.js';
import { ensurePeriodInvoice, createInvoice, applyPayment, recordAdjustment, invoiceTotals } from '../billing.js';
import { scheduleCollection, providerName } from '../autopay.js';
import { USAGE_METRICS, PLAN_CODES } from '../../../../packages/feature-catalog/index.js';
import { platformAudit } from './platform.js';
import { registerPlatformDataRoutes } from './platform-data.js';

function requireReauth(ctx, password) {
  verifyCurrentPassword(ctx.db, ctx.user, password);
}

function dateRange(ctx, defaultDays = 30) {
  const to = ctx.query.to || ctx.nowIso;
  const from = ctx.query.from || addDays(ctx.nowIso, -defaultDays);
  return { from, to };
}

export function registerPlatformOps(helpers) {
  const r = helpers;

  // ---------- P08 Billing & Finance ----------
  r.get('/api/platform/billing/summary', (ctx) => {
    const { db, nowIso } = ctx;
    const { from, to } = dateRange(ctx);
    const payments = db.all("SELECT method, amount_paise, paid_at FROM payments WHERE status = 'confirmed' AND paid_at >= ? AND paid_at <= ?", from, to);
    const byMethod = {};
    let collected = 0;
    for (const p of payments) { collected += p.amount_paise; byMethod[p.method] = (byMethod[p.method] || 0) + p.amount_paise; }
    const adj = db.get("SELECT COALESCE(SUM(CASE WHEN type IN ('refund','credit') THEN amount_paise ELSE 0 END),0) AS refunds, COALESCE(SUM(CASE WHEN type = 'adjustment' THEN amount_paise ELSE 0 END),0) AS adjustments FROM adjustments WHERE created_at >= ? AND created_at <= ?", from, to);
    const expenses = db.all("SELECT category, COALESCE(SUM(amount_paise),0) AS total FROM platform_expenses WHERE status = 'active' AND expense_date >= ? AND expense_date <= ? GROUP BY category", from.slice(0, 10), to.slice(0, 10));
    const expenseTotal = expenses.reduce((s, e) => s + e.total, 0);
    const outstanding = db.get("SELECT COALESCE(SUM(total_paise),0) AS total, COUNT(*) AS c FROM invoices WHERE status IN ('pending','partial','failed')");
    const invoicesByStatus = db.all('SELECT status, COUNT(*) AS c, COALESCE(SUM(total_paise),0) AS total FROM invoices GROUP BY status');
    ctx.ok({
      range: { from, to },
      collected_paise: collected, by_method: byMethod,
      refunds_credits_paise: adj.refunds, other_adjustments_paise: adj.adjustments,
      expenses_paise: expenseTotal, expenses_by_category: expenses,
      net_paise: collected - adj.refunds - expenseTotal,
      outstanding_paise: outstanding.total, outstanding_invoices: outstanding.c,
      unpaid_adjusted_paise: 0,
      invoices_by_status: invoicesByStatus
    });
  }, { auth: 'platform' });

  r.get('/api/platform/invoices', (ctx) => {
    const { db } = ctx;
    const status = ctx.query.status || '';
    const restaurantId = ctx.query.restaurant_id || '';
    const { from, to } = dateRange(ctx, 90);
    const rows = db.all(
      `SELECT i.*, r.name AS restaurant_name FROM invoices i JOIN restaurants r ON r.id = i.restaurant_id
       WHERE (? = '' OR i.status = ?) AND (? = '' OR i.restaurant_id = ?) AND i.created_at >= ? AND i.created_at <= ?
       ORDER BY i.created_at DESC LIMIT 400`,
      status, status, restaurantId, restaurantId, from, to
    );
    ctx.ok({ items: rows.map((i) => ({ ...i, totals: invoiceTotals(db, i.id) })) });
  }, { auth: 'platform' });

  r.get('/api/platform/invoices/:id', (ctx) => {
    const { db, params } = ctx;
    const invoice = db.get('SELECT * FROM invoices WHERE id = ?', params.id);
    if (!invoice) throw notFound('Invoice not found');
    const restaurant = db.get('SELECT id, name, email, status FROM restaurants WHERE id = ?', invoice.restaurant_id);
    const payments = db.all('SELECT * FROM payments WHERE invoice_id = ? ORDER BY created_at ASC', invoice.id);
    const adjustments = db.all('SELECT * FROM adjustments WHERE invoice_id = ? ORDER BY created_at ASC', invoice.id);
    const subscription = invoice.subscription_id ? db.get('SELECT * FROM subscriptions WHERE id = ?', invoice.subscription_id) : null;
    const attempts = db.all('SELECT * FROM collection_attempts WHERE invoice_id = ? ORDER BY created_at DESC', invoice.id);
    const history = db.all("SELECT id, actor_role, action, reason, new_value, created_at FROM audit_events WHERE resource_type = 'invoice' AND resource_id = ? ORDER BY created_at DESC", invoice.id);
    ctx.ok({ invoice: { ...invoice, totals: invoiceTotals(db, invoice.id) }, restaurant, payments, adjustments, subscription, collection_attempts: attempts, history });
  }, { auth: 'platform' });

  r.post('/api/platform/restaurants/:id/invoices', (ctx) => {
    const { db, params, body, nowIso } = ctx;
    const restaurant = db.get('SELECT * FROM restaurants WHERE id = ?', params.id);
    if (!restaurant) throw notFound('Restaurant not found');
    const purpose = oneOf(body.purpose || 'subscription', 'Purpose', ['subscription', 'custom']);
    if (purpose === 'subscription') {
      const sub = db.get('SELECT * FROM subscriptions WHERE restaurant_id = ?', restaurant.id);
      if (!sub) throw notFound('Subscription not found');
      const settings = getPlatformSettings(db);
      const invRes = ensurePeriodInvoice(db, sub, { createdBy: ctx.user.id, nowIso, graceDays: Number(settings.billing_grace_days || 0) });
      if (invRes.invoice && invRes.created) platformAudit(ctx, { restaurantId: restaurant.id, action: 'invoice.created', resourceType: 'invoice', resourceId: invRes.invoice.id, newValue: { purpose, total_paise: invRes.invoice.total_paise } });
      return ctx.ok({ invoice: invRes.invoice, created: invRes.created, already_paid: Boolean(invRes.alreadyPaid) }, invRes.created ? 201 : 200);
    }
    const description = requireString(body.description, 'Description', { max: 300 });
    const amount = toPaise(body.amount_paise, 'Amount');
    const discount = body.discount_paise === undefined ? 0 : toPaise(body.discount_paise, 'Discount');
    const tax = body.tax_paise === undefined ? 0 : toPaise(body.tax_paise, 'Tax');
    if (amount - discount + tax <= 0) throw bad('Invoice total must be positive');
    const settings = getPlatformSettings(db);
    const invRes = createInvoice(db, {
      restaurantId: restaurant.id, purpose: 'custom', description, amountPaise: amount, discountPaise: discount,
      taxEnabled: tax > 0, taxPaise: tax, dueDate: body.due_date || addDays(nowIso, Number(settings.billing_grace_days || 0)),
      createdBy: ctx.user.id, nowIso
    });
    platformAudit(ctx, { restaurantId: restaurant.id, action: 'invoice.created', resourceType: 'invoice', resourceId: invRes.invoice.id, newValue: { purpose, total_paise: invRes.invoice.total_paise, description } });
    ctx.ok({ invoice: invRes.invoice, created: true }, 201);
  }, { auth: 'platform' });

  r.post('/api/platform/invoices/:id/payments', (ctx) => {
    const { db, params, body, nowIso, env } = ctx;
    requireReauth(ctx, body.reauth_password);
    const invoice = db.get('SELECT * FROM invoices WHERE id = ?', params.id);
    if (!invoice) throw notFound('Invoice not found');
    if (invoice.purpose === 'subscription' && Number(invoice.tax_paise) === 0) { /* allowed, tax optional */ }
    const method = oneOf(body.method, 'Payment method', ['cash', 'upi', 'bank_transfer', 'other']);
    const amount = toPaise(body.amount_paise, 'Payment amount');
    if (amount <= 0) throw bad('Payment amount must be positive');
    const reference = optionalString(body.reference, 'Reference', { max: 120 });
    if (method !== 'cash' && !reference) throw bad('A payment reference is required for non-cash payments');
    const idempotencyKey = body.idempotency_key ? requireString(body.idempotency_key, 'Idempotency key', { max: 120 }) : `manual:${invoice.id}:${amount}:${reference || 'none'}:${nowIso.slice(0, 16)}`;
    const pendingAttempt = db.get("SELECT * FROM collection_attempts WHERE invoice_id = ? AND status IN ('scheduled','pending')", invoice.id);
    const pref = db.get('SELECT mode FROM payment_preferences WHERE restaurant_id = ?', invoice.restaurant_id);
    let conflictOverride = false;
    if (pendingAttempt && pref?.mode === 'autopay' && !body.force_manual) {
      throw conflict('autopay_collection_pending', 'An AutoPay collection is already scheduled or pending for this invoice. Cancel it or reconcile the provider first, or explicitly force a manual entry with a reason for refund review.', { collection_attempt_id: pendingAttempt.id });
    }
    if (pendingAttempt && body.force_manual) {
      if (!body.reason) throw bad('A reason is required when forcing a manual payment over a pending AutoPay collection');
      conflictOverride = true;
      db.run("UPDATE collection_attempts SET status = 'cancelled', failure_reason = 'manual_entry_override', completed_at = ? WHERE id = ?", nowIso, pendingAttempt.id);
    }
    const result = applyPayment(db, {
      invoiceId: invoice.id, amountPaise: amount, method, reference, notes: optionalString(body.notes, 'Notes', { max: 300 }),
      idempotencyKey, recordedBy: ctx.user.id, nowIso, actorRole: 'platform_owner', requestId: ctx.requestId, ip: ctx.ip, source: conflictOverride ? 'manual_override' : 'manual'
    });
    if (conflictOverride) {
      platformAudit(ctx, { restaurantId: invoice.restaurant_id, action: 'autopay.manual_conflict_override', resourceType: 'invoice', resourceId: invoice.id, reason: body.reason, newValue: { cancelled_attempt_id: pendingAttempt.id } });
    }
    ctx.ok({ ...result, invoice: { ...result.invoice, totals: invoiceTotals(db, result.invoice.id) } }, result.duplicate ? 200 : 201);
  }, { auth: 'platform' });

  r.post('/api/platform/invoices/:id/failed', (ctx) => {
    const { db, params, body, nowIso } = ctx;
    requireReauth(ctx, body.reauth_password);
    const invoice = db.get('SELECT * FROM invoices WHERE id = ?', params.id);
    if (!invoice) throw notFound('Invoice not found');
    if (!['pending', 'partial'].includes(invoice.status)) throw conflict('invalid_invoice_state', `Cannot mark a ${invoice.status} invoice as failed`);
    const reason = requireString(body.reason, 'Reason', { max: 400 });
    db.run("UPDATE invoices SET status = 'failed' WHERE id = ?", invoice.id);
    if (invoice.subscription_id) db.run("UPDATE subscriptions SET price_status = 'failed', updated_at = ? WHERE id = ?", nowIso, invoice.subscription_id);
    platformAudit(ctx, { restaurantId: invoice.restaurant_id, action: 'invoice.failed', resourceType: 'invoice', resourceId: invoice.id, reason, oldValue: { status: invoice.status }, newValue: { status: 'failed' } });
    ctx.ok(db.get('SELECT * FROM invoices WHERE id = ?', invoice.id));
  }, { auth: 'platform' });

  r.post('/api/platform/invoices/:id/void', (ctx) => {
    const { db, params, body, nowIso } = ctx;
    requireReauth(ctx, body.reauth_password);
    const invoice = db.get('SELECT * FROM invoices WHERE id = ?', params.id);
    if (!invoice) throw notFound('Invoice not found');
    const totals = invoiceTotals(db, invoice.id);
    if (totals.paid_paise > 0) throw conflict('invoice_has_payments', 'Invoices with recorded payments cannot be voided; record an adjustment instead');
    if (invoice.status === 'void') throw conflict('already_void', 'Invoice is already void');
    const reason = requireString(body.reason, 'Reason', { max: 400 });
    db.run("UPDATE invoices SET status = 'void' WHERE id = ?", invoice.id);
    db.run("UPDATE collection_attempts SET status = 'cancelled', failure_reason = 'invoice_voided', completed_at = ? WHERE invoice_id = ? AND status IN ('scheduled','pending')", nowIso, invoice.id);
    platformAudit(ctx, { restaurantId: invoice.restaurant_id, action: 'invoice.voided', resourceType: 'invoice', resourceId: invoice.id, reason, oldValue: { status: invoice.status }, newValue: { status: 'void' } });
    ctx.ok(db.get('SELECT * FROM invoices WHERE id = ?', invoice.id));
  }, { auth: 'platform' });

  r.post('/api/platform/invoices/:id/adjustments', (ctx) => {
    const { db, params, body, nowIso } = ctx;
    requireReauth(ctx, body.reauth_password);
    const type = oneOf(body.type, 'Adjustment type', ['refund', 'credit', 'adjustment']);
    const amount = toPaise(body.amount_paise, 'Adjustment amount');
    const reason = requireString(body.reason, 'Reason', { max: 400 });
    const adjustment = recordAdjustment(db, { invoiceId: params.id, type, amountPaise: amount, reason, recordedBy: ctx.user.id, actorRole: 'platform_owner', nowIso, requestId: ctx.requestId, ip: ctx.ip });
    const invoice = db.get('SELECT * FROM invoices WHERE id = ?', params.id);
    ctx.ok({ adjustment, invoice: { ...invoice, totals: invoiceTotals(db, invoice.id) } }, 201);
  }, { auth: 'platform' });

  r.get('/api/platform/expenses', (ctx) => {
    const { db } = ctx;
    const { from, to } = dateRange(ctx, 60);
    const rows = db.all('SELECT * FROM platform_expenses WHERE expense_date >= ? AND expense_date <= ? ORDER BY expense_date DESC, created_at DESC', from.slice(0, 10), to.slice(0, 10));
    ctx.ok({ items: rows, total_active_paise: rows.filter((x) => x.status === 'active').reduce((s, x) => s + x.amount_paise, 0) });
  }, { auth: 'platform' });

  r.post('/api/platform/expenses', (ctx) => {
    const { db, body, nowIso } = ctx;
    const category = requireString(body.category, 'Category', { max: 80 });
    const amount = toPaise(body.amount_paise, 'Amount');
    if (amount <= 0) throw bad('Expense amount must be positive');
    const expenseDate = requireString(body.expense_date || nowIso.slice(0, 10), 'Expense date', { max: 10 });
    if (!/^\d{4}-\d{2}-\d{2}$/.test(expenseDate)) throw bad('Expense date must be YYYY-MM-DD');
    const id = newId('exp_');
    db.run('INSERT INTO platform_expenses (id, category, amount_paise, expense_date, notes, status, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, \'active\', ?, ?, ?)',
      id, category, amount, expenseDate, optionalString(body.notes, 'Notes', { max: 400 }), ctx.user.id, nowIso, nowIso);
    platformAudit(ctx, { action: 'expense.created', resourceType: 'platform_expense', resourceId: id, newValue: { category, amount_paise: amount, expense_date: expenseDate } });
    ctx.ok(db.get('SELECT * FROM platform_expenses WHERE id = ?', id), 201);
  }, { auth: 'platform' });

  r.put('/api/platform/expenses/:id', (ctx) => {
    const { db, params, body, nowIso } = ctx;
    const exp = db.get('SELECT * FROM platform_expenses WHERE id = ?', params.id);
    if (!exp) throw notFound('Expense not found');
    if (exp.status !== 'active') throw conflict('expense_voided', 'Voided expenses cannot be edited');
    const category = body.category === undefined ? exp.category : requireString(body.category, 'Category', { max: 80 });
    const amount = body.amount_paise === undefined ? exp.amount_paise : toPaise(body.amount_paise, 'Amount');
    if (amount <= 0) throw bad('Expense amount must be positive');
    const expenseDate = body.expense_date === undefined ? exp.expense_date : requireString(body.expense_date, 'Expense date', { max: 10 });
    if (!/^\d{4}-\d{2}-\d{2}$/.test(expenseDate)) throw bad('Expense date must be YYYY-MM-DD');
    const notes = body.notes === undefined ? exp.notes : optionalString(body.notes, 'Notes', { max: 400 });
    db.run('UPDATE platform_expenses SET category = ?, amount_paise = ?, expense_date = ?, notes = ?, updated_at = ? WHERE id = ?', category, amount, expenseDate, notes, nowIso, exp.id);
    platformAudit(ctx, { action: 'expense.updated', resourceType: 'platform_expense', resourceId: exp.id, oldValue: exp, newValue: { category, amount_paise: amount, expense_date: expenseDate } });
    ctx.ok(db.get('SELECT * FROM platform_expenses WHERE id = ?', exp.id));
  }, { auth: 'platform' });

  r.post('/api/platform/expenses/:id/void', (ctx) => {
    const { db, params, body, nowIso } = ctx;
    const exp = db.get('SELECT * FROM platform_expenses WHERE id = ?', params.id);
    if (!exp) throw notFound('Expense not found');
    if (exp.status !== 'active') throw conflict('already_void', 'Expense is already void');
    const reason = requireString(body.reason, 'Reason', { max: 400 });
    db.run("UPDATE platform_expenses SET status = 'void', void_reason = ?, updated_at = ? WHERE id = ?", reason, nowIso, exp.id);
    platformAudit(ctx, { action: 'expense.voided', resourceType: 'platform_expense', resourceId: exp.id, reason, oldValue: exp, newValue: { status: 'void' } });
    ctx.ok(db.get('SELECT * FROM platform_expenses WHERE id = ?', exp.id));
  }, { auth: 'platform' });

  // ---------- P09 Account security ----------
  r.get('/api/platform/security', (ctx) => {
    const { db, user, nowIso } = ctx;
    const sessions = db.all('SELECT token_hash, created_at, expires_at, reauth_until, ip, user_agent FROM sessions WHERE user_id = ? ORDER BY created_at DESC', user.id)
      .map((s) => ({
        id: s.token_hash.slice(0, 12) + '…', is_current: s.token_hash === ctx.session.token_hash,
        created_at: s.created_at, expires_at: s.expires_at, ip_masked: s.ip ? maskMiddle(s.ip, 3) : null,
        user_agent: s.user_agent, active: s.expires_at > nowIso && s.token_hash !== '' && !db.get('SELECT revoked_at FROM sessions WHERE token_hash = ?', s.token_hash)?.revoked_at
      }));
    const resetTokens = db.all(
      `SELECT t.id, t.user_id, t.expires_at, t.used_at, t.created_at, u.email, u.role FROM password_reset_tokens t JOIN users u ON u.id = t.user_id
       WHERE t.created_by = ? OR u.role = 'platform_owner' ORDER BY t.created_at DESC LIMIT 30`, user.id
    );
    const recentAuth = db.all("SELECT id, action, resource_type, resource_id, reason, ip, created_at FROM audit_events WHERE (actor_id = ? OR action LIKE 'auth.%') ORDER BY created_at DESC LIMIT 50", user.id);
    ctx.ok({ user: publicUser(user), sessions, reset_tokens: resetTokens, recent_auth_audit: recentAuth, platform_settings: getPlatformSettings(db) });
  }, { auth: 'platform' });

  r.post('/api/platform/security/change-password', (ctx) => {
    const { db, body, user, session, nowIso } = ctx;
    requireReauth(ctx, body.current_password);
    const err = validatePasswordLocal(body.new_password);
    if (err) throw bad(err);
    if (body.new_password === body.current_password) throw bad('New password must be different');
    db.run('UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?', hashPasswordLocal(body.new_password), nowIso, user.id);
    db.run('UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND token_hash != ? AND revoked_at IS NULL', nowIso, user.id, session.token_hash);
    platformAudit(ctx, { action: 'auth.password_changed', resourceType: 'user', resourceId: user.id });
    ctx.ok({ changed: true });
  }, { auth: 'platform' });

  r.post('/api/platform/security/reset-links', (ctx) => {
    const { db, body, nowIso } = ctx;
    requireReauth(ctx, body.reauth_password);
    const userId = requireString(body.user_id, 'User', { max: 100 });
    const target = db.get('SELECT * FROM users WHERE id = ?', userId);
    if (!target) throw notFound('User not found');
    if (target.role === 'platform_owner' && target.id !== ctx.user.id) throw bad('Reset links for other platform owners are not allowed');
    const link = db.tx(() => {
      db.run('UPDATE password_reset_tokens SET used_at = ? WHERE user_id = ? AND used_at IS NULL', nowIso, target.id);
      const created = createPasswordResetToken(db, target.id, ctx.user.id, nowIso, 30);
      db.run('UPDATE users SET must_change_password = 1, updated_at = ? WHERE id = ?', nowIso, target.id);
      db.run('UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL', nowIso, target.id);
      platformAudit(ctx, { restaurantId: target.restaurant_id, action: 'security.reset_link_created', resourceType: 'user', resourceId: target.id, reason: optionalString(body.reason, 'Reason', { max: 300 }) });
      return created;
    });
    ctx.ok({ user_id: target.id, email: target.email, reset_path: `/reset-password?token=${link.token}`, expires_at: link.expiresAt });
  }, { auth: 'platform' });

  r.post('/api/platform/security/sessions/:sessionId/revoke', (ctx) => {
    const { db, params, nowIso } = ctx;
    const prefix = params.sessionId.replace(/…+$/, '');
    if (!/^[a-f0-9]{6,64}$/.test(prefix)) throw bad('Invalid session identifier');
    const target = db.get('SELECT token_hash FROM sessions WHERE user_id = ? AND token_hash LIKE ? AND revoked_at IS NULL', ctx.user.id, `${prefix}%`);
    if (!target) throw notFound('Session not found');
    db.run('UPDATE sessions SET revoked_at = ? WHERE token_hash = ?', nowIso, target.token_hash);
    platformAudit(ctx, { action: 'security.session_revoked', resourceType: 'session', resourceId: prefix });
    ctx.ok({ revoked: true });
  }, { auth: 'platform' });

  r.post('/api/platform/security/sessions/revoke-others', (ctx) => {
    const { db, session, nowIso } = ctx;
    const changes = db.run('UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND token_hash != ? AND revoked_at IS NULL', nowIso, ctx.user.id, session.token_hash).changes;
    platformAudit(ctx, { action: 'security.other_sessions_revoked', resourceType: 'session', newValue: { revoked_count: changes } });
    ctx.ok({ revoked: changes });
  }, { auth: 'platform' });

  r.put('/api/platform/security/settings', (ctx) => {
    const { db, body, nowIso } = ctx;
    requireReauth(ctx, body.reauth_password);
    const keys = ['billing_grace_days', 'renewal_notice_days', 'invite_expiry_days'];
    const old = getPlatformSettings(db);
    const next = { ...old };
    for (const k of keys) if (body[k] !== undefined) next[k] = toInt(body[k], k, { min: 0, max: 365 });
    for (const k of keys) if (body[k] !== undefined) setPlatformSetting(db, k, next[k], ctx.user.id, nowIso);
    platformAudit(ctx, { action: 'platform.settings_updated', resourceType: 'platform_settings', oldValue: old, newValue: next });
    ctx.ok(next);
  }, { auth: 'platform' });

  // ---------- P10 Announcements & support ----------
  function announcementView(db, a, nowIso) {
    const targetRows = db.all('SELECT restaurant_id FROM announcement_targets WHERE announcement_id = ?', a.id);
    const recipientCount = a.audience === 'all'
      ? db.get("SELECT COUNT(*) AS c FROM restaurants WHERE is_demo = 0 AND status != 'deleted'").c
      : targetRows.length;
    const readCount = db.get('SELECT COUNT(*) AS c FROM announcement_reads WHERE announcement_id = ?', a.id).c;
    const effectiveStatus = a.status === 'scheduled' && a.publish_at && a.publish_at <= nowIso ? 'published'
      : a.status === 'published' && a.expires_at && a.expires_at < nowIso ? 'expired' : a.status;
    return {
      ...a, targets: targetRows.map((t) => t.restaurant_id), recipient_count: recipientCount, read_count: readCount, effective_status: effectiveStatus
    };
  }

  r.get('/api/platform/announcements', (ctx) => {
    ctx.ok({ items: ctx.db.all('SELECT * FROM announcements ORDER BY created_at DESC LIMIT 200').map((a) => announcementView(ctx.db, a, ctx.nowIso)) });
  }, { auth: 'platform' });

  function announcementInput(db, body, existing, nowIso) {
    const title = body.title === undefined ? existing?.title : requireString(body.title, 'Title', { max: 150 });
    const bodyText = body.body === undefined ? existing?.body : requireString(body.body, 'Message', { max: 4000 });
    const audience = body.audience === undefined ? (existing?.audience || 'all') : oneOf(body.audience, 'Audience', ['all', 'selected']);
    let targets = body.target_restaurant_ids;
    if (targets === undefined && existing) targets = db.all('SELECT restaurant_id FROM announcement_targets WHERE announcement_id = ?', existing.id).map((x) => x.restaurant_id);
    if (audience === 'selected') {
      if (!Array.isArray(targets) || targets.length === 0) throw bad('Select at least one restaurant for a targeted announcement');
      targets = [...new Set(targets.map((t) => requireString(t, 'Restaurant', { max: 100 })))];
      for (const id of targets) if (!db.get("SELECT id FROM restaurants WHERE id = ? AND is_demo = 0 AND status != 'deleted'", id)) throw bad('One or more selected restaurants are not available');
    } else targets = [];
    if (targets.length > 500) throw bad('Too many target restaurants');
    const expiresAt = body.expires_at === undefined ? (existing?.expires_at || null) : optionalString(body.expires_at, 'Expiry', { max: 40 });
    if (expiresAt && Number.isNaN(new Date(expiresAt).getTime())) throw bad('Expiry must be a valid date');
    let publishAt = body.publish_at === undefined ? (existing?.publish_at || null) : optionalString(body.publish_at, 'Publish date', { max: 40 });
    if (publishAt && Number.isNaN(new Date(publishAt).getTime())) throw bad('Publish date must be a valid date');
    return { title, body: bodyText, audience, targets, expires_at: expiresAt, publish_at: publishAt };
  }

  r.post('/api/platform/announcements', (ctx) => {
    const { db, body, nowIso } = ctx;
    const input = announcementInput(db, body, null, nowIso);
    const action = body.action || 'draft';
    let status = 'draft'; let publishAt = input.publish_at;
    if (action === 'publish') { status = 'published'; publishAt = nowIso; }
    else if (action === 'schedule') {
      if (!publishAt) throw bad('A publish date is required to schedule');
      if (new Date(publishAt) <= new Date(nowIso)) throw bad('Scheduled publish date must be in the future');
      status = 'scheduled';
    }
    const id = newId('ann_');
    db.tx(() => {
      db.run('INSERT INTO announcements (id, title, body, audience, status, publish_at, expires_at, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
        id, input.title, input.body, input.audience, status, publishAt, input.expires_at, ctx.user.id, nowIso, nowIso);
      for (const rid of input.targets) db.run('INSERT INTO announcement_targets (announcement_id, restaurant_id) VALUES (?, ?)', id, rid);
      platformAudit(ctx, { action: 'announcement.created', resourceType: 'announcement', resourceId: id, newValue: { title: input.title, audience: input.audience, status, targets: input.targets } });
    });
    ctx.ok(announcementView(db, db.get('SELECT * FROM announcements WHERE id = ?', id), nowIso), 201);
  }, { auth: 'platform' });

  r.put('/api/platform/announcements/:id', (ctx) => {
    const { db, params, body, nowIso } = ctx;
    const a = db.get('SELECT * FROM announcements WHERE id = ?', params.id);
    if (!a) throw notFound('Announcement not found');
    if (!['draft', 'scheduled'].includes(a.status)) throw conflict('announcement_locked', 'Published announcements cannot be edited; archive and create a new one');
    const input = announcementInput(db, body, a, nowIso);
    let status = a.status; let publishAt = input.publish_at;
    if (body.action === 'publish') { status = 'published'; publishAt = nowIso; }
    else if (body.action === 'schedule') {
      if (!publishAt || new Date(publishAt) <= new Date(nowIso)) throw bad('Scheduled publish date must be in the future');
      status = 'scheduled';
    }
    db.tx(() => {
      db.run('UPDATE announcements SET title = ?, body = ?, audience = ?, status = ?, publish_at = ?, expires_at = ?, updated_at = ? WHERE id = ?',
        input.title, input.body, input.audience, status, publishAt, input.expires_at, nowIso, a.id);
      db.run('DELETE FROM announcement_targets WHERE announcement_id = ?', a.id);
      for (const rid of input.targets) db.run('INSERT INTO announcement_targets (announcement_id, restaurant_id) VALUES (?, ?)', a.id, rid);
      platformAudit(ctx, { action: 'announcement.updated', resourceType: 'announcement', resourceId: a.id, oldValue: { title: a.title, status: a.status, audience: a.audience }, newValue: { title: input.title, status, audience: input.audience, targets: input.targets } });
    });
    ctx.ok(announcementView(db, db.get('SELECT * FROM announcements WHERE id = ?', a.id), nowIso));
  }, { auth: 'platform' });

  r.post('/api/platform/announcements/:id/publish', (ctx) => {
    const { db, params, nowIso } = ctx;
    const a = db.get('SELECT * FROM announcements WHERE id = ?', params.id);
    if (!a) throw notFound('Announcement not found');
    if (!['draft', 'scheduled'].includes(a.status)) throw conflict('announcement_not_publishable', `Announcement is ${a.status}`);
    db.run("UPDATE announcements SET status = 'published', publish_at = ?, updated_at = ? WHERE id = ?", nowIso, nowIso, a.id);
    platformAudit(ctx, { action: 'announcement.published', resourceType: 'announcement', resourceId: a.id });
    ctx.ok(announcementView(db, db.get('SELECT * FROM announcements WHERE id = ?', a.id), nowIso));
  }, { auth: 'platform' });

  r.post('/api/platform/announcements/:id/archive', (ctx) => {
    const { db, params, nowIso } = ctx;
    const a = db.get('SELECT * FROM announcements WHERE id = ?', params.id);
    if (!a) throw notFound('Announcement not found');
    db.run("UPDATE announcements SET status = 'archived', updated_at = ? WHERE id = ?", nowIso, a.id);
    platformAudit(ctx, { action: 'announcement.archived', resourceType: 'announcement', resourceId: a.id, oldValue: { status: a.status } });
    ctx.ok(announcementView(db, db.get('SELECT * FROM announcements WHERE id = ?', a.id), nowIso));
  }, { auth: 'platform' });

  r.get('/api/platform/announcements/:id/preview', (ctx) => {
    const { db, params, nowIso } = ctx;
    const a = db.get('SELECT * FROM announcements WHERE id = ?', params.id);
    if (!a) throw notFound('Announcement not found');
    const view = announcementView(db, a, nowIso);
    const recipients = a.audience === 'all'
      ? db.all("SELECT id, name, status FROM restaurants WHERE is_demo = 0 AND status != 'deleted' ORDER BY name")
      : db.all('SELECT r.id, r.name, r.status FROM restaurants r JOIN announcement_targets t ON t.restaurant_id = r.id WHERE t.announcement_id = ? ORDER BY r.name', a.id);
    const reads = db.all('SELECT ar.restaurant_id, r.name AS restaurant_name, ar.read_at FROM announcement_reads ar JOIN restaurants r ON r.id = ar.restaurant_id WHERE ar.announcement_id = ?', a.id);
    ctx.ok({ announcement: view, recipients, reads });
  }, { auth: 'platform' });

  r.get('/api/platform/support', (ctx) => {
    const { db } = ctx;
    const status = ctx.query.status || '';
    const priority = ctx.query.priority || '';
    const rows = db.all(
      `SELECT t.*, r.name AS restaurant_name,
        (SELECT COUNT(*) FROM support_messages m WHERE m.ticket_id = t.id AND m.internal = 0) AS message_count,
        (SELECT created_at FROM support_messages m WHERE m.ticket_id = t.id ORDER BY created_at DESC LIMIT 1) AS last_message_at
       FROM support_tickets t JOIN restaurants r ON r.id = t.restaurant_id
       WHERE r.is_demo = 0 AND (? = '' OR t.status = ?) AND (? = '' OR t.priority = ?)
       ORDER BY CASE t.priority WHEN 'high' THEN 0 WHEN 'normal' THEN 1 ELSE 2 END, t.updated_at DESC LIMIT 200`,
      status, status, priority, priority
    );
    ctx.ok({ items: rows });
  }, { auth: 'platform' });

  function supportView(db, ticket) {
    const restaurant = db.get('SELECT id, name, email, phone, status, is_demo FROM restaurants WHERE id = ?', ticket.restaurant_id);
    const messages = db.all('SELECT * FROM support_messages WHERE ticket_id = ? ORDER BY created_at ASC', ticket.id);
    return { ticket, restaurant, messages };
  }

  r.get('/api/platform/support/:id', (ctx) => {
    const ticket = ctx.db.get('SELECT * FROM support_tickets WHERE id = ?', ctx.params.id);
    if (!ticket) throw notFound('Ticket not found');
    const restaurant = ctx.db.get('SELECT * FROM restaurants WHERE id = ?', ticket.restaurant_id);
    if (restaurant?.is_demo) throw notFound('Ticket not found');
    ctx.ok(supportView(ctx.db, ticket));
  }, { auth: 'platform' });

  r.post('/api/platform/support/:id/messages', (ctx) => {
    const { db, params, body, nowIso } = ctx;
    const ticket = db.get('SELECT * FROM support_tickets WHERE id = ?', params.id);
    if (!ticket) throw notFound('Ticket not found');
    if (ticket.status === 'closed') throw conflict('ticket_closed', 'Reopen the ticket before replying');
    const text = requireString(body.body, 'Message', { max: 4000 });
    const internal = Boolean(body.internal);
    const id = newId('smsg_');
    db.run('INSERT INTO support_messages (id, ticket_id, author_side, author_id, body, internal, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)', id, ticket.id, 'platform', ctx.user.id, text, internal ? 1 : 0, nowIso);
    if (!internal) db.run("UPDATE support_tickets SET status = CASE WHEN status = 'open' THEN 'in_progress' ELSE status END, updated_at = ? WHERE id = ?", nowIso, ticket.id);
    platformAudit(ctx, { restaurantId: ticket.restaurant_id, action: internal ? 'support.internal_note' : 'support.reply_sent', resourceType: 'support_ticket', resourceId: ticket.id });
    ctx.ok(supportView(db, db.get('SELECT * FROM support_tickets WHERE id = ?', ticket.id)), 201);
  }, { auth: 'platform' });

  r.patch('/api/platform/support/:id', (ctx) => {
    const { db, params, body, nowIso } = ctx;
    const ticket = db.get('SELECT * FROM support_tickets WHERE id = ?', params.id);
    if (!ticket) throw notFound('Ticket not found');
    const status = body.status === undefined ? ticket.status : oneOf(body.status, 'Status', ['open', 'in_progress', 'resolved', 'closed']);
    const priority = body.priority === undefined ? ticket.priority : oneOf(body.priority, 'Priority', ['low', 'normal', 'high']);
    db.run('UPDATE support_tickets SET status = ?, priority = ?, updated_at = ? WHERE id = ?', status, priority, nowIso, ticket.id);
    platformAudit(ctx, { restaurantId: ticket.restaurant_id, action: 'support.ticket_updated', resourceType: 'support_ticket', resourceId: ticket.id, oldValue: { status: ticket.status, priority: ticket.priority }, newValue: { status, priority } });
    ctx.ok(db.get('SELECT * FROM support_tickets WHERE id = ?', ticket.id));
  }, { auth: 'platform' });

  // ---------- P11 Reports, audit, exports ----------
  r.get('/api/platform/reports/summary', (ctx) => {
    const { db, nowIso } = ctx;
    const { from, to } = dateRange(ctx, 30);
    const planCode = ctx.query.plan_code || '';
    const tenants = db.all('SELECT status, COUNT(*) AS c FROM restaurants WHERE is_demo = 0 GROUP BY status');
    const planChanges = db.all("SELECT action, COUNT(*) AS c FROM audit_events WHERE action LIKE 'subscription.%' AND created_at >= ? AND created_at <= ? GROUP BY action", from, to);
    const invoices = db.get("SELECT COUNT(*) AS c, COALESCE(SUM(total_paise),0) AS total FROM invoices WHERE created_at >= ? AND created_at <= ?", from, to);
    const paid = db.get("SELECT COALESCE(SUM(amount_paise),0) AS total, COUNT(*) AS c FROM payments WHERE status = 'confirmed' AND paid_at >= ? AND paid_at <= ?", from, to);
    const refunds = db.get("SELECT COALESCE(SUM(amount_paise),0) AS total FROM adjustments WHERE type IN ('refund','credit') AND created_at >= ? AND created_at <= ?", from, to).total;
    const usage = db.all('SELECT metric, COALESCE(SUM(quantity),0) AS total FROM usage_events WHERE occurred_at >= ? AND occurred_at <= ? GROUP BY metric', from, to);
    const trials = db.get("SELECT COUNT(*) AS started FROM tenant_addons WHERE trial_started_at >= ? AND trial_started_at <= ?", from, to).started;
    const converted = db.get("SELECT COUNT(*) AS converted FROM tenant_addons WHERE decision = 'accepted' AND decided_at >= ? AND decided_at <= ?", from, to).converted;
    const expiring = db.all("SELECT ta.id, r.name AS restaurant_name, ta.addon_code, ta.trial_ends_at, a.price_paise FROM tenant_addons ta JOIN restaurants r ON r.id = ta.restaurant_id LEFT JOIN addons a ON a.code = ta.addon_code WHERE ta.status = 'trial' ORDER BY ta.trial_ends_at ASC");
    const newRestaurants = db.get("SELECT COUNT(*) AS c FROM restaurants WHERE is_demo = 0 AND created_at >= ? AND created_at <= ?", from, to).c;
    const platformExpenses = db.get("SELECT COALESCE(SUM(amount_paise),0) AS total FROM platform_expenses WHERE status = 'active' AND expense_date >= ? AND expense_date <= ?", from.slice(0, 10), to.slice(0, 10)).total;
    ctx.ok({
      range: { from, to }, plan_filter: planCode || null,
      tenants: Object.fromEntries(tenants.map((t) => [t.status, t.c])),
      new_restaurants: newRestaurants,
      plan_changes: planChanges,
      invoices, collected_paise: paid.total, payments_count: paid.c, refunds_paise: refunds, expenses_paise: platformExpenses,
      usage, trials_started: trials, trials_converted: converted, trials_expiring: expiring
    });
  }, { auth: 'platform' });

  r.get('/api/platform/reports/export.csv', (ctx) => {
    const { db } = ctx;
    const type = oneOf(ctx.query.type || 'restaurants', 'Export type', ['restaurants', 'invoices', 'payments', 'audit', 'usage', 'mandates', 'trials']);
    let csv = '';
    const filename = `${type}-export.csv`;
    if (type === 'restaurants') {
      const rows = db.all(`SELECT r.id, r.name, r.slug, r.owner_name, r.email, r.phone, r.status, s.plan_code, s.status AS subscription_status, s.agreed_price_paise, s.paid_through, s.current_period_end, p.mode AS payment_mode, r.created_at FROM restaurants r LEFT JOIN subscriptions s ON s.restaurant_id = r.id LEFT JOIN payment_preferences p ON p.restaurant_id = r.id WHERE r.is_demo = 0 ORDER BY r.created_at DESC`);
      csv = toCsv(Object.keys(rows[0] || { id: '', name: '', slug: '', owner_name: '', email: '', phone: '', status: '', plan_code: '', subscription_status: '', agreed_price_paise: '', paid_through: '', current_period_end: '', payment_mode: '', created_at: '' }), rows);
    } else if (type === 'invoices') {
      const rows = db.all(`SELECT i.id, i.number, r.name AS restaurant_name, i.purpose, i.description, i.period_start, i.period_end, i.amount_paise, i.discount_paise, i.tax_paise, i.total_paise, i.status, i.due_date, i.paid_at, i.created_at FROM invoices i JOIN restaurants r ON r.id = i.restaurant_id WHERE r.is_demo = 0 ORDER BY i.created_at DESC`);
      csv = toCsv(['id', 'number', 'restaurant_name', 'purpose', 'description', 'period_start', 'period_end', 'amount_paise', 'discount_paise', 'tax_paise', 'total_paise', 'status', 'due_date', 'paid_at', 'created_at'], rows);
    } else if (type === 'payments') {
      const rows = db.all(`SELECT p.id, i.number AS invoice_number, r.name AS restaurant_name, p.amount_paise, p.method, p.reference, p.status, p.recorded_by, p.paid_at FROM payments p JOIN invoices i ON i.id = p.invoice_id JOIN restaurants r ON r.id = p.restaurant_id WHERE r.is_demo = 0 ORDER BY p.paid_at DESC`);
      csv = toCsv(['id', 'invoice_number', 'restaurant_name', 'amount_paise', 'method', 'reference', 'status', 'recorded_by', 'paid_at'], rows);
    } else if (type === 'audit') {
      const rows = db.all("SELECT id, actor_role, restaurant_id, action, resource_type, resource_id, reason, ip, created_at FROM audit_events ORDER BY created_at DESC LIMIT 5000");
      csv = toCsv(['id', 'actor_role', 'restaurant_id', 'action', 'resource_type', 'resource_id', 'reason', 'ip', 'created_at'], rows);
    } else if (type === 'usage') {
      const rows = db.all(`SELECT u.restaurant_id, r.name AS restaurant_name, u.metric, SUM(u.quantity) AS quantity, MIN(u.occurred_at) AS first_at, MAX(u.occurred_at) AS last_at FROM usage_events u JOIN restaurants r ON r.id = u.restaurant_id WHERE r.is_demo = 0 GROUP BY u.restaurant_id, u.metric ORDER BY r.name, u.metric`);
      csv = toCsv(['restaurant_id', 'restaurant_name', 'metric', 'quantity', 'first_at', 'last_at'], rows);
    } else if (type === 'mandates') {
      const rows = db.all(`SELECT m.id, r.name AS restaurant_name, m.plan_code, m.status, m.accepted_amount_paise, m.interval_months, m.provider, m.authorized_at, m.activated_at, m.cancelled_at, m.cancel_reason, m.created_at FROM mandates m JOIN restaurants r ON r.id = m.restaurant_id WHERE r.is_demo = 0 ORDER BY m.created_at DESC`);
      csv = toCsv(['id', 'restaurant_name', 'plan_code', 'status', 'accepted_amount_paise', 'interval_months', 'provider', 'authorized_at', 'activated_at', 'cancelled_at', 'cancel_reason', 'created_at'], rows);
    } else {
      const rows = db.all(`SELECT ta.id, r.name AS restaurant_name, ta.addon_code, ta.feature_key, ta.status, ta.trial_started_at, ta.trial_ends_at, ta.decision, ta.decided_at FROM tenant_addons ta JOIN restaurants r ON r.id = ta.restaurant_id WHERE r.is_demo = 0 ORDER BY ta.created_at DESC`);
      csv = toCsv(['id', 'restaurant_name', 'addon_code', 'feature_key', 'status', 'trial_started_at', 'trial_ends_at', 'decision', 'decided_at'], rows);
    }
    platformAudit(ctx, { action: 'report.exported', resourceType: 'export', reason: `type=${type}` });
    ctx.raw(200, csv, 'text/csv; charset=utf-8', { 'content-disposition': `attachment; filename="${filename}"` });
  }, { auth: 'platform' });

  r.get('/api/platform/audit', (ctx) => {
    const { db } = ctx;
    const actor = ctx.query.actor || '';
    const action = ctx.query.action || '';
    const restaurantId = ctx.query.restaurant_id || '';
    const { from, to } = dateRange(ctx, 90);
    const page = Math.max(1, Number(ctx.query.page) || 1);
    const pageSize = Math.min(200, Math.max(1, Number(ctx.query.page_size) || 50));
    const where = `WHERE (? = '' OR actor_id = ?) AND (? = '' OR action LIKE ?) AND (? = '' OR restaurant_id = ?) AND created_at >= ? AND created_at <= ?`;
    const params = [actor, actor, action, `%${action}%`, restaurantId, restaurantId, from, to];
    const total = db.get(`SELECT COUNT(*) AS c FROM audit_events ${where}`, ...params).c;
    const rows = db.all(`SELECT * FROM audit_events ${where} ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?`, ...params, pageSize, (page - 1) * pageSize);
    ctx.ok({ items: rows, page, page_size: pageSize, total, range: { from, to } });
  }, { auth: 'platform' });

  // ---------- P12 Usage & quotas ----------
  r.get('/api/platform/usage', (ctx) => {
    const { db, nowIso } = ctx;
    const restaurantId = ctx.query.restaurant_id || '';
    const metric = ctx.query.metric || '';
    const restaurants = restaurantId
      ? db.all("SELECT * FROM restaurants WHERE id = ? AND is_demo = 0 AND status != 'deleted'", restaurantId)
      : db.all("SELECT * FROM restaurants WHERE is_demo = 0 AND status != 'deleted' ORDER BY name LIMIT 200");
    const integrationRows = db.all("SELECT key, configured, mode, status FROM integration_configs WHERE key IN ('email','whatsapp','sms')");
    const channelStatus = Object.fromEntries(integrationRows.map((i) => [i.key, { configured: Boolean(i.configured), mode: i.mode, status: i.status }]));
    const items = [];
    const monthStart = new Date(Date.UTC(new Date(nowIso).getUTCFullYear(), new Date(nowIso).getUTCMonth(), 1)).toISOString();
    const monthEnd = new Date(Date.UTC(new Date(nowIso).getUTCFullYear(), new Date(nowIso).getUTCMonth() + 1, 1)).toISOString();
    for (const rest of restaurants) {
      const limits = planLimitsFor(db, rest.id, nowIso);
      for (const m of USAGE_METRICS) {
        if (metric && m.key !== metric) continue;
        const row = db.get('SELECT COALESCE(SUM(quantity),0) AS used FROM usage_events WHERE restaurant_id = ? AND metric = ? AND occurred_at >= ? AND occurred_at < ?', rest.id, m.key, monthStart, monthEnd);
        const used = Number(row?.used || 0);
        const limit = Number(limits[m.key] ?? 0);
        items.push({
          restaurant_id: rest.id, restaurant_name: rest.name, metric: m.key, label: m.label, unit: m.unit,
          used, limit, remaining: Math.max(0, limit - used), utilization_pct: limit > 0 ? Math.round((used / (limit || 1)) * 100) : (used > 0 ? 100 : 0),
          alert: limit > 0 && used >= limit * 0.8, over_quota: used > limit, period_start: monthStart, period_end: monthEnd,
          channel_available: channelStatus[m.key] ? Boolean(channelStatus[m.key].configured) : true,
          channel_status: channelStatus[m.key]?.status || 'n/a',
          data_quality: channelStatus[m.key] && !channelStatus[m.key].configured ? 'provider_not_configured' : 'available'
        });
      }
    }
    ctx.ok({ items, period: { start: monthStart, end: monthEnd }, forecast_method: 'monthly_reset_utc' });
  }, { auth: 'platform' });
}

function validatePasswordLocal(password) {
  if (typeof password !== 'string' || password.length < 10) return 'Password must be at least 10 characters';
  if (!/[a-zA-Z]/.test(password) || !/[0-9]/.test(password)) return 'Password must contain letters and numbers';
  if (password.length > 200) return 'Password too long';
  return null;
}

import cryptoNode from 'node:crypto';
function hashPasswordLocal(password) {
  const salt = cryptoNode.randomBytes(16).toString('hex');
  const hash = cryptoNode.scryptSync(String(password), salt, 32).toString('hex');
  return `scrypt$${salt}$${hash}`;
}

export { registerPlatformDataRoutes };
