import {
  newId, sha256, hashPassword, verifyPassword, validatePassword, isEmail, requireString, optionalString, bad,
  unauthorized, forbidden, conflict, notFound, slugify, addDays, parseJson
} from '../util.js';
import {
  createSession, sessionCookie, clearSessionCookie, publicUser, verifyCurrentPassword, loginRateLimitKey,
  createPasswordResetToken
} from '../auth.js';
import { audit, getSettings, DEFAULT_RESTAURANT_SETTINGS } from '../db.js';
import { computeEntitlements, publishedPlanVersion, planVersionView } from '../entitlements.js';

function restaurantSummary(db, restaurantId) {
  if (!restaurantId) return null;
  const r = db.get('SELECT id, name, slug, status, is_demo, access_enabled FROM restaurants WHERE id = ?', restaurantId);
  if (!r) return null;
  return { id: r.id, name: r.name, slug: r.slug, status: r.status, is_demo: Boolean(r.is_demo), access_enabled: Boolean(r.access_enabled) };
}

export function mePayload(ctx) {
  const { db, user, session, nowIso } = ctx;
  const payload = {
    user: publicUser(user),
    csrf_token: session.csrf_token,
    session_expires_at: session.expires_at,
    restaurant: restaurantSummary(db, user.restaurant_id)
  };
  if (user.restaurant_id && user.role !== 'platform_owner') {
    const ent = computeEntitlements(db, user.restaurant_id, nowIso, { detail: true });
    payload.entitlements = {
      access_allowed: ent.access_allowed,
      access_reason: ent.access_reason,
      plan_code: ent.plan_code,
      effective: ent.effective,
      features: ent.features,
      limits: ent.limits
    };
    const sub = db.get('SELECT * FROM subscriptions WHERE restaurant_id = ?', user.restaurant_id);
    payload.subscription = sub ? {
      plan_code: sub.plan_code, status: sub.status, price_status: sub.price_status,
      billing_cycle_months: sub.billing_cycle_months, paid_through: sub.paid_through,
      current_period_end: sub.current_period_end
    } : null;
  }
  return payload;
}

