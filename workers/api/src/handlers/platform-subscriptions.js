import {
  newId, requireString, optionalString, toInt, toPaise, oneOf, bad, conflict, notFound, addMonths, addDays, parseJson, toCsv
} from '../util.js';
import { getPlatformSettings, getSettings } from '../db.js';
import { computeEntitlements, planVersionView, publishedPlanVersion, allPublishedPlans, expireAddons } from '../entitlements.js';
import { ensurePeriodInvoice, invoiceTotals, planPriceFor } from '../billing.js';
import {
  startMandateAuthorization, cancelMandate, syncMandateFromProvider, scheduleForSubscription, scheduleCollection,
  mandateEvent, providerName
} from '../autopay.js';
import {
  FEATURES, FEATURE_KEYS, FEATURE_MAP, PLAN_CODES, SUPPORTED_BILLING_CYCLES, PLAN_LIMIT_DEFAULTS, ADDON_DEFAULTS
} from '../../../../packages/feature-catalog/index.js';
import { platformAudit, loadPlatformPlan } from './platform.js';

function featureDiff(db, restaurantId, fromPlanVersion, toPlanVersion, nowIso) {
  const current = new Set(parseJson(fromPlanVersion?.features_json, []));
  const next = new Set(parseJson(toPlanVersion?.features_json, []));
  const ent = computeEntitlements(db, restaurantId, nowIso, { detail: true });
  const addonFeatures = new Set(ent.features.filter((f) => f.addon).map((f) => f.key));
  const added = [...next].filter((k) => !current.has(k) && !addonFeatures.has(k));
  const removed = [...next].filter((k) => !current.has(k));
  const removedFeatures = [...current].filter((k) => !next.has(k) && !addonFeatures.has(k));
  return {
    added: added.map((k) => ({ key: k, label: FEATURE_MAP[k]?.label })),
    removed: removedFeatures.map((k) => ({ key: k, label: FEATURE_MAP[k]?.label })),
    retained: [...next].filter((k) => current.has(k)).map((k) => k),
    limits_from: parseJson(fromPlanVersion?.limits_json, {}),
    limits_to: parseJson(toPlanVersion?.limits_json, {})
  };
}

