import { FEATURES, FEATURE_MAP, PLAN_CODES } from '../../../packages/feature-catalog/index.js';
import { getPlatformSettings } from './db.js';
import { addDays, parseJson } from './util.js';

export function publishedPlanVersion(db, planCode) {
  const plan = db.get('SELECT * FROM plans WHERE code = ?', planCode);
  if (!plan || !plan.current_published_version_id) return null;
  return db.get('SELECT * FROM plan_versions WHERE id = ?', plan.current_published_version_id);
}

export function planVersionView(row) {
  if (!row) return null;
  return {
    id: row.id,
    plan_code: row.plan_code,
    version: row.version,
    name: row.name,
    description: row.description,
    prices: parseJson(row.prices_json, {}),
    features: parseJson(row.features_json, []),
    limits: parseJson(row.limits_json, {}),
    status: row.status,
    change_note: row.change_note,
    created_at: row.created_at,
    published_at: row.published_at
  };
}

export function allPublishedPlans(db) {
  return PLAN_CODES.map((code) => planVersionView(publishedPlanVersion(db, code))).filter(Boolean);
}

// Lazily expire feature add-on trials / paid add-ons whose end date passed.
export function expireAddons(db, nowIso) {
  db.run(
    `UPDATE tenant_addons SET status = 'expired', updated_at = ?
     WHERE status = 'trial' AND trial_ends_at IS NOT NULL AND trial_ends_at < ?`,
    nowIso, nowIso
  );
  db.run(
    `UPDATE tenant_addons SET status = 'expired', updated_at = ?
     WHERE status = 'active' AND ends_at IS NOT NULL AND ends_at < ?`,
    nowIso, nowIso
  );
}

export function subscriptionAccess(sub, restaurant, platformSettings, nowIso) {
  if (!restaurant) return { allowed: false, reason: 'restaurant_missing' };
  if (restaurant.status === 'deleted') return { allowed: false, reason: 'restaurant_deleted' };
  if (restaurant.status === 'listed') return { allowed: false, reason: 'awaiting_activation' };
  if (restaurant.status === 'suspended') return { allowed: false, reason: 'restaurant_suspended' };
  if (restaurant.status === 'expired') return { allowed: false, reason: 'subscription_expired' };
  if (Number(restaurant.access_enabled) !== 1) return { allowed: false, reason: 'access_disabled' };
  if (!sub) return { allowed: false, reason: 'no_subscription' };
  if (sub.status !== 'active') return { allowed: false, reason: `subscription_${sub.status}` };
  const now = new Date(nowIso);
  const graceDays = Number(platformSettings.billing_grace_days ?? 0);
  if (sub.paid_through && new Date(sub.paid_through) >= now) {
    return { allowed: true, reason: 'paid' };
  }
  if (sub.price_status === 'overdue' || sub.price_status === 'failed') {
    return { allowed: false, reason: 'subscription_overdue' };
  }
  const graceAnchor = sub.current_period_start || sub.started_at || sub.created_at;
  if (graceAnchor && now <= new Date(addDays(graceAnchor, graceDays))) {
    return { allowed: true, reason: graceDays > 0 ? 'grace_period' : 'due_today' };
  }
  return { allowed: false, reason: 'subscription_overdue' };
}

export function getActivePlanContext(db, restaurantId, nowIso) {
  const restaurant = db.get('SELECT * FROM restaurants WHERE id = ?', restaurantId);
  if (!restaurant) return { restaurant: null, subscription: null, planVersion: null, addons: [] };
  const subscriptions = db.all("SELECT * FROM subscriptions WHERE restaurant_id = ? ORDER BY created_at DESC", restaurantId);
  const subscription = subscriptions[0] || null;
  const planVersion = subscription ? db.get('SELECT * FROM plan_versions WHERE id = ?', subscription.plan_version_id) : null;
  expireAddons(db, nowIso);
  const addons = db.all("SELECT * FROM tenant_addons WHERE restaurant_id = ? AND status IN ('trial','active')", restaurantId);
  return { restaurant, subscription, planVersion, addons };
}