export function createAuthRoutes(r) {
  r.post('/api/auth/login', (ctx) => {
    const { db, body, nowIso, ip } = ctx;
    const email = requireString(body.email, 'Email', { max: 254 }).toLowerCase();
    const password = typeof body.password === 'string' ? body.password : '';
    if (!ctx.rateLimit(`login-ip:${ip}`, 200, 60_000)) {
      return ctx.fail(429, 'rate_limited', 'Too many attempts. Please wait a minute and try again.');
    }
    const key = loginRateLimitKey(ip, email);
    if (!ctx.loginGuard.check(key, 5, 15 * 60_000)) {
      audit(db, { action: 'auth.login_rate_limited', resourceType: 'user', resourceId: null, newValue: { email: email.slice(0, 5) + '…' }, ip, now: nowIso });
      return ctx.fail(429, 'rate_limited', 'Too many failed sign-in attempts. Try again in 15 minutes.');
    }
    const user = db.get('SELECT * FROM users WHERE email = ?', email);
    if (!user || !user.active || !verifyPassword(password, user.password_hash)) {
      ctx.loginGuard.fail(key, 15 * 60_000);
      audit(db, { action: 'auth.login_failed', resourceType: 'user', resourceId: user?.id || null, newValue: { email: email.slice(0, 5) + '…' }, ip, now: nowIso });
      return ctx.fail(401, 'invalid_credentials', 'Email or password is incorrect');
    }
    if (user.restaurant_id) {
      const rest = db.get('SELECT status FROM restaurants WHERE id = ?', user.restaurant_id);
      if (!rest || rest.status === 'deleted') return ctx.fail(403, 'account_unavailable', 'This restaurant account is no longer available');
    }
    const session = createSession(db, user.id, { ip, userAgent: ctx.req.headers['user-agent'], nowIso });
    ctx.loginGuard.reset(key);
    audit(db, { actorId: user.id, actorRole: user.role, restaurantId: user.restaurant_id, action: 'auth.login', resourceType: 'user', resourceId: user.id, ip, now: nowIso });
    ctx.session = { ...session, csrf_token: session.csrf, user_id: user.id };
    const data = mePayload({ ...ctx, user, session: { csrf_token: session.csrf, expires_at: session.expiresAt } });
    ctx.ok(data, 200, {}, [sessionCookie(session.token, { secure: ctx.req.headers['x-forwarded-proto'] === 'https', maxAge: (new Date(session.expiresAt) - ctx.nowDate) / 1000 })]);
  });

  r.post('/api/auth/logout', (ctx) => {
    const { db, session, nowIso, user } = ctx;
    db.run('UPDATE sessions SET revoked_at = ? WHERE token_hash = ? AND revoked_at IS NULL', nowIso, session.token_hash);
    audit(db, { actorId: user.id, actorRole: user.role, restaurantId: user.restaurant_id, action: 'auth.logout', resourceType: 'user', resourceId: user.id, ip: ctx.ip, now: nowIso });
    ctx.ok({ logged_out: true }, 200, {}, [clearSessionCookie()]);
  }, { auth: 'any' });

  r.get('/api/auth/me', (ctx) => {
    if (!ctx.user) {
      return ctx.ok({ user: null, csrf_token: null, session_expires_at: null, restaurant: null });
    }
    return ctx.ok(mePayload(ctx));
  }, { auth: 'public' });

  r.post('/api/auth/change-password', (ctx) => {
    const { db, body, user, session, nowIso } = ctx;
    verifyCurrentPassword(db, user, body.current_password);
    const next = body.new_password;
    const err = validatePassword(next);
    if (err) throw bad(err);
    if (next === body.current_password) throw bad('New password must be different from the current password');
    db.run('UPDATE users SET password_hash = ?, must_change_password = 0, updated_at = ? WHERE id = ?', hashPassword(next), nowIso, user.id);
    db.run('UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND token_hash != ? AND revoked_at IS NULL', nowIso, user.id, session.token_hash);
    audit(db, { actorId: user.id, actorRole: user.role, restaurantId: user.restaurant_id, action: 'auth.password_changed', resourceType: 'user', resourceId: user.id, ip: ctx.ip, now: nowIso });
    ctx.ok({ changed: true });
  }, { auth: 'any' });

  r.post('/api/auth/reauth', (ctx) => {
    const { db, body, user, session, nowIso } = ctx;
    verifyCurrentPassword(db, user, body.password);
    const until = new Date(ctx.nowDate.getTime() + 10 * 60_000).toISOString();
    db.run('UPDATE sessions SET reauth_until = ? WHERE token_hash = ?', until, session.token_hash);
    audit(db, { actorId: user.id, actorRole: user.role, restaurantId: user.restaurant_id, action: 'auth.reauth', resourceType: 'user', resourceId: user.id, now: nowIso });
    ctx.ok({ reauth_until: until });
  }, { auth: 'any' });

  r.post('/api/auth/reset-password', (ctx) => {
    const { db, body, nowIso } = ctx;
    if (!ctx.rateLimit(`reset:${ctx.ip}`, 20, 15 * 60_000)) return ctx.fail(429, 'rate_limited', 'Too many attempts. Try again later.');
    const token = requireString(body.token, 'Reset token', { max: 200 });
    const newPassword = body.new_password;
    const err = validatePassword(newPassword);
    if (err) throw bad(err);
    const row = db.get('SELECT * FROM password_reset_tokens WHERE token_hash = ?', sha256(token));
    if (!row || row.used_at || row.expires_at < nowIso) {
      return ctx.fail(400, 'invalid_reset_token', 'This reset link is invalid, expired or already used.');
    }
    const user = db.get('SELECT * FROM users WHERE id = ?', row.user_id);
    if (!user || !user.active) return ctx.fail(400, 'invalid_reset_token', 'This reset link is invalid, expired or already used.');
    db.tx(() => {
      db.run('UPDATE password_reset_tokens SET used_at = ? WHERE id = ?', nowIso, row.id);
      db.run('UPDATE users SET password_hash = ?, must_change_password = 0, updated_at = ? WHERE id = ?', hashPassword(newPassword), nowIso, user.id);
      db.run('UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL', nowIso, user.id);
      audit(db, { actorId: user.id, actorRole: user.role, restaurantId: user.restaurant_id, action: 'auth.password_reset_consumed', resourceType: 'user', resourceId: user.id, ip: ctx.ip, now: nowIso });
    });
    ctx.ok({ reset: true });
  });

  // --- Public invitation validation and acceptance ---
  function loadInvite(db, code, nowIso) {
    const invite = db.get('SELECT * FROM invites WHERE code_hash = ?', sha256(code));
    if (!invite) return null;
    if (invite.status === 'pending' && invite.expires_at < nowIso) {
      db.run("UPDATE invites SET status = 'expired' WHERE id = ?", invite.id);
      invite.status = 'expired';
    }
    return invite;
  }

  r.get('/api/invites/:code', (ctx) => {
    const { db, params, nowIso } = ctx;
    const invite = loadInvite(db, params.code, nowIso);
    if (!invite) return ctx.fail(404, 'invite_not_found', 'This invitation link is not valid.');
    const plan = publishedPlanVersion(db, invite.plan_code);
    const planView = planVersionView(plan);
    const maskedEmail = invite.owner_email.replace(/^(.).*(@.*)$/, '$1***$2');
    if (invite.status !== 'pending') {
      return ctx.fail(410, 'invite_unavailable', invite.status === 'accepted' ? 'This invitation has already been used.' : invite.status === 'revoked' ? 'This invitation was revoked.' : 'This invitation has expired.');
    }
    ctx.ok({
      restaurant_name: invite.restaurant_name,
      owner_name: invite.owner_name,
      owner_email_masked: maskedEmail,
      plan: planView ? { code: planView.plan_code, name: planView.name, prices: planView.prices, description: planView.description } : null,
      expires_at: invite.expires_at
    });
  });

  r.post('/api/invites/accept', (ctx) => {
    const { db, body, nowIso, ip } = ctx;
    if (!ctx.rateLimit(`invite-accept:${ip}`, 20, 15 * 60_000)) return ctx.fail(429, 'rate_limited', 'Too many attempts. Try again later.');
    const code = requireString(body.code, 'Invitation code', { max: 200 });
    const password = body.password;
    const err = validatePassword(password);
    if (err) throw bad(err);
    const invite = loadInvite(db, code, nowIso);
    if (!invite) return ctx.fail(404, 'invite_not_found', 'This invitation link is not valid.');
    if (invite.status !== 'pending') return ctx.fail(410, 'invite_unavailable', 'This invitation is no longer available.');
    const existingUser = db.get('SELECT id FROM users WHERE email = ?', invite.owner_email.toLowerCase());
    if (existingUser) throw conflict('email_in_use', 'An account already exists for this email address');
    const planVersion = publishedPlanVersion(db, invite.plan_code);
    if (!planVersion) throw bad('The invited plan is not available');
    const prices = parseJson(planVersion.prices_json, {});
    const monthlyPrice = Number(prices['1'] ?? 0);
    const phone = optionalString(body.phone, 'Phone', { max: 30 }) || invite.owner_phone;
    const address = optionalString(body.address, 'Address', { max: 300 });
    const result = db.tx(() => {
      const baseSlug = slugify(invite.restaurant_name) || 'restaurant';
      let slug = baseSlug;
      let i = 2;
      while (db.get('SELECT id FROM restaurants WHERE slug = ?', slug)) { slug = `${baseSlug}-${i++}`; }
      const restaurantId = newId('rst_');
      db.run(
        `INSERT INTO restaurants (id, slug, name, owner_name, email, phone, address, status, access_enabled, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'listed', 1, ?, ?)`,
        restaurantId, slug, invite.restaurant_name, invite.owner_name, invite.owner_email.toLowerCase(), phone, address, nowIso, nowIso
      );
      const subId = newId('sub_');
      db.run(
        `INSERT INTO subscriptions (id, restaurant_id, plan_code, plan_version_id, billing_cycle_months, agreed_price_paise, status, price_status, created_at, updated_at)
         VALUES (?, ?, ?, ?, 1, ?, 'pending_activation', 'pending', ?, ?)`,
        subId, restaurantId, invite.plan_code, planVersion.id, monthlyPrice, nowIso, nowIso
      );
      db.run('INSERT INTO payment_preferences (restaurant_id, mode, updated_at) VALUES (?, ?, ?)', restaurantId, 'manual', nowIso);
      const iframe = {};
      const settingsRow = { ...DEFAULT_RESTAURANT_SETTINGS, receipt_header: invite.restaurant_name };
      db.run('INSERT INTO settings (restaurant_id, json, version, updated_at) VALUES (?, ?, 1, ?)', restaurantId, JSON.stringify(settingsRow), nowIso);
      const outletId = newId('out_');
      db.run('INSERT INTO outlets (id, restaurant_id, name, is_default, address, created_at) VALUES (?, ?, ?, 1, ?, ?)', outletId, restaurantId, 'Main Outlet', address, nowIso);

      // Seed menu from default template (initial empty menu only)
      const catMap = new Map();
      for (const c of db.all('SELECT * FROM default_menu_categories WHERE active = 1 ORDER BY sort_order')) {
        const cid = newId('mcat_');
        catMap.set(c.id, cid);
        db.run('INSERT INTO menu_categories (id, restaurant_id, name, description, sort_order, active, created_at) VALUES (?, ?, ?, NULL, ?, 1, ?)',
          cid, restaurantId, c.name, c.sort_order, nowIso);
      }
      for (const item of db.all('SELECT * FROM default_menu_items ORDER BY sort_order')) {
        const catId = catMap.get(item.category_id);
        if (!catId) continue;
        db.run(
          `INSERT INTO menu_items (id, restaurant_id, category_id, name, description, price_paise, diet, available, sold_out, sort_order, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, 1, 0, ?, ?, ?)`,
          newId('mit_'), restaurantId, catId, item.name, item.description, item.price_paise, item.diet, item.sort_order, nowIso, nowIso
        );
      }
      const userId = newId('usr_');
      db.run(
        `INSERT INTO users (id, email, name, phone, password_hash, role, restaurant_id, active, must_change_password, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, 'owner', ?, 1, 0, ?, ?)`,
        userId, invite.owner_email.toLowerCase(), invite.owner_name, phone, hashPassword(password), restaurantId, nowIso, nowIso
      );
      db.run("UPDATE invites SET status = 'accepted', accepted_at = ?, restaurant_id = ?, accepted_user_id = ? WHERE id = ?",
        nowIso, restaurantId, userId, invite.id);
      audit(db, { actorId: userId, actorRole: 'owner', restaurantId, action: 'invite.accepted', resourceType: 'invite', resourceId: invite.id, ip, newValue: { restaurant_id: restaurantId, plan_code: invite.plan_code }, now: nowIso });
      audit(db, { actorId: null, actorRole: 'system', restaurantId, action: 'restaurant.listed', resourceType: 'restaurant', resourceId: restaurantId, newValue: { status: 'listed' }, now: nowIso });
      return { restaurantId, userId, slug };
    });
    ctx.ok({ accepted: true, email: invite.owner_email.toLowerCase(), restaurant_slug: result.slug, status: 'listed', message: 'Account created. The restaurant is listed and awaiting Platform Owner activation.' }, 201);
  });
}

export function screenEntitlements(ctx, restaurantId) {
  const ent = computeEntitlements(ctx.db, restaurantId, ctx.nowIso, { detail: true });
  return ent;
}