export function registerPlatformSubscriptionRoutes(r) {
  // ---------- P04 Pricing & plans ----------
  r.get('/api/platform/plans', (ctx) => {
    const { db } = ctx;
    ctx.ok({
      plans: PLAN_CODES.map((code) => {
        const data = loadPlatformPlan(db, code);
        return { code, ...data };
      }),
      feature_catalog: FEATURES,
      billing_cycles: SUPPORTED_BILLING_CYCLES,
      limits_schema: PLAN_LIMIT_DEFAULTS.starter
    });
  }, { auth: 'platform' });

  r.get('/api/platform/plans/:code/versions', (ctx) => {
    const { db, params } = ctx;
    if (!PLAN_CODES.includes(params.code)) throw notFound('Plan not found');
    const rows = db.all('SELECT * FROM plan_versions WHERE plan_code = ? ORDER BY version DESC', params.code);
    ctx.ok({ versions: rows.map(planVersionView) });
  }, { auth: 'platform' });

  r.put('/api/platform/plans/:code', (ctx) => {
    const { db, params, body, nowIso } = ctx;
    if (!PLAN_CODES.includes(params.code)) throw notFound('Plan not found');
    const data = loadPlatformPlan(db, params.code);
    if (!data) throw notFound('Plan not found');
    const validated = validatePlanPayload(body, data.published || data.draft);
    const publishNow = body.publish === true;
    const changeNote = optionalString(body.change_note, 'Change note', { max: 500 });
    const result = db.tx(() => {
      const maxVersion = db.get('SELECT COALESCE(MAX(version), 0) AS v FROM plan_versions WHERE plan_code = ?', params.code).v;
      const id = newId('pv_');
      const version = maxVersion + 1;
      db.run(
        `INSERT INTO plan_versions (id, plan_code, version, name, description, prices_json, features_json, limits_json, status, change_note, created_by, created_at, published_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        id, params.code, version, validated.name, validated.description, JSON.stringify(validated.prices),
        JSON.stringify(validated.features), JSON.stringify(validated.limits), publishNow ? 'published' : 'draft', changeNote, ctx.user.id, nowIso, publishNow ? nowIso : null
      );
      db.run(
        'UPDATE plans SET name = ?, description = ?, draft_version_id = ?, current_published_version_id = CASE WHEN ? = 1 THEN ? ELSE current_published_version_id END, updated_at = ? WHERE code = ?',
        validated.name, validated.description, publishNow ? null : id, publishNow ? 1 : 0, id, nowIso, params.code
      );
      platformAudit(ctx, {
        action: publishNow ? 'plan.version_published' : 'plan.draft_saved', resourceType: 'plan', resourceId: params.code,
        reason: changeNote, oldValue: data.published, newValue: { version_id: id, version, ...validated, published: publishNow }
      });
      return db.get('SELECT * FROM plan_versions WHERE id = ?', id);
    });
    ctx.ok({ plan_code: params.code, version: planVersionView(result), ...loadPlatformPlan(db, params.code) }, 201);
  }, { auth: 'platform' });

  r.post('/api/platform/plans/:code/publish', (ctx) => {
    const { db, params, body, nowIso } = ctx;
    if (!PLAN_CODES.includes(params.code)) throw notFound('Plan not found');
    const data = loadPlatformPlan(db, params.code);
    if (!data || !data.draft) throw conflict('no_draft', 'There is no saved draft to publish for this plan');
    db.tx(() => {
      db.run("UPDATE plan_versions SET status = 'published', published_at = ? WHERE id = ?", nowIso, data.draft.id);
      db.run('UPDATE plans SET current_published_version_id = ?, draft_version_id = NULL, name = ?, description = ?, updated_at = ? WHERE code = ?',
        data.draft.id, data.draft.name, data.draft.description, nowIso, params.code);
      platformAudit(ctx, { action: 'plan.draft_published', resourceType: 'plan', resourceId: params.code, reason: optionalString(body.reason, 'Reason', { max: 300 }), oldValue: data.published, newValue: data.draft });
    });
    ctx.ok({ plan_code: params.code, published: planVersionView(db.get('SELECT * FROM plan_versions WHERE id = ?', data.draft.id)), ...loadPlatformPlan(db, params.code) });
  }, { auth: 'platform' });

  // ---------- P06 Subscriptions ----------
  r.get('/api/platform/subscriptions', (ctx) => {
    const { db, nowIso } = ctx;
    const status = ctx.query.status || '';
    const plan = ctx.query.plan || '';
    const search = (ctx.query.search || '').trim().toLowerCase();
    const rows = db.all(
      `SELECT s.*, r.name AS restaurant_name, r.status AS restaurant_status, p.mode AS payment_mode,
              (SELECT COUNT(*) FROM mandates m WHERE m.restaurant_id = s.restaurant_id AND m.status = 'active') AS active_mandates
       FROM subscriptions s JOIN restaurants r ON r.id = s.restaurant_id
       LEFT JOIN payment_preferences p ON p.restaurant_id = s.restaurant_id
       WHERE r.is_demo = 0
         AND (? = '' OR s.status = ?)
         AND (? = '' OR s.plan_code = ?)
         AND (? = '' OR lower(r.name) LIKE ? OR s.id LIKE ?)
       ORDER BY s.created_at DESC LIMIT 300`,
      status, status, plan, plan, search, `%${search}%`, `%${search}%`
    );
    ctx.ok({ items: rows.map((s) => ({ ...s, plan_version: planVersionView(db.get('SELECT * FROM plan_versions WHERE id = ?', s.plan_version_id)), auto_renew: Boolean(s.auto_renew), cancel_at_period_end: Boolean(s.cancel_at_period_end) })) });
  }, { auth: 'platform' });

  r.get('/api/platform/restaurants/:id/subscription/preview', (ctx) => {
    const { db, params, nowIso } = ctx;
    const sub = db.get('SELECT * FROM subscriptions WHERE restaurant_id = ?', params.id);
    if (!sub) throw notFound('Subscription not found');
    const planCode = oneOf(ctx.query.plan_code || sub.plan_code, 'Plan', PLAN_CODES);
    const cycle = toInt(ctx.query.cycle_months || sub.billing_cycle_months || 1, 'Cycle', { min: 1, max: 12 });
    if (!SUPPORTED_BILLING_CYCLES.includes(cycle)) throw bad(`Billing cycle must be one of ${SUPPORTED_BILLING_CYCLES.join(', ')} months`);
    const target = publishedPlanVersion(db, planCode);
    if (!target) throw notFound('Plan not published');
    const current = db.get('SELECT * FROM plan_versions WHERE id = ?', sub.plan_version_id);
    const price = planPriceFor(target, cycle);
    if (price === null) throw bad('The selected cycle has no configured price');
    ctx.ok({
      from: { plan_code: sub.plan_code, billing_cycle_months: sub.billing_cycle_months, agreed_price_paise: sub.agreed_price_paise, plan_version_id: current?.id, plan_version: planVersionView(current) },
      to: { plan_code: planCode, billing_cycle_months: cycle, agreed_price_paise: price, plan_version_id: target.id, plan_version: planVersionView(target) },
      diff: featureDiff(db, params.id, current, target, nowIso)
    });
  }, { auth: 'platform' });

  r.get('/api/platform/restaurants/:id/subscription', (ctx) => {
    const { db, params, nowIso } = ctx;
    const restaurant = db.get('SELECT * FROM restaurants WHERE id = ? AND is_demo = 0', params.id);
    if (!restaurant) throw notFound('Restaurant not found');
    const sub = db.get('SELECT * FROM subscriptions WHERE restaurant_id = ?', restaurant.id);
    const pref = db.get('SELECT mode, updated_at FROM payment_preferences WHERE restaurant_id = ?', restaurant.id);
    const invoices = db.all('SELECT * FROM invoices WHERE restaurant_id = ? ORDER BY created_at DESC LIMIT 50', restaurant.id).map((i) => ({ ...i, totals: invoiceTotals(db, i.id) }));
    const addons = db.all('SELECT * FROM tenant_addons WHERE restaurant_id = ? ORDER BY created_at DESC', restaurant.id);
    const mandates = db.all('SELECT * FROM mandates WHERE restaurant_id = ? ORDER BY created_at DESC', restaurant.id);
    const ent = computeEntitlements(db, restaurant.id, nowIso, { detail: true });
    ctx.ok({
      restaurant: { id: restaurant.id, name: restaurant.name, status: restaurant.status, slug: restaurant.slug },
      subscription: sub ? { ...sub, plan_version: planVersionView(db.get('SELECT * FROM plan_versions WHERE id = ?', sub.plan_version_id)) } : null,
      entitlements: { access_allowed: ent.access_allowed, access_reason: ent.access_reason, effective: ent.effective, features: ent.features, limits: ent.limits },
      invoices, addons, mandates, payment_preference: pref || { mode: 'manual' },
      plans: allPublishedPlans(db).map((p) => ({ code: p.plan_code, name: p.name, prices: p.prices, description: p.description }))
    });
  }, { auth: 'platform' });

  r.post('/api/platform/restaurants/:id/subscription/assign', (ctx) => {
    const { db, params, body, nowIso, env } = ctx;
    const restaurant = db.get('SELECT * FROM restaurants WHERE id = ? AND is_demo = 0', params.id);
    if (!restaurant) throw notFound('Restaurant not found');
    if (restaurant.status === 'deleted') throw conflict('restaurant_deleted', 'Deleted restaurants cannot change subscriptions');
    const planCode = oneOf(body.plan_code, 'Plan', PLAN_CODES);
    const cycle = SUPPORTED_BILLING_CYCLES.includes(Number(body.billing_cycle_months)) ? Number(body.billing_cycle_months) : null;
    if (!cycle) throw bad(`Billing cycle must be one of ${SUPPORTED_BILLING_CYCLES.join(', ')} months`);
    const planVersion = publishedPlanVersion(db, planCode);
    if (!planVersion) throw notFound('Plan not published');
    const publishedPrice = planPriceFor(planVersion, cycle);
    if (publishedPrice === null) throw bad('The selected cycle has no configured price');
    const agreedPrice = body.agreed_price_paise === undefined || body.agreed_price_paise === null ? publishedPrice : toPaise(body.agreed_price_paise, 'Agreed price');
    const reason = requireString(body.reason, 'Reason', { max: 500 });
    const effective = body.effective === 'next_period' ? 'next_period' : 'now';
    const sub = db.get('SELECT * FROM subscriptions WHERE restaurant_id = ?', restaurant.id);
    if (!sub) throw notFound('Subscription not found');
    const settings = getPlatformSettings(db);

    const result = db.tx(() => {
      const old = { ...sub };
      let invoice = null;
      if (effective === 'next_period' && sub.status === 'active' && sub.paid_through && sub.paid_through > nowIso) {
        const effectiveDate = sub.current_period_end || sub.paid_through;
        db.run(
          'UPDATE subscriptions SET scheduled_plan_code = ?, scheduled_cycle_months = ?, scheduled_price_version_id = ?, scheduled_effective_date = ?, updated_at = ? WHERE id = ?',
          planCode, cycle, planVersion.id, effectiveDate, nowIso, sub.id
        );
      } else {
        const periodStart = sub.current_period_start || nowIso;
        const newPeriodEnd = sub.status === 'active' ? addMonths(periodStart, cycle) : sub.current_period_end;
        db.run(
          'UPDATE subscriptions SET plan_code = ?, plan_version_id = ?, billing_cycle_months = ?, agreed_price_paise = ?, current_period_end = ?, updated_at = ? WHERE id = ?',
          planCode, planVersion.id, cycle, agreedPrice, newPeriodEnd, nowIso, sub.id
        );
        const updated = db.get('SELECT * FROM subscriptions WHERE id = ?', sub.id);
        if (updated.status === 'active') {
          const invRes = ensurePeriodInvoice(db, updated, { createdBy: ctx.user.id, nowIso, graceDays: Number(settings.billing_grace_days || 0) });
          invoice = invRes.invoice;
          if (invoice && invRes.created) scheduleCollection(db, { invoice, nowIso, env, createdBy: ctx.user.id });
        }
      }
      platformAudit(ctx, {
        restaurantId: restaurant.id, action: 'subscription.changed', resourceType: 'subscription', resourceId: sub.id, reason,
        oldValue: { plan_code: old.plan_code, billing_cycle_months: old.billing_cycle_months, agreed_price_paise: old.agreed_price_paise, plan_version_id: old.plan_version_id },
        newValue: { plan_code: planCode, billing_cycle_months: cycle, agreed_price_paise: agreedPrice, plan_version_id: planVersion.id, effective }
      });
      return { subscription: db.get('SELECT * FROM subscriptions WHERE id = ?', sub.id), invoice };
    });
    ctx.ok({ ...result, subscription: { ...result.subscription, plan_version: planVersionView(planVersion) } });
  }, { auth: 'platform' });

  r.post('/api/platform/subscriptions/:id/cancel', (ctx) => {
    const { db, params, body, nowIso } = ctx;
    const sub = db.get('SELECT * FROM subscriptions WHERE id = ?', params.id);
    if (!sub) throw notFound('Subscription not found');
    if (sub.status === 'cancelled') throw conflict('already_cancelled', 'Subscription is already cancelled');
    const reason = requireString(body.reason, 'Reason', { max: 500 });
    const immediate = body.immediate === true;
    db.run(
      `UPDATE subscriptions SET cancel_at_period_end = 1, cancel_reason = ?, status = CASE WHEN ? = 1 THEN 'cancelled' ELSE status END, updated_at = ? WHERE id = ?`,
      reason, immediate ? 1 : 0, nowIso, sub.id
    );
    if (immediate) {
      db.run("UPDATE collection_attempts SET status = 'cancelled', failure_reason = 'subscription_cancelled', completed_at = ? WHERE restaurant_id = ? AND status IN ('scheduled','pending')", nowIso, sub.restaurant_id);
    }
    platformAudit(ctx, { restaurantId: sub.restaurant_id, action: immediate ? 'subscription.cancelled' : 'subscription.cancel_scheduled', resourceType: 'subscription', resourceId: sub.id, reason, oldValue: { status: sub.status, cancel_at_period_end: sub.cancel_at_period_end }, newValue: { status: immediate ? 'cancelled' : sub.status, cancel_at_period_end: true } });
    ctx.ok(db.get('SELECT * FROM subscriptions WHERE id = ?', sub.id));
  }, { auth: 'platform' });

  r.post('/api/platform/subscriptions/:id/renew', (ctx) => {
    const { db, params, body, nowIso, env } = ctx;
    const sub = db.get('SELECT * FROM subscriptions WHERE id = ?', params.id);
    if (!sub) throw notFound('Subscription not found');
    if (sub.status !== 'active') throw conflict('subscription_not_active', `Cannot renew a subscription that is ${sub.status}`);
    const settings = getPlatformSettings(db);
    // Ensure the current period is billed first if unpaid
    const currentInv = ensurePeriodInvoice(db, sub, { createdBy: ctx.user.id, nowIso, graceDays: Number(settings.billing_grace_days || 0) });
    if (currentInv.invoice && !currentInv.alreadyPaid) {
      if (currentInv.created) scheduleCollection(db, { invoice: currentInv.invoice, nowIso, env, createdBy: ctx.user.id });
      return ctx.ok({ invoice: currentInv.invoice, note: 'current_period_invoice_outstanding', created: currentInv.created });
    }
    const baseEnd = sub.current_period_end || nowIso;
    const nextStart = baseEnd;
    const nextEnd = addMonths(nextStart, sub.billing_cycle_months || 1);
    const current = db.get('SELECT * FROM plan_versions WHERE id = ?', sub.plan_version_id);
    const invRes = ensurePeriodInvoice(db, { ...sub, current_period_start: nextStart, current_period_end: nextEnd }, { createdBy: ctx.user.id, nowIso, graceDays: Number(settings.billing_grace_days || 0) });
    let scheduled = null;
    if (invRes.invoice && invRes.created) {
      scheduled = scheduleCollection(db, { invoice: invRes.invoice, nowIso, env, createdBy: ctx.user.id });
      db.run('UPDATE subscriptions SET current_period_end = ?, updated_at = ? WHERE id = ?', nextEnd, nowIso, sub.id);
    }
    platformAudit(ctx, { restaurantId: sub.restaurant_id, action: 'subscription.renewed', resourceType: 'subscription', resourceId: sub.id, reason: optionalString(body.reason, 'Reason', { max: 300 }), newValue: { period_start: nextStart, period_end: nextEnd, invoice_id: invRes.invoice?.id, plan_version_id: current?.id } });
    ctx.ok({ invoice: invRes.invoice, created: invRes.created, autopay: scheduled });
  }, { auth: 'platform' });

  // ---------- P06 / P15 add-ons & trials ----------
  r.get('/api/platform/addons', (ctx) => {
    ctx.ok({ items: ctx.db.all('SELECT * FROM addons ORDER BY code') });
  }, { auth: 'platform' });

  r.post('/api/platform/addons', (ctx) => {
    const { db, body } = ctx;
    const code = requireString(body.code, 'Add-on code', { max: 40 }).toLowerCase();
    if (!/^[a-z0-9_]+$/.test(code)) throw bad('Add-on code must use lowercase letters, numbers and underscores');
    if (db.get('SELECT code FROM addons WHERE code = ?', code)) throw conflict('addon_exists', 'An add-on with this code already exists');
    const featureKey = oneOf(body.feature_key, 'Feature', FEATURE_KEYS);
    const name = requireString(body.name, 'Name', { max: 100 });
    const pricePaise = toPaise(body.price_paise, 'Price');
    const durationMonths = body.duration_months === undefined ? 12 : toInt(body.duration_months, 'Duration months', { min: 1, max: 36 });
    const trialDays = body.trial_days === undefined ? 7 : toInt(body.trial_days, 'Trial days', { min: 0, max: 30 });
    db.run('INSERT INTO addons (code, name, description, feature_key, price_paise, duration_months, trial_days, active) VALUES (?, ?, ?, ?, ?, ?, ?, 1)',
      code, name, optionalString(body.description, 'Description', { max: 400 }), featureKey, pricePaise, durationMonths, trialDays);
    platformAudit(ctx, { action: 'addon.created', resourceType: 'addon', resourceId: code, newValue: { name, feature_key: featureKey, price_paise: pricePaise, trial_days: trialDays } });
    ctx.ok(db.get('SELECT * FROM addons WHERE code = ?', code), 201);
  }, { auth: 'platform' });

  r.put('/api/platform/addons/:code', (ctx) => {
    const { db, params, body } = ctx;
    const addon = db.get('SELECT * FROM addons WHERE code = ?', params.code);
    if (!addon) throw notFound('Add-on not found');
    const name = body.name === undefined ? addon.name : requireString(body.name, 'Name', { max: 100 });
    const description = body.description === undefined ? addon.description : optionalString(body.description, 'Description', { max: 400 });
    const featureKey = body.feature_key === undefined ? addon.feature_key : oneOf(body.feature_key, 'Feature', FEATURE_KEYS);
    const pricePaise = body.price_paise === undefined ? addon.price_paise : toPaise(body.price_paise, 'Price');
    const durationMonths = body.duration_months === undefined ? addon.duration_months : toInt(body.duration_months, 'Duration months', { min: 1, max: 36 });
    const trialDays = body.trial_days === undefined ? addon.trial_days : toInt(body.trial_days, 'Trial days', { min: 0, max: 30 });
    const active = body.active === undefined ? addon.active : (body.active ? 1 : 0);
    db.run('UPDATE addons SET name = ?, description = ?, feature_key = ?, price_paise = ?, duration_months = ?, trial_days = ?, active = ? WHERE code = ?',
      name, description, featureKey, pricePaise, durationMonths, trialDays, active, addon.code);
    platformAudit(ctx, { action: 'addon.updated', resourceType: 'addon', resourceId: addon.code, oldValue: addon, newValue: { name, feature_key: featureKey, price_paise: pricePaise, trial_days: trialDays, active } });
    ctx.ok(db.get('SELECT * FROM addons WHERE code = ?', addon.code));
  }, { auth: 'platform' });

  r.get('/api/platform/trials', (ctx) => {
    const { db, nowIso } = ctx;
    expireAddons(db, nowIso);
    const rows = db.all(
      `SELECT ta.*, r.name AS restaurant_name, a.name AS addon_name, a.price_paise AS addon_price_paise
       FROM tenant_addons ta JOIN restaurants r ON r.id = ta.restaurant_id
       LEFT JOIN addons a ON a.code = ta.addon_code
       WHERE r.is_demo = 0 ORDER BY ta.created_at DESC LIMIT 300`
    );
    ctx.ok({ items: rows, now: nowIso });
  }, { auth: 'platform' });

  // ---------- P16 AutoPay (platform) ----------
  r.get('/api/platform/autopay/overview', (ctx) => {
    const { db, nowIso } = ctx;
    const to = ctx.query.to || nowIso;
    const from = ctx.query.from || addDays(nowIso, -30);
    const settings = getPlatformSettings(db);
    const restaurants = db.all("SELECT COUNT(*) AS c FROM restaurants WHERE is_demo = 0 AND status != 'deleted'")[0].c;
    const prefs = db.all("SELECT p.mode, COUNT(*) AS c FROM payment_preferences p JOIN restaurants r ON r.id = p.restaurant_id WHERE r.is_demo = 0 AND r.status != 'deleted' GROUP BY p.mode");
    const cohort = { autopay: 0, manual: 0 };
    for (const p of prefs) cohort[p.mode] = p.c;
    const mandates = db.all(
      `SELECT m.status, COUNT(*) AS c, COALESCE(SUM(m.accepted_amount_paise),0) AS amount FROM mandates m JOIN restaurants r ON r.id = m.restaurant_id WHERE r.is_demo = 0 GROUP BY m.status`
    );
    const mandateCounts = {};
    for (const m of mandates) mandateCounts[m.status] = { count: m.c, amount_paise: m.amount };
    const attempts = db.all(
      `SELECT ca.status, COUNT(*) AS c, COALESCE(SUM(ca.amount_paise),0) AS amount, ca.failure_reason
       FROM collection_attempts ca JOIN restaurants r ON r.id = ca.restaurant_id
       WHERE r.is_demo = 0 AND ca.created_at >= ? AND ca.created_at <= ? GROUP BY ca.status, ca.failure_reason`,
      from, to
    );
    let success = 0; let successAmount = 0; let failed = 0; let failedAmount = 0;
    const failureReasons = {};
    for (const a of attempts) {
      if (a.status === 'success') { success += a.c; successAmount += a.amount; }
      if (a.status === 'failed') { failed += a.c; failedAmount += a.amount; failureReasons[a.failure_reason || 'unknown'] = (failureReasons[a.failure_reason || 'unknown'] || 0) + a.c; }
    }
    const upcoming = db.get(
      `SELECT COALESCE(SUM(i.total_paise),0) AS total, COUNT(*) AS c FROM invoices i
       JOIN restaurants r ON r.id = i.restaurant_id
       JOIN payment_preferences p ON p.restaurant_id = i.restaurant_id AND p.mode = 'autopay'
       WHERE r.is_demo = 0 AND i.status IN ('pending','partial','failed') AND i.due_date IS NOT NULL AND i.due_date <= ?`,
      addDays(nowIso, 7)
    );
    const reauthCount = db.get("SELECT COUNT(*) AS c FROM mandate_events WHERE type = 'mandate.reauthorization_required' AND created_at >= ? AND created_at <= ?", from, to).c;
    ctx.ok({
      range: { from, to },
      cohort: { ...cohort, restaurants, adoption_pct: restaurants ? Math.round((cohort.autopay / restaurants) * 100) : 0 },
      mandates: mandateCounts,
      collections: { success_count: success, success_amount_paise: successAmount, failed_count: failed, failed_amount_paise: failedAmount, failure_reasons: failureReasons },
      upcoming_debits: { count: upcoming.c, amount_paise: upcoming.total, window_days: 7 },
      reauthorization_required_events: reauthCount,
      provider: providerName(ctx.env),
      sandbox: true
    });
  }, { auth: 'platform' });

  r.get('/api/platform/autopay/mandates', (ctx) => {
    const { db } = ctx;
    const status = ctx.query.status || '';
    const plan = ctx.query.plan || '';
    const mode = ctx.query.payment_mode || '';
    const search = (ctx.query.search || '').trim().toLowerCase();
    const rows = db.all(
      `SELECT m.*, r.name AS restaurant_name, r.status AS restaurant_status, p.mode AS payment_mode
       FROM mandates m JOIN restaurants r ON r.id = m.restaurant_id
       LEFT JOIN payment_preferences p ON p.restaurant_id = m.restaurant_id
       WHERE r.is_demo = 0
         AND (? = '' OR m.status = ?)
         AND (? = '' OR m.plan_code = ?)
         AND (? = '' OR COALESCE(p.mode,'manual') = ?)
         AND (? = '' OR lower(r.name) LIKE ? OR m.provider_ref LIKE ?)
       ORDER BY m.created_at DESC LIMIT 300`,
      status, status, plan, plan, mode, mode, search, `%${search}%`, `%${search}%`
    );
    ctx.ok({ items: rows.map((m) => ({ ...m, provider_ref_masked: `${m.provider_ref.slice(0, 10)}…${m.provider_ref.slice(-4)}` })) });
  }, { auth: 'platform' });

  r.get('/api/platform/autopay/mandates/:id', (ctx) => {
    const { db, params } = ctx;
    const mandate = db.get('SELECT * FROM mandates WHERE id = ?', params.id);
    if (!mandate) throw notFound('Mandate not found');
    const restaurant = db.get('SELECT id, name, email, phone, status FROM restaurants WHERE id = ?', mandate.restaurant_id);
    const events = db.all('SELECT * FROM mandate_events WHERE mandate_id = ? ORDER BY created_at DESC, id DESC', mandate.id).map((e) => ({ ...e, detail: parseJson(e.detail, null) }));
    const attempts = db.all('SELECT * FROM collection_attempts WHERE mandate_id = ? ORDER BY created_at DESC', mandate.id);
    const invoices = db.all('SELECT * FROM invoices WHERE restaurant_id = ? ORDER BY created_at DESC LIMIT 20', mandate.restaurant_id).map((i) => ({ ...i, totals: invoiceTotals(db, i.id) }));
    const pref = db.get('SELECT * FROM payment_preferences WHERE restaurant_id = ?', mandate.restaurant_id);
    ctx.ok({
      mandate: { ...mandate, provider_ref_masked: `${mandate.provider_ref.slice(0, 10)}…${mandate.provider_ref.slice(-4)}` },
      restaurant, events, collection_attempts: attempts, invoices,
      payment_preference: pref,
      plan_version: planVersionView(db.get('SELECT * FROM plan_versions WHERE id = ?', mandate.plan_version_id))
    });
  }, { auth: 'platform' });

  r.post('/api/platform/autopay/mandates/:id/cancel', (ctx) => {
    const { db, params, body, nowIso } = ctx;
    const mandate = db.get('SELECT * FROM mandates WHERE id = ?', params.id);
    if (!mandate) throw notFound('Mandate not found');
    const reason = requireString(body.reason, 'Reason', { max: 500 });
    const updated = cancelMandate(db, { mandateId: mandate.id, reason, actorId: ctx.user.id, actorRole: 'platform_owner', source: 'operator', nowIso });
    db.run('INSERT INTO provider_state (provider_ref, kind, state_json, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(provider_ref) DO UPDATE SET state_json = excluded.state_json, updated_at = excluded.updated_at',
      mandate.provider_ref, 'mandate', JSON.stringify({ status: 'cancelled' }), nowIso);
    ctx.ok({ ...updated, provider_ref_masked: `${updated.provider_ref.slice(0, 10)}…${updated.provider_ref.slice(-4)}` });
  }, { auth: 'platform' });

  r.post('/api/platform/autopay/mandates/:id/query', (ctx) => {
    const { db, params, nowIso, env } = ctx;
    const result = syncMandateFromProvider(db, { mandateId: params.id, nowIso, env });
    platformAudit(ctx, { restaurantId: result.mandate.restaurant_id, action: 'autopay.mandate_queried', resourceType: 'mandate', resourceId: params.id, newValue: { reconciled: result.reconciled } });
    ctx.ok(result);
  }, { auth: 'platform' });

  r.post('/api/platform/autopay/mandates/:id/note', (ctx) => {
    const { db, params, body, nowIso } = ctx;
    const mandate = db.get('SELECT * FROM mandates WHERE id = ?', params.id);
    if (!mandate) throw notFound('Mandate not found');
    const note = requireString(body.note, 'Note', { max: 1000 });
    mandateEvent(db, mandate.id, 'operator.note', { note }, 'operator', ctx.user.id, nowIso);
    platformAudit(ctx, { restaurantId: mandate.restaurant_id, action: 'autopay.note_added', resourceType: 'mandate', resourceId: mandate.id, reason: note });
    ctx.ok({ noted: true });
  }, { auth: 'platform' });

  r.get('/api/platform/autopay/export.csv', (ctx) => {
    const { db } = ctx;
    const rows = db.all(
      `SELECT m.*, r.name AS restaurant_name, p.mode AS payment_mode FROM mandates m JOIN restaurants r ON r.id = m.restaurant_id
       LEFT JOIN payment_preferences p ON p.restaurant_id = m.restaurant_id WHERE r.is_demo = 0 ORDER BY m.created_at DESC`
    );
    const csv = toCsv(['restaurant_name', 'payment_mode', 'plan_code', 'status', 'accepted_amount_paise', 'interval_months', 'provider', 'created_at', 'authorized_at', 'cancelled_at', 'cancel_reason'], rows);
    ctx.raw(200, csv, 'text/csv; charset=utf-8', { 'content-disposition': 'attachment; filename="autopay-mandates.csv"' });
  }, { auth: 'platform' });

  // ---------- Job runner ----------
  r.post('/api/platform/jobs/run', (ctx) => {
    const { db, nowIso } = ctx;
    const type = body_type(ctx.body);
    if (!['trials', 'subscriptions', 'all'].includes(type)) throw bad('Job type must be trials, subscriptions or all');
    const settings = getPlatformSettings(db);
    const jobId = newId('job_');
    db.run('INSERT INTO jobs (id, type, status, payload_json, created_at) VALUES (?, ?, ?, ?, ?)', jobId, type, 'pending', null, nowIso);
    const result = db.tx(() => {
      let expiredTrials = 0; let overdue = 0; let renewalInvoices = 0;
      if (type === 'trials' || type === 'all') {
        expiredTrials = db.run("UPDATE tenant_addons SET status = 'expired', updated_at = ? WHERE status IN ('trial','active') AND ((status = 'trial' AND trial_ends_at < ?) OR (status = 'active' AND ends_at IS NOT NULL AND ends_at < ?))", nowIso, nowIso, nowIso).changes;
      }
      if (type === 'subscriptions' || type === 'all') {
        const subs = db.all("SELECT s.* FROM subscriptions s JOIN restaurants r ON r.id = s.restaurant_id WHERE r.is_demo = 0 AND r.status = 'active' AND s.status = 'active'");
        for (const sub of subs) {
          const graceEnd = sub.current_period_start ? addDays(sub.current_period_start, Number(settings.billing_grace_days || 0)) : null;
          const paid = sub.paid_through && sub.paid_through >= nowIso;
          if (!paid && graceEnd && graceEnd < nowIso && sub.price_status !== 'overdue') {
            db.run("UPDATE subscriptions SET price_status = 'overdue', updated_at = ? WHERE id = ?", nowIso, sub.id);
            overdue += 1;
            platformAudit(ctx, { restaurantId: sub.restaurant_id, action: 'subscription.overdue', resourceType: 'subscription', resourceId: sub.id, newValue: { price_status: 'overdue' } });
          }
          if (sub.cancel_at_period_end && sub.current_period_end && sub.current_period_end <= nowIso && sub.status === 'active') {
            db.run("UPDATE subscriptions SET status = 'cancelled', updated_at = ? WHERE id = ?", nowIso, sub.id);
            db.run("UPDATE restaurants SET status = 'expired', updated_at = ? WHERE id = ? AND status = 'active'", nowIso, sub.restaurant_id);
          }
          if ((sub.current_period_end && sub.current_period_end <= addDays(nowIso, Number(settings.renewal_notice_days || 7))) && paid) {
            const invRes = ensurePeriodInvoice(db, sub, { createdBy: ctx.user.id, nowIso, graceDays: Number(settings.billing_grace_days || 0) });
            if (invRes.invoice && invRes.created) {
              renewalInvoices += 1;
              scheduleCollection(db, { invoice: invRes.invoice, nowIso, env: ctx.env, createdBy: ctx.user.id });
            }
          }
        }
      }
      db.run("UPDATE jobs SET status = 'done', processed_at = ? WHERE id = ?", nowIso, jobId);
      platformAudit(ctx, { action: 'platform.job_run', resourceType: 'job', resourceId: jobId, newValue: { type, expired_trials: expiredTrials, overdue, renewal_invoices: renewalInvoices } });
      return { job_id: jobId, type, expired_trials: expiredTrials, overdue_subscriptions: overdue, renewal_invoices: renewalInvoices };
    });
    ctx.ok(result);
  }, { auth: 'platform' });
}

function body_type(body) {
  return body && typeof body.type === 'string' ? body.type : 'all';
}

function validatePlanPayload(body, currentPublished) {
  const name = requireString(body.name ?? currentPublished?.name, 'Plan name', { max: 80 });
  const description = requireString(body.description ?? currentPublished?.description, 'Plan description', { max: 500 });
  const pricesIn = body.prices ?? currentPublished?.prices ?? {};
  const prices = {};
  for (const cycle of SUPPORTED_BILLING_CYCLES) {
    const raw = pricesIn[String(cycle)] ?? pricesIn[cycle];
    prices[String(cycle)] = raw === undefined || raw === null ? 0 : toPaise(raw, `${cycle}-month price`);
  }
  const featuresIn = body.features ?? currentPublished?.features ?? [];
  const enabled = new Set(Array.isArray(featuresIn) ? featuresIn : Object.entries(featuresIn).filter(([, v]) => v).map(([k]) => k));
  for (const key of enabled) if (!FEATURE_KEYS.includes(key)) throw bad(`Unknown feature: ${key}`);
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
