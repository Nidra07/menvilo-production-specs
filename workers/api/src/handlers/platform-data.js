import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {
  newId, requireString, optionalString, toInt, oneOf, bad, conflict, notFound, parseJson, sha256, maskMiddle
} from '../util.js';
import { audit } from '../db.js';
import { verifyCurrentPassword } from '../auth.js';
import { platformAudit } from './platform.js';

const TENANT_TABLES = [
  'menu_items', 'menu_categories', 'recipes', 'inventory_movements', 'inventory_items', 'order_items', 'kot_tickets',
  'assistance_requests', 'bills', 'orders', 'order_visits', 'customers', 'reservations', 'restaurant_expenses',
  'usage_events', 'dining_tables', 'areas', 'floors', 'outlets', 'settings', 'tenant_addons', 'tenant_feature_overrides',
  'payment_preferences', 'support_messages', 'support_tickets', 'announcement_reads', 'notification_outbox', 'media_files'
];

const FINANCIAL_TABLES = ['invoices', 'payments', 'adjustments', 'mandates', 'mandate_events', 'collection_attempts'];
const EXPORT_TABLES = [
  'restaurants', 'settings', 'subscriptions', 'outlets', 'floors', 'areas', 'dining_tables', 'menu_categories', 'menu_items',
  'orders', 'order_items', 'order_visits', 'kot_tickets', 'bills', 'assistance_requests', 'restaurant_expenses',
  'inventory_items', 'inventory_movements', 'recipes', 'customers', 'reservations', 'tenant_addons',
  'tenant_feature_overrides', 'invoices', 'payments', 'adjustments', 'mandates', 'collection_attempts', 'audit_events', 'usage_events'
];

function baseDataDir(ctx) {
  return path.join(ctx.baseDir || process.cwd(), 'data');
}

function integrateStatus(env, key, envVar, fallback) {
  const val = envVar ? env[envVar] : undefined;
  if (key === 'autopay_provider' && !val) return { configured: true, status: 'healthy', mode: 'test' };
  if (!val) return { configured: false, status: 'not_configured', mode: fallback?.mode || 'off' };
  if (val === 'simulate-failure') return { configured: true, status: 'failed', mode: fallback?.mode || 'test' };
  return { configured: true, status: fallback?.status === 'degraded' ? 'degraded' : 'healthy', mode: fallback?.mode || 'test' };
}

function integrationView(ctx) {
  const rows = ctx.db.all('SELECT * FROM integration_configs ORDER BY category, key');
  return rows.map((row) => {
    const live = integrateStatus(ctx.env, row.key, row.env_var, row);
    return {
      key: row.key, label: row.label, category: row.category, env_var: row.env_var,
      configured: live.configured, mode: row.mode, status: row.key === 'autopay_provider' ? (ctx.env.AUTOPAY_WEBHOOK_SECRET === 'simulate-failure' ? 'failed' : 'healthy') : live.status,
      identifier_masked: row.identifier_masked, last_checked_at: row.last_checked_at, last_error: row.last_error, updated_at: row.updated_at
    };
  });
}