export function computeEntitlements(db, restaurantId, nowIso, { detail = true } = {}) {
  const platformSettings = getPlatformSettings(db);
  const { restaurant, subscription, planVersion, addons } = getActivePlanContext(db, restaurantId, nowIso);
  const access = subscriptionAccess(subscription, restaurant, platformSettings, nowIso);
  const planFeatures = new Set(planVersion ? parseJson(planVersion.features_json, []) : []);
  const addonByFeature = new Map();
  for (const a of addons) {
    if (a.status === 'active' && a.ends_at && a.ends_at < nowIso) continue;
    if (a.status === 'trial' && a.trial_ends_at && a.trial_ends_at < nowIso) continue;
    addonByFeature.set(a.feature_key, a);
  }
  const overrides = new Map(
    db.all('SELECT * FROM tenant_feature_overrides WHERE restaurant_id = ?', restaurantId).map((o) => [o.feature_key, o])
  );

  const raw = new Map();
  for (const feature of FEATURES) {
    const inPlan = planFeatures.has(feature.key);
    const addon = addonByFeature.get(feature.key) || null;
    const source = inPlan ? 'plan' : (addon ? (addon.status === 'trial' ? 'trial' : 'addon') : (addonByFeature.has(feature.key) ? 'addon' : 'none'));
    const entitled = inPlan || !!addon;
    const override = overrides.get(feature.key) || null;
    let enabled = executedBase(access.allowed, entitled, override);
    let reason;
    if (!access.allowed) reason = access.reason;
    else if (!entitled) reason = override && Number(override.manual_enabled) === 1 ? 'not_in_plan_or_addon' : 'not_entitled';
    else if (override && Number(override.manual_enabled) === 0) reason = 'manually_disabled';
    else reason = 'entitled';
    raw.set(feature.key, {
      key: feature.key,
      label: feature.label,
      category: feature.category,
      dependencies: feature.dependencies,
      in_plan: inPlan,
      addon: addon ? { id: addon.id, code: addon.addon_code, status: addon.status } : null,
      source,
      manual_override: override ? Boolean(Number(override.manual_enabled)) : null,
      override_reason: override?.reason || null,
      entitled,
      enabled,
      reason
    });
  }

  // Resolve dependencies iteratively (no cycles in catalog)
  const resolved = new Map();
  const resolving = new Set();
  function resolve(key) {
    if (resolved.has(key)) return resolved.get(key);
    if (resolving.has(key)) return raw.get(key);
    resolving.add(key);
    const item = { ...raw.get(key) };
    if (item.enabled) {
      for (const dep of item.dependencies || []) {
        const depItem = resolve(dep);
        if (!depItem.enabled) {
          item.enabled = false;
          item.reason = `dependency_missing:${dep}`;
          break;
        }
      }
    }
    resolving.delete(key);
    resolved.set(key, item);
    return item;
  }
  for (const feature of FEATURES) resolve(feature.key);

  const list = FEATURES.map((f) => resolved.get(f.key));
  const map = Object.fromEntries(list.map((f) => [f.key, f]));
  const limits = planVersion ? parseJson(planVersion.limits_json, {}) : {};
  const result = {
    restaurant_id: restaurantId,
    access_allowed: access.allowed,
    access_reason: access.reason,
    plan_code: subscription?.plan_code || null,
    plan_version_id: subscription?.plan_version_id || null,
    grace_days: platformSettings.billing_grace_days,
    effective: Object.fromEntries(list.map((f) => [f.key, f.enabled])),
    features: detail ? list : undefined
  };
  return { ...result, _map: map, limits, subscription, restaurant, planVersion };
}

function executedBase(accessAllowed, entitled, override) {
  if (!accessAllowed) return false;
  if (!entitled) return false;
  if (override && Number(override.manual_enabled) === 0) return false;
  return true;
}

export function isEnabled(db, restaurantId, featureKey, nowIso) {
  const { _map } = computeEntitlements(db, restaurantId, nowIso, { detail: false });
  return Boolean(_map[featureKey]?.enabled);
}

export function assertFeature(db, restaurantId, featureKey, nowIso) {
  const { _map, access_reason, access_allowed } = computeEntitlements(db, restaurantId, nowIso, { detail: false });
  const item = _map[featureKey];
  if (!item || !item.enabled) {
    const reason = item?.reason || access_reason || 'feature_disabled';
    const err = new Error(reason === 'not_entitled' || reason === 'not_in_plan_or_addon'
      ? 'This feature is not included in the current plan or add-on.'
      : reason === 'manually_disabled'
        ? 'This feature has been disabled for this restaurant by the platform owner.'
        : !access_allowed
          ? `Restaurant access is not active (${access_reason}).`
          : `Feature "${FEATURE_MAP[featureKey]?.label || featureKey}" is unavailable (${reason}).`);
    err.code = 'feature_not_entitled';
    err.status = 403;
    err.details = { feature: featureKey, reason };
    throw err;
  }
}

export function planLimitsFor(db, restaurantId, nowIso) {
  const { limits } = computeEntitlements(db, restaurantId, nowIso, { detail: false });
  return limits || {};
}

export function monthlyUsage(db, restaurantId, metric, nowIso) {
  const d = new Date(nowIso);
  const start = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1)).toISOString();
  const end = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1)).toISOString();
  const row = db.get(
    'SELECT COALESCE(SUM(quantity), 0) AS total FROM usage_events WHERE restaurant_id = ? AND metric = ? AND occurred_at >= ? AND occurred_at < ?',
    restaurantId, metric, start, end
  );
  return Number(row?.total || 0);
}

export function checkQuota(db, restaurantId, metric, nowIso, add = 1) {
  const limits = planLimitsFor(db, restaurantId, nowIso);
  const limit = Number(limits[metric] ?? 0);
  const used = monthlyUsage(db, restaurantId, metric, nowIso);
  return { allowed: used + add <= limit, used, limit, remaining: Math.max(0, limit - used) };
}

export function effectivePlanForDate(db, subscription, atIso) {
  if (subscription.scheduled_plan_code && subscription.scheduled_effective_date && atIso >= subscription.scheduled_effective_date) {
    return {
      plan_code: subscription.scheduled_plan_code,
      plan_version_id: subscription.scheduled_price_version_id,
      billing_cycle_months: subscription.scheduled_cycle_months
    };
  }
  return { plan_code: subscription.plan_code, plan_version_id: subscription.plan_version_id, billing_cycle_months: subscription.billing_cycle_months };
}

export { FEATURES, FEATURE_MAP, PLAN_CODES };
