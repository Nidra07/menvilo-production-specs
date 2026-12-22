import {
  newId, randomToken, sha256, requireString, optionalString, toInt, toPaise, oneOf, bad, conflict, notFound,
  parseDate, addMonths, addDays, startOfDayIso, parseJson, maskMiddle, toCsv, HttpError
} from '../util.js';
import { audit, getPlatformSettings, setPlatformSetting, getSettings, recordUsage } from '../db.js';
import { verifyCurrentPassword } from '../auth.js';
import { computeEntitlements, planVersionView, publishedPlanVersion, allPublishedPlans, expireAddons } from '../entitlements.js';
import { ensurePeriodInvoice, createInvoice, applyPayment, recordAdjustment, invoiceTotals, planPriceFor, nextInvoiceNumber } from '../billing.js';
import {
  startMandateAuthorization, cancelMandate, syncMandateFromProvider, scheduleForSubscription, scheduleCollection,
  mandateEvent, mandateView, providerName
} from '../autopay.js';
import { FEATURES, FEATURE_KEYS, FEATURE_MAP, PLAN_CODES, SUPPORTED_BILLING_CYCLES, PLAN_LIMIT_DEFAULTS } from '../../../../packages/feature-catalog/index.js';
import { registerPlatformOps } from './platform-ops.js';

export function platformAudit(ctx, params) {
  return audit(ctx.db, {
    actorId: ctx.user.id, actorRole: 'platform_owner', requestId: ctx.requestId, ip: ctx.ip, now: ctx.nowIso, ...params
  });
}

export function loadPlatformPlan(db, code) {
  const plan = db.get('SELECT * FROM plans WHERE code = ?', code);
  if (!plan) return null;
  return {
    plan,
    published: plan.current_published_version_id ? planVersionView(db.get('SELECT * FROM plan_versions WHERE id = ?', plan.current_published_version_id)) : null,
    draft: plan.draft_version_id ? planVersionView(db.get('SELECT * FROM plan_versions WHERE id = ?', plan.draft_version_id)) : null
  };
}