export function registerPlatformDataRoutes(r) {
  // ---------- P13 System health, integrations, maintenance ----------
  r.get('/api/platform/integrations', (ctx) => {
    ctx.ok({ items: integrationView(ctx), autopay_provider: ctx.env.AUTOPAY_PROVIDER || 'cashfree-sandbox', secrets_stored_in_db: false });
  }, { auth: 'platform' });

  r.put('/api/platform/integrations/:key', (ctx) => {
    const { db, params, body, nowIso } = ctx;
    const row = db.get('SELECT * FROM integration_configs WHERE key = ?', params.key);
    if (!row) throw notFound('Integration not found');
    const mode = body.mode === undefined ? row.mode : oneOf(body.mode, 'Mode', ['off', 'test', 'live']);
    const envConfigured = Boolean(row.env_var && ctx.env[row.env_var]);
    if (mode === 'live' && !envConfigured) {
      throw conflict('integration_not_configured', `Live mode requires the operator to set ${row.env_var} in the server environment.`);
    }
    const identifierMasked = body.identifier === undefined ? row.identifier_masked : (body.identifier ? maskMiddle(String(body.identifier), 3) : null);
    const live = integrateStatus(ctx.env, row.key, row.env_var, { ...row, mode });
    db.run('UPDATE integration_configs SET mode = ?, identifier_masked = ?, configured = ?, status = ?, updated_by = ?, updated_at = ? WHERE key = ?',
      mode, identifierMasked, live.configured ? 1 : 0, live.status, ctx.user.id, nowIso, row.key);
    platformAudit(ctx, { action: 'integration.updated', resourceType: 'integration', resourceId: row.key, oldValue: { mode: row.mode, identifier_masked: row.identifier_masked }, newValue: { mode, identifier_masked: identifierMasked } });
    ctx.ok(integrationView(ctx).find((i) => i.key === row.key));
  }, { auth: 'platform' });

  r.post('/api/platform/integrations/:key/test', (ctx) => {
    const { db, params, nowIso } = ctx;
    const row = db.get('SELECT * FROM integration_configs WHERE key = ?', params.key);
    if (!row) throw notFound('Integration not found');
    let status = 'not_configured'; let error = null;
    const val = row.env_var ? ctx.env[row.env_var] : undefined;
    if (row.key === 'autopay_provider') {
      status = ctx.env.AUTOPAY_WEBHOOK_SECRET === 'simulate-failure' ? 'failed' : 'healthy';
      if (status === 'failed') error = 'Sandbox provider handshake failed (simulated)';
    } else if (!val) {
      status = 'not_configured';
      error = `Environment variable ${row.env_var || '(none)'} is not set on the server`;
    } else if (val === 'simulate-failure') {
      status = 'failed';
      error = 'Sandbox provider handshake failed (simulated)';
    } else {
      status = 'healthy';
    }
    db.run('UPDATE integration_configs SET status = ?, last_checked_at = ?, last_error = ?, configured = ?, updated_at = ? WHERE key = ?',
      status, nowIso, error, status === 'healthy' ? 1 : 0, nowIso, row.key);
    platformAudit(ctx, { action: 'integration.tested', resourceType: 'integration', resourceId: row.key, newValue: { status } });
    ctx.ok({ key: row.key, status, last_checked_at: nowIso, last_error: error, configured: status === 'healthy' });
  }, { auth: 'platform' });

  r.get('/api/platform/system/health', (ctx) => {
    const { db, nowIso } = ctx;
    const checks = {};
    const t0 = Date.now();
    try {
      db.get('SELECT 1 AS ok');
      checks.database = { status: 'healthy', latency_ms: Date.now() - t0 };
    } catch (err) {
      checks.database = { status: 'failed', latency_ms: Date.now() - t0, error: 'Database query failed' };
    }
    checks.api = { status: 'healthy', uptime_seconds: Math.round(process.uptime()), time: nowIso };
    try {
      const dir = path.join(baseDataDir(ctx), 'uploads');
      fs.mkdirSync(dir, { recursive: true });
      const probe = path.join(dir, `.probe-${process.pid}-${Date.now()}`);
      fs.writeFileSync(probe, 'ok');
      fs.unlinkSync(probe);
      checks.storage = { status: 'healthy', path: 'data/uploads' };
    } catch {
      checks.storage = { status: 'failed', path: 'data/uploads', error: 'Storage directory is not writable' };
    }
    const pendingJobs = db.get("SELECT COUNT(*) AS c FROM jobs WHERE status = 'pending'").c;
    const failedJobs = db.get("SELECT COUNT(*) AS c FROM jobs WHERE status = 'failed'").c;
    checks.queue = { status: failedJobs > 0 ? 'degraded' : 'healthy', pending: pendingJobs, failed: failedJobs, mode: 'in_process_jobs' };
    checks.realtime = { status: 'healthy', mode: 'polling', note: 'Clients poll order status; no websocket service is configured' };
    const integrations = integrationView(ctx);
    const failedIntegrations = integrations.filter((i) => i.status === 'failed');
    const degradedIntegrations = integrations.filter((i) => i.status === 'degraded');
    const anyFailure = checks.database.status === 'failed' || checks.storage.status === 'failed' || failedIntegrations.length > 0 || checks.queue.status === 'failed';
    const anyDegraded = checks.queue.status === 'degraded' || degradedIntegrations.length > 0;
    ctx.ok({
      overall: anyFailure ? 'degraded' : anyDegraded ? 'degraded' : 'healthy',
      checks, integrations,
      maintenance_active: maintenanceActiveCount(db, nowIso),
      logs_reference: 'Server stdout/stderr and audit_events; request IDs are attached to error responses.',
      secrets_exposed: false
    });
  }, { auth: 'platform' });

  // ---------- Maintenance notices ----------
  function maintenanceView(row, nowIso) {
    let effective = row.status;
    if (row.status === 'scheduled' && row.starts_at && row.starts_at <= nowIso && (!row.ends_at || row.ends_at > nowIso)) effective = 'active';
    if (row.status === 'active' && row.ends_at && row.ends_at <= nowIso) effective = 'ended';
    return { ...row, effective_status: effective };
  }

  r.get('/api/platform/maintenance', (ctx) => {
    ctx.ok({ items: ctx.db.all('SELECT * FROM maintenance_notices ORDER BY created_at DESC LIMIT 200').map((m) => maintenanceView(m, ctx.nowIso)) });
  }, { auth: 'platform' });

  function maintenanceInput(db, body, existing, nowIso) {
    const title = body.title === undefined ? existing?.title : requireString(body.title, 'Title', { max: 150 });
    const message = body.message === undefined ? existing?.message : requireString(body.message, 'Message', { max: 2000 });
    const target = body.target === undefined ? (existing?.target || 'all') : oneOf(body.target, 'Target', ['all', 'selected']);
    let targetRestaurantId = body.target_restaurant_id === undefined ? existing?.target_restaurant_id : optionalString(body.target_restaurant_id, 'Restaurant', { max: 100 });
    if (target === 'selected') {
      if (!targetRestaurantId) throw bad('Select a restaurant for a targeted maintenance notice');
      if (!db.get("SELECT id FROM restaurants WHERE id = ? AND is_demo = 0 AND status != 'deleted'", targetRestaurantId)) throw bad('Target restaurant not found');
    } else targetRestaurantId = null;
    const startsAt = body.starts_at === undefined ? (existing?.starts_at || nowIso) : optionalString(body.starts_at, 'Start time', { max: 40 });
    const endsAt = body.ends_at === undefined ? (existing?.ends_at || null) : optionalString(body.ends_at, 'End time', { max: 40 });
    if (startsAt && Number.isNaN(new Date(startsAt).getTime())) throw bad('Start time is invalid');
    if (endsAt && Number.isNaN(new Date(endsAt).getTime())) throw bad('End time is invalid');
    if (startsAt && endsAt && new Date(endsAt) <= new Date(startsAt)) throw bad('End time must be after start time');
    return { title, message, target, target_restaurant_id: targetRestaurantId, starts_at: startsAt, ends_at: endsAt };
  }

  function statusForWindow(startsAt, nowIso) {
    return startsAt && startsAt > nowIso ? 'scheduled' : 'active';
  }

  r.post('/api/platform/maintenance', (ctx) => {
    const { db, body, nowIso } = ctx;
    const input = maintenanceInput(db, body, null, nowIso);
    const action = body.action || 'draft';
    const status = action === 'publish' ? statusForWindow(input.starts_at, nowIso) : action === 'schedule' ? 'scheduled' : 'draft';
    if (action === 'schedule' && (!input.starts_at || input.starts_at <= nowIso)) throw bad('A future start time is required to schedule');
    const id = newId('mnt_');
    db.run('INSERT INTO maintenance_notices (id, title, message, target, target_restaurant_id, starts_at, ends_at, status, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      id, input.title, input.message, input.target, input.target_restaurant_id, input.starts_at, input.ends_at, status, ctx.user.id, nowIso, nowIso);
    platformAudit(ctx, { restaurantId: input.target === 'selected' ? input.target_restaurant_id : null, action: 'maintenance.created', resourceType: 'maintenance_notice', resourceId: id, newValue: { title: input.title, target: input.target, status } });
    ctx.ok(maintenanceView(db.get('SELECT * FROM maintenance_notices WHERE id = ?', id), nowIso), 201);
  }, { auth: 'platform' });

  r.put('/api/platform/maintenance/:id', (ctx) => {
    const { db, params, body, nowIso } = ctx;
    const row = db.get('SELECT * FROM maintenance_notices WHERE id = ?', params.id);
    if (!row) throw notFound('Maintenance notice not found');
    const input = maintenanceInput(db, body, row, nowIso);
    let status = row.status;
    if (body.action === 'publish') status = statusForWindow(input.starts_at, nowIso);
    else if (body.action === 'schedule') {
      if (!input.starts_at || input.starts_at <= nowIso) throw bad('A future start time is required to schedule');
      status = 'scheduled';
    }
    db.run('UPDATE maintenance_notices SET title = ?, message = ?, target = ?, target_restaurant_id = ?, starts_at = ?, ends_at = ?, status = ?, updated_at = ? WHERE id = ?',
      input.title, input.message, input.target, input.target_restaurant_id, input.starts_at, input.ends_at, status, nowIso, row.id);
    platformAudit(ctx, { restaurantId: input.target === 'selected' ? input.target_restaurant_id : null, action: 'maintenance.updated', resourceType: 'maintenance_notice', resourceId: row.id, oldValue: { title: row.title, status: row.status }, newValue: { title: input.title, status } });
    ctx.ok(maintenanceView(db.get('SELECT * FROM maintenance_notices WHERE id = ?', row.id), nowIso));
  }, { auth: 'platform' });

  r.post('/api/platform/maintenance/:id/status', (ctx) => {
    const { db, params, body, nowIso } = ctx;
    const row = db.get('SELECT * FROM maintenance_notices WHERE id = ?', params.id);
    if (!row) throw notFound('Maintenance notice not found');
    const status = oneOf(body.status, 'Status', ['draft', 'scheduled', 'active', 'ended', 'archived']);
    db.run('UPDATE maintenance_notices SET status = ?, updated_at = ? WHERE id = ?', status, nowIso, row.id);
    platformAudit(ctx, { restaurantId: row.target_restaurant_id, action: 'maintenance.status_changed', resourceType: 'maintenance_notice', resourceId: row.id, oldValue: { status: row.status }, newValue: { status } });
    ctx.ok(maintenanceView(db.get('SELECT * FROM maintenance_notices WHERE id = ?', row.id), nowIso));
  }, { auth: 'platform' });

  // ---------- P14 Data management ----------
  r.post('/api/platform/restaurants/:id/export', (ctx) => {
    const { db, params, nowIso } = ctx;
    const restaurant = db.get('SELECT * FROM restaurants WHERE id = ? AND is_demo = 0', params.id);
    if (!restaurant) throw notFound('Restaurant not found');
    const dataset = { exported_at: nowIso, restaurant_id: restaurant.id, restaurant: { name: restaurant.name, slug: restaurant.slug, status: restaurant.status }, tables: {} };
    for (const table of EXPORT_TABLES) {
      const cols = db.all(`PRAGMA table_info(${table})`).map((c) => c.name);
      if (!cols.includes('restaurant_id')) continue;
      dataset.tables[table] = db.all(`SELECT * FROM ${table} WHERE restaurant_id = ?`, restaurant.id);
    }
    const dir = path.join(baseDataDir(ctx), 'exports');
    fs.mkdirSync(dir, { recursive: true });
    const id = newId('exp_');
    const filePath = path.join(dir, `${restaurant.id}-${Date.now()}.json`);
    const content = JSON.stringify(dataset, null, 2);
    fs.writeFileSync(filePath, content);
    const checksum = sha256(content);
    const summary = Object.fromEntries(Object.entries(dataset.tables).map(([t, rows]) => [t, rows.length]));
    db.run('INSERT INTO exports (id, restaurant_id, type, status, file_path, checksum, size_bytes, summary_json, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      id, restaurant.id, 'json', 'completed', filePath, checksum, Buffer.byteLength(content), JSON.stringify(summary), ctx.user.id, nowIso);
    platformAudit(ctx, { restaurantId: restaurant.id, action: 'data.exported', resourceType: 'export', resourceId: id, newValue: { checksum, tables: Object.keys(summary).length, size_bytes: Buffer.byteLength(content) } });
    ctx.ok({ id, restaurant_id: restaurant.id, checksum, size_bytes: Buffer.byteLength(content), summary, download_path: `/api/platform/exports/${id}/download` }, 201);
  }, { auth: 'platform' });

  r.get('/api/platform/exports', (ctx) => {
    const { db } = ctx;
    const restaurantId = ctx.query.restaurant_id || '';
    const rows = db.all('SELECT id, restaurant_id, type, status, checksum, size_bytes, summary_json, created_by, created_at, file_path FROM exports WHERE (? = \'\' OR restaurant_id = ?) ORDER BY created_at DESC LIMIT 100', restaurantId, restaurantId)
      .map(({ file_path: _fp, ...rest }) => rest);
    ctx.ok({ items: rows });
  }, { auth: 'platform' });

  r.get('/api/platform/exports/:id/download', (ctx) => {
    const { db, params } = ctx;
    const row = db.get('SELECT * FROM exports WHERE id = ?', params.id);
    if (!row) throw notFound('Export not found');
    const exportsDir = path.resolve(baseDataDir(ctx), 'exports');
    const resolved = path.resolve(row.file_path);
    if (!resolved.startsWith(exportsDir + path.sep)) throw bad('Invalid export path');
    if (!fs.existsSync(resolved)) throw notFound('Export file is no longer available');
    platformAudit(ctx, { restaurantId: row.restaurant_id, action: 'data.export_downloaded', resourceType: 'export', resourceId: row.id });
    const buf = fs.readFileSync(resolved);
    ctx.raw(200, buf, 'application/json; charset=utf-8', { 'content-disposition': `attachment; filename="restaurant-export-${row.id}.json"` });
  }, { auth: 'platform' });

  r.get('/api/platform/backups', (ctx) => {
    const rows = ctx.db.all('SELECT * FROM backups ORDER BY created_at DESC LIMIT 50');
    ctx.ok({ items: rows, local_sandbox: true, restore_rehearsal: 'Run: copy backup file to a temp path, open it with the app against MENVILO_DB_PATH, verify checksum and row counts.' });
  }, { auth: 'platform' });

  r.post('/api/platform/backups', (ctx) => {
    const { db, body, nowIso } = ctx;
    verifyCurrentPassword(db, ctx.user, body.reauth_password);
    if (!db.filePath || db.filePath === ':memory:') throw bad('Backups require a file-backed local database');
    const dir = path.join(baseDataDir(ctx), 'backups');
    fs.mkdirSync(dir, { recursive: true });
    const id = newId('bak_');
    const target = path.join(dir, `menvilo-${new Date(nowIso).toISOString().replace(/[:.]/g, '-')}-${id.slice(-6)}.sqlite`);
    try {
      db.raw.prepare('VACUUM INTO ?').run(target);
    } catch {
      fs.copyFileSync(db.filePath, target);
    }
    const buf = fs.readFileSync(target);
    const checksum = sha256(buf);
    db.run('INSERT INTO backups (id, file_path, checksum, size_bytes, status, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      id, target, checksum, buf.length, 'completed', ctx.user.id, nowIso);
    platformAudit(ctx, { action: 'data.backup_created', resourceType: 'backup', resourceId: id, newValue: { checksum, size_bytes: buf.length } });
    ctx.ok({ id, checksum, size_bytes: buf.length, status: 'completed', created_at: nowIso }, 201);
  }, { auth: 'platform' });

  r.get('/api/platform/backups/:id/verify', (ctx) => {
    const { db, params } = ctx;
    const row = db.get('SELECT * FROM backups WHERE id = ?', params.id);
    if (!row) throw notFound('Backup not found');
    if (!fs.existsSync(row.file_path)) return ctx.ok({ valid: false, reason: 'file_missing' });
    const checksum = sha256(fs.readFileSync(row.file_path));
    ctx.ok({ valid: checksum === row.checksum, checksum, recorded_checksum: row.checksum });
  }, { auth: 'platform' });

  r.get('/api/platform/data/retention', (ctx) => {
    const { db } = ctx;
    ctx.ok({
      tenant_data: 'Deleted only through an authorized deletion job after re-authentication and typed confirmation; other tenants are never touched.',
      financial_records: 'Platform invoices, payments, adjustments and audit events are retained after restaurant deletion for accounting history.',
      backups: { count: db.get('SELECT COUNT(*) AS c FROM backups').c, last_backup_at: db.get('SELECT created_at FROM backups ORDER BY created_at DESC LIMIT 1')?.created_at || null, location: 'data/backups' },
      exports: { count: db.get('SELECT COUNT(*) AS c FROM exports').c, location: 'data/exports' },
      restore_rehearsal: 'Open a copied backup file in a separate process with MENVILO_DB_PATH pointed at the copy and run integrity checks; never restore over the live local database.',
      retention_policy: 'Local sandbox: financial records retained indefinitely until operator policy is configured.'
    });
  }, { auth: 'platform' });

  r.post('/api/platform/restaurants/:id/deletion-preview', (ctx) => {
    const preview = buildDeletionPreview(ctx, ctx.params.id);
    ctx.ok(preview);
  }, { auth: 'platform' });

  r.get('/api/platform/deletion-jobs', (ctx) => {
    ctx.ok({ items: ctx.db.all('SELECT * FROM deletion_jobs ORDER BY created_at DESC LIMIT 100').map((j) => ({ ...j, preview_json: parseJson(j.preview_json, null) })) });
  }, { auth: 'platform' });

  r.post('/api/platform/restaurants/:id/deletion-jobs', (ctx) => {
    const { db, params, body, nowIso } = ctx;
    verifyCurrentPassword(db, ctx.user, body.reauth_password);
    const restaurant = db.get('SELECT * FROM restaurants WHERE id = ?', params.id);
    if (!restaurant) throw notFound('Restaurant not found');
    if (restaurant.is_demo) throw conflict('demo_protected', 'The demo restaurant cannot be deleted');
    if (restaurant.status === 'deleted') {
      const existing = db.get('SELECT * FROM deletion_jobs WHERE restaurant_id = ? ORDER BY created_at DESC LIMIT 1', restaurant.id);
      return ctx.ok({ ...existing, preview_json: parseJson(existing?.preview_json, null), already_deleted: true });
    }
    if (body.confirm !== true) throw bad('Explicit confirmation is required');
    const identifier = requireString(body.confirm_identifier, 'Restaurant name confirmation', { max: 120 });
    const acceptedNames = [restaurant.name, restaurant.slug].map((s) => String(s).trim().toLowerCase());
    if (!acceptedNames.includes(identifier.trim().toLowerCase())) {
      throw bad('The typed restaurant name/slug does not match this restaurant');
    }
    const reason = requireString(body.reason, 'Reason', { max: 500 });
    const preview = buildDeletionPreview(ctx, restaurant.id);
    if (preview.blockers.length > 0) {
      throw conflict('deletion_blocked', 'Deletion is blocked until the listed items are resolved', { blockers: preview.blockers });
    }
    const jobId = newId('del_');
    db.tx(() => {
      for (const table of TENANT_TABLES) {
        if (table === 'support_messages') {
          db.run('DELETE FROM support_messages WHERE ticket_id IN (SELECT id FROM support_tickets WHERE restaurant_id = ?)', restaurant.id);
        } else {
          db.run(`DELETE FROM ${table} WHERE restaurant_id = ?`, restaurant.id);
        }
      }
      db.run("UPDATE mandates SET status = 'cancelled', cancelled_at = ?, cancel_reason = 'restaurant_deleted', updated_at = ? WHERE restaurant_id = ? AND status IN ('pending','active','paused')", nowIso, nowIso, restaurant.id);
      db.run("UPDATE collection_attempts SET status = 'cancelled', failure_reason = 'restaurant_deleted', completed_at = ? WHERE restaurant_id = ? AND status IN ('scheduled','pending')", nowIso, restaurant.id);
      db.run("UPDATE subscriptions SET status = 'cancelled', cancel_at_period_end = 1, cancel_reason = 'restaurant_deleted', updated_at = ? WHERE restaurant_id = ?", nowIso, restaurant.id);
      db.run('UPDATE users SET email = ?, name = ?, phone = NULL, password_hash = ?, active = 0, updated_at = ? WHERE restaurant_id = ?',
        `deleted+${restaurant.id}@invalid.local`, 'Deleted user', crypto.randomBytes(36).toString('hex'), nowIso, restaurant.id);
      db.run('UPDATE users SET email = ? WHERE restaurant_id = ?', `deleted+${restaurant.id}@invalid.local`, restaurant.id);
      db.run('UPDATE sessions SET revoked_at = ? WHERE user_id IN (SELECT id FROM users WHERE restaurant_id = ?) AND revoked_at IS NULL', nowIso, restaurant.id);
      db.run("UPDATE restaurants SET status = 'deleted', access_enabled = 0, owner_name = 'Deleted', email = ?, phone = NULL, address = NULL, gstin = NULL, fssai = NULL, deleted_at = ?, updated_at = ? WHERE id = ?",
        `deleted+${restaurant.id}@invalid.local`, nowIso, nowIso, restaurant.id);
      db.run('INSERT INTO deletion_jobs (id, restaurant_id, restaurant_identifier, reason, status, preview_json, requested_by, created_at, completed_at) VALUES (?, ?, ?, ?, \'completed\', ?, ?, ?, ?)',
        jobId, restaurant.id, identifier, reason, JSON.stringify(preview), ctx.user.id, nowIso, nowIso);
      platformAudit(ctx, { restaurantId: restaurant.id, action: 'restaurant.deleted', resourceType: 'restaurant', resourceId: restaurant.id, reason, newValue: { deletion_job_id: jobId, financial_records_retained: true } });
    });
    const job = db.get('SELECT * FROM deletion_jobs WHERE id = ?', jobId);
    ctx.ok({ ...job, preview_json: preview }, 201);
  }, { auth: 'platform' });
}

function maintenanceActiveCount(db, nowIso) {
  return db.all("SELECT * FROM maintenance_notices WHERE status IN ('active','scheduled')").filter((m) => {
    const started = !m.starts_at || m.starts_at <= nowIso;
    const notEnded = !m.ends_at || m.ends_at > nowIso;
    return started && notEnded;
  }).length;
}

function buildDeletionPreview(ctx, restaurantId) {
  const { db, nowIso } = ctx;
  const restaurant = db.get('SELECT * FROM restaurants WHERE id = ? AND is_demo = 0', restaurantId);
  if (!restaurant) throw notFound('Restaurant not found');
  const counts = {};
  for (const table of TENANT_TABLES) {
    if (table === 'support_messages') {
      counts[table] = db.get('SELECT COUNT(*) AS c FROM support_messages WHERE ticket_id IN (SELECT id FROM support_tickets WHERE restaurant_id = ?)', restaurantId).c;
    } else {
      counts[table] = db.get(`SELECT COUNT(*) AS c FROM ${table} WHERE restaurant_id = ?`, restaurantId).c;
    }
  }
  const retained = {};
  for (const table of FINANCIAL_TABLES) retained[table] = db.get(`SELECT COUNT(*) AS c FROM ${table} WHERE restaurant_id = ?`, restaurantId).c;
  retained.audit_events = db.get('SELECT COUNT(*) AS c FROM audit_events WHERE restaurant_id = ?', restaurantId).c;
  const openVisits = db.get("SELECT COUNT(*) AS c FROM order_visits WHERE restaurant_id = ? AND status = 'open'", restaurantId).c;
  const unpaid = db.get("SELECT COUNT(*) AS c, COALESCE(SUM(total_paise),0) AS total FROM invoices WHERE restaurant_id = ? AND status IN ('pending','partial','failed')", restaurantId);
  const blockers = [];
  if (restaurant.legal_hold) blockers.push({ code: 'legal_hold', message: 'A legal hold is active on this restaurant' });
  if (openVisits > 0) blockers.push({ code: 'open_visits', message: `${openVisits} open table visit(s) must be settled or closed before deletion` });
  return {
    restaurant: { id: restaurant.id, name: restaurant.name, slug: restaurant.slug, status: restaurant.status, legal_hold: Boolean(restaurant.legal_hold) },
    counts, retained_counts: retained,
    open_visits: openVisits,
    unpaid_invoices: { count: unpaid.c, total_paise: unpaid.total, note: 'Unpaid platform invoices are retained for accounting; deletion does not erase financial history.' },
    blockers, can_delete: blockers.length === 0,
    previewed_at: nowIso
  };
}