function validatePlanPayload(body, currentPublished) {
  const name = requireString(body.name ?? currentPublished?.name, 'Plan name', { max: 80 });
  const description = requireString(body.description ?? currentPublished?.description, 'Plan description', { max: 500 });
  const pricesIn = body.prices ?? currentPublished?.prices ?? {};
  const prices = {};
  for (let i = 0; i < SUPPORTED_BILLING_CYCLES.length; i++) {
    const cycle = SUPPORTED_BILLING_CYCLES[i];
    const raw = pricesIn[String(cycle)] ?? pricesIn[cycle];
    if (raw === undefined || raw === null) { prices[String(cycle)] = 0; continue; }
    prices[String(cycle)] = toPaise(raw, `${cycle}-month price`);
  }
  const featuresIn = body.features ?? currentPublished?.features ?? [];
  const enabled = new Set(Array.isArray(featuresIn) ? featuresIn : Object.entries(featuresIn).filter(([, v]) => v).map(([k]) => k));
  for (const key of enabled) {
    if (!FEATURE_KEYS.includes(key)) throw bad(`Unknown feature: ${key}`);
  }
  for (const key of enabled) {
    for (const dep of FEATURE_MAP[key].dependencies || []) {
      if (!enabled.has(dep)) throw bad(`Feature "${FEATURE_MAP[key].label}" requires "${FEATURE_MAP[dep].label}"`);
    }
  }
  const limitsIn = body.limits ?? currentPublished?.limits ?? {};
  const limits = {};
  for (const key of Object.keys(PLAN_LIMIT_DEFAULTS.starter)) {
    const raw = limitsIn[key];
    limits[key] = raw === undefined || raw === null ? 0 : toInt(raw, `Limit ${key}`, { min: 0, max: 1000000 });
  }
  return { name, description, prices, features: FEATURE_KEYS.filter((k) => enabled.has(k)), limits };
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

export function registerPlatformBaseRoutes(r) {
  // ---------- Platform settings ----------
  r.get('/api/platform/settings', (ctx) => {
    ctx.ok({ ...getPlatformSettings(ctx.db), sandbox_provider: providerName(ctx.env) });
  }, { auth: 'platform' });

  r.put('/api/platform/settings', (ctx) => {
    const { db, body, nowIso } = ctx;
    const current = getPlatformSettings(db);
    const next = { ...current };
    const editable = ['billing_grace_days', 'renewal_notice_days', 'invite_expiry_days'];
    const old = {};
    for (const key of editable) {
      if (body[key] !== undefined) {
        const val = toInt(body[key], key, { min: 0, max: 365 });
        old[key] = current[key];
        next[key] = val;
        setPlatformSetting(db, key, val, ctx.user.id, nowIso);
      }
    }
    platformAudit(ctx, { action: 'platform.settings_updated', resourceType: 'platform_settings', oldValue: old, newValue: next, reason: optionalString(body.reason, 'Reason', { max: 200 }) });
    ctx.ok(next);
  }, { auth: 'platform' });

  // ---------- P01 Overview ----------
  r.get('/api/platform/overview', (ctx) => {
    const { db, nowIso } = ctx;
    const to = ctx.query.to || nowIso;
    const from = ctx.query.from || new Date(new Date(nowIso).getUTCFullYear(), new Date(nowIso).getUTCMonth(), 1).toISOString();
    const settings = getPlatformSettings(db);
    expireAddons(db, nowIso);
    db.run("UPDATE invites SET status = 'expired' WHERE status = 'pending' AND expires_at < ?", nowIso);

    const restaurantStatuses = db.all('SELECT status, COUNT(*) AS c FROM restaurants WHERE is_demo = 0 GROUP BY status');
    const counts = { listed: 0, active: 0, suspended: 0, expired: 0, deleted: 0 };
    for (const row of restaurantStatuses) counts[row.status] = row.c;
    const invited = db.get("SELECT COUNT(*) AS c FROM invites WHERE status = 'pending'").c;

    const planCounts = db.all("SELECT s.plan_code, COUNT(*) AS c FROM subscriptions s JOIN restaurants r ON r.id = s.restaurant_id WHERE r.is_demo = 0 AND r.status = 'active' AND s.status = 'active' GROUP BY s.plan_code");
    const trials = db.all("SELECT ta.*, r.name AS restaurant_name FROM tenant_addons ta JOIN restaurants r ON r.id = ta.restaurant_id WHERE r.is_demo = 0 AND ta.status = 'trial' AND ta.trial_ends_at >= ? ORDER BY ta.trial_ends_at ASC", nowIso);
    const activeAddons = db.get("SELECT COUNT(*) AS c FROM tenant_addons ta JOIN restaurants r ON r.id = ta.restaurant_id WHERE r.is_demo = 0 AND ta.status = 'active'").c;

    const renewalsDue = db.all(
      `SELECT s.id AS subscription_id, s.restaurant_id, r.name AS restaurant_name, s.plan_code, s.billing_cycle_months, s.agreed_price_paise, s.current_period_end, s.paid_through, s.price_status
       FROM subscriptions s JOIN restaurants r ON r.id = s.restaurant_id
       WHERE r.is_demo = 0 AND r.status = 'active' AND s.status = 'active' AND s.current_period_end IS NOT NULL
         AND s.current_period_end >= ? AND s.current_period_end <= ? ORDER BY s.current_period_end ASC`,
      nowIso, addDays(nowIso, Number(settings.renewal_notice_days || 7))
    );
    const overdueSubs = db.all(
      `SELECT s.id AS subscription_id, s.restaurant_id, r.name AS restaurant_name, s.plan_code, s.price_status, s.paid_through, s.current_period_end, s.status
       FROM subscriptions s JOIN restaurants r ON r.id = s.restaurant_id
       WHERE r.is_demo = 0 AND r.status = 'active' AND s.status = 'active'
         AND (s.price_status IN ('failed','overdue') OR (s.paid_through IS NULL AND s.current_period_start IS NOT NULL AND s.current_period_start < ?)
              OR (s.paid_through IS NOT NULL AND s.paid_through < ?))
       ORDER BY s.current_period_end ASC`,
      addDays(nowIso, -Number(settings.billing_grace_days || 0)), nowIso
    );

    const payments = db.all("SELECT method, amount_paise, paid_at FROM payments WHERE status = 'confirmed' AND paid_at >= ? AND paid_at <= ?", from, to);
    let collected = 0; let autopayCollected = 0; let manualCollected = 0;
    for (const p of payments) {
      collected += p.amount_paise;
      if (p.method === 'autopay') autopayCollected += p.amount_paise; else manualCollected += p.amount_paise;
    }
    const refunds = db.get("SELECT COALESCE(SUM(amount_paise),0) AS s FROM adjustments WHERE type IN ('refund','credit') AND created_at >= ? AND created_at <= ?", from, to).s;
    const expenses = db.get("SELECT COALESCE(SUM(amount_paise),0) AS s FROM platform_expenses WHERE status = 'active' AND expense_date >= ? AND expense_date <= ?", from.slice(0, 10), to.slice(0, 10)).s;
    const outstanding = db.get("SELECT COALESCE(SUM(total_paise),0) AS total, COUNT(*) AS c FROM invoices WHERE status IN ('pending','partial','failed')").total;
    const outstandingCount = db.get("SELECT COUNT(*) AS c FROM invoices WHERE status IN ('pending','partial','failed')").c;

    const prefs = db.all("SELECT p.mode, COUNT(*) AS c FROM payment_preferences p JOIN restaurants r ON r.id = p.restaurant_id WHERE r.is_demo = 0 AND r.status != 'deleted' GROUP BY p.mode");
    const cohort = { autopay: 0, manual: 0 };
    for (const p of prefs) cohort[p.mode] = p.c;
    const mandates = db.all("SELECT m.status, COUNT(*) AS c FROM mandates m JOIN restaurants r ON r.id = m.restaurant_id WHERE r.is_demo = 0 GROUP BY m.status");
    const mandateCounts = {};
    for (const m of mandates) mandateCounts[m.status] = m.c;
    const upcoming = db.get(
      `SELECT COALESCE(SUM(i.total_paise),0) AS total, COUNT(*) AS c FROM invoices i
       JOIN restaurants r ON r.id = i.restaurant_id
       JOIN payment_preferences p ON p.restaurant_id = i.restaurant_id AND p.mode = 'autopay'
       WHERE r.is_demo = 0 AND i.status IN ('pending','partial','failed') AND i.due_date IS NOT NULL AND i.due_date <= ?`,
      addDays(nowIso, Number(settings.renewal_notice_days || 7))
    );

    const openTickets = db.get("SELECT COUNT(*) AS c FROM support_tickets WHERE status IN ('open','in_progress')").c;
    const pendingInvites = db.get("SELECT COUNT(*) AS c FROM invites WHERE status = 'pending'").c;

    ctx.ok({
      range: { from, to },
      restaurants: { ...counts, total: counts.listed + counts.active + counts.suspended + counts.expired },
      invited, pending_invites: pendingInvites,
      plan_counts: planCounts.map((p) => ({ plan_code: p.plan_code, count: p.c })),
      trials: { active: trials.length, ending_soon: trials.filter((t) => t.trial_ends_at <= addDays(nowIso, 2)).length, items: trials.map((t) => ({ id: t.id, restaurant_id: t.restaurant_id, restaurant_name: t.restaurant_name, addon_code: t.addon_code, feature_key: t.feature_key, trial_started_at: t.trial_started_at, trial_ends_at: t.trial_ends_at })) },
      active_addons: activeAddons,
      renewals_due: { count: renewalsDue.length, amount_paise: renewalsDue.reduce((s, x) => s + x.agreed_price_paise, 0), items: renewalsDue },
      overdue_subscriptions: { count: overdueSubs.length, items: overdueSubs },
      finance: {
        collected_paise: collected, autopay_collected_paise: autopayCollected, manual_collected_paise: manualCollected,
        refunds_paise: refunds, expenses_paise: expenses, net_paise: collected - refunds - expenses,
        outstanding_paise: outstanding, outstanding_invoices: outstandingCount
      },
      autopay: {
        cohort, mandates: mandateCounts,
        upcoming_debits_paise: upcoming.total, upcoming_debits_count: upcoming.c,
        upcoming_window_days: Number(settings.renewal_notice_days || 7)
      },
      open_support_tickets: openTickets,
      grace_days: Number(settings.billing_grace_days || 0)
    });
  }, { auth: 'platform' });

  // ---------- P02 Invites ----------
  function inviteView(invite) {
    const { code_hash: _hash, ...rest } = invite;
    return rest;
  }

  r.get('/api/platform/invites', (ctx) => {
    const { db, nowIso } = ctx;
    db.run("UPDATE invites SET status = 'expired' WHERE status = 'pending' AND expires_at < ?", nowIso);
    const status = ctx.query.status;
    const rows = status
      ? db.all('SELECT * FROM invites WHERE status = ? ORDER BY created_at DESC LIMIT 200', status)
      : db.all('SELECT * FROM invites ORDER BY created_at DESC LIMIT 200');
    ctx.ok({ items: rows.map(inviteView) });
  }, { auth: 'platform' });

  r.post('/api/platform/invites', (ctx) => {
    const { db, body, nowIso } = ctx;
    const settings = getPlatformSettings(db);
    const ownerName = requireString(body.owner_name, 'Owner name', { max: 120 });
    const ownerEmail = requireString(body.owner_email, 'Owner email', { max: 254 }).toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(ownerEmail)) throw bad('Owner email is not valid');
    const ownerPhone = optionalString(body.owner_phone, 'Owner phone', { max: 30 });
    const restaurantName = requireString(body.restaurant_name, 'Restaurant name', { max: 120 });
    const planCode = oneOf(body.plan_code, 'Plan', PLAN_CODES);
    const note = optionalString(body.note, 'Note', { max: 500 });
    const expiryDays = body.expiry_days === undefined ? Number(settings.invite_expiry_days || 7) : toInt(body.expiry_days, 'Expiry days', { min: 1, max: 60 });
    if (db.get('SELECT id FROM users WHERE email = ?', ownerEmail)) throw conflict('email_in_use', 'A user already exists with this email');
    const existingPending = db.get("SELECT id FROM invites WHERE owner_email = ? AND status = 'pending'", ownerEmail);
    if (existingPending) throw conflict('invite_exists', 'A pending invitation already exists for this email. Revoke or resend it instead.');
    const code = `mnv_${randomToken(18)}`;
    const id = newId('inv_');
    const expiresAt = addDays(nowIso, expiryDays);
    db.run(
      `INSERT INTO invites (id, code_hash, code_prefix, owner_name, owner_email, owner_phone, restaurant_name, plan_code, status, expires_at, created_by, created_at, note)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?)`,
      id, sha256(code), code.slice(0, 8), ownerName, ownerEmail, ownerPhone, restaurantName, planCode, expiresAt, ctx.user.id, nowIso, note
    );
    platformAudit(ctx, { action: 'invite.created', resourceType: 'invite', resourceId: id, newValue: { owner_email: ownerEmail, restaurant_name: restaurantName, plan_code: planCode, expires_at: expiresAt } });
    const invite = db.get('SELECT * FROM invites WHERE id = ?', id);
    ctx.ok({ ...inviteView(invite), code, invite_path: `/invite/${code}` }, 201);
  }, { auth: 'platform' });

  r.post('/api/platform/invites/:id/resend', (ctx) => {
    const { db, params, nowIso } = ctx;
    const invite = db.get('SELECT * FROM invites WHERE id = ?', params.id);
    if (!invite) throw notFound('Invitation not found');
    if (invite.status === 'pending' && invite.expires_at < nowIso) {
      db.run("UPDATE invites SET status = 'expired' WHERE id = ?", invite.id);
      invite.status = 'expired';
    }
    if (invite.status !== 'pending') throw conflict('invite_not_pending', `Only pending invitations can be resent (this one is ${invite.status})`);
    const settings = getPlatformSettings(db);
    const code = `mnv_${randomToken(18)}`;
    const expiresAt = addDays(nowIso, Number(settings.invite_expiry_days || 7));
    db.run('UPDATE invites SET code_hash = ?, code_prefix = ?, expires_at = ? WHERE id = ?', sha256(code), code.slice(0, 8), expiresAt, invite.id);
    platformAudit(ctx, { action: 'invite.resent', resourceType: 'invite', resourceId: invite.id, newValue: { expires_at: expiresAt } });
    const updated = db.get('SELECT * FROM invites WHERE id = ?', invite.id);
    ctx.ok({ ...inviteView(updated), code, invite_path: `/invite/${code}` });
  }, { auth: 'platform' });

  r.post('/api/platform/invites/:id/revoke', (ctx) => {
    const { db, params, body, nowIso } = ctx;
    const invite = db.get('SELECT * FROM invites WHERE id = ?', params.id);
    if (!invite) throw notFound('Invitation not found');
    if (invite.status !== 'pending') throw conflict('invite_not_pending', `Only pending invitations can be revoked (this one is ${invite.status})`);
    const reason = optionalString(body.reason, 'Reason', { max: 300 });
    db.run("UPDATE invites SET status = 'revoked', revoked_reason = ? WHERE id = ?", reason, invite.id);
    platformAudit(ctx, { action: 'invite.revoked', resourceType: 'invite', resourceId: invite.id, reason });
    ctx.ok(inviteView(db.get('SELECT * FROM invites WHERE id = ?', invite.id)));
  }, { auth: 'platform' });
}

import { registerPlatformRestaurantRoutes } from './platform-restaurants.js';
import { registerPlatformSubscriptionRoutes } from './platform-subscriptions.js';
import { registerPlatformDataRoutes } from './platform-data.js';

export function createPlatformRoutes(helpers) {
  registerPlatformBaseRoutes(helpers);
  registerPlatformRestaurantRoutes(helpers);
  registerPlatformSubscriptionRoutes(helpers);
  registerPlatformOps(helpers);
  registerPlatformDataRoutes(helpers);
}
