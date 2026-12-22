import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import {
  PLAN_DEFAULTS, PLAN_FEATURE_DEFAULTS, PLAN_LIMIT_DEFAULTS, ADDON_DEFAULTS
} from '../../../packages/feature-catalog/index.js';
import { newId, hashPassword, parseJson } from './util.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const MIGRATIONS_DIR = path.resolve(__dirname, '../migrations');

export const DEFAULT_RESTAURANT_SETTINGS = {
  tax_enabled: false,
  tax_mode: 'added',
  cgst_bps: 0,
  sgst_bps: 0,
  igst_bps: 0,
  service_charge_bps: 0,
  receipt_header: '',
  receipt_footer: 'Thank you for dining with us',
  timezone: 'Asia/Kolkata',
  hours: '',
  gps_guard_enabled: false,
  gps_lat: null,
  gps_lng: null,
  gps_radius_m: 200,
  manager_pin_hash: null,
  auto_accept_qr_orders: true,
  loyalty_points_per_100_paise: 0,
  loyalty_point_value_paise: 0,
  pickup_payment_before_confirm: true,
  printer: 'browser'
};

export const DEFAULT_PLATFORM_SETTINGS = {
  billing_grace_days: 7,
  renewal_notice_days: 7,
  invite_expiry_days: 7,
  currency: 'INR'
};

export class DB {
  constructor(filePath) {
    this.filePath = filePath;
    if (filePath !== ':memory:') {
      fs.mkdirSync(path.dirname(filePath), { recursive: true });
    }
    this.raw = new DatabaseSync(filePath);
    this.raw.exec('PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
    if (filePath !== ':memory:') this.raw.exec('PRAGMA journal_mode = WAL;');
    this.migrate();
  }

  migrate() {
    this.raw.exec('CREATE TABLE IF NOT EXISTS schema_migrations (name TEXT PRIMARY KEY, applied_at TEXT NOT NULL)');
    const applied = new Set(this.raw.prepare('SELECT name FROM schema_migrations').all().map((r) => r.name));
    const files = fs.readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith('.sql')).sort();
    for (const file of files) {
      if (applied.has(file)) continue;
      const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, file), 'utf8');
      this.raw.exec('BEGIN');
      try {
        this.raw.exec(sql);
        this.raw.prepare('INSERT INTO schema_migrations (name, applied_at) VALUES (?, ?)').run(file, new Date().toISOString());
        this.raw.exec('COMMIT');
      } catch (err) {
        this.raw.exec('ROLLBACK');
        throw err;
      }
    }
  }

  get(sql, ...params) {
    return this.raw.prepare(sql).get(...params) ?? null;
  }

  all(sql, ...params) {
    return this.raw.prepare(sql).all(...params);
  }

  run(sql, ...params) {
    const res = this.raw.prepare(sql).run(...params);
    return { changes: Number(res.changes), lastInsertRowid: res.lastInsertRowid };
  }

  exec(sql) {
    this.raw.exec(sql);
  }

  tx(fn) {
    this.raw.exec('BEGIN IMMEDIATE');
    try {
      const out = fn();
      this.raw.exec('COMMIT');
      return out;
    } catch (err) {
      try { this.raw.exec('ROLLBACK'); } catch { /* ignore */ }
      throw err;
    }
  }

  close() {
    this.raw.close();
  }
}

export function getPlatformSettings(db) {
  const rows = db.all('SELECT key, value FROM platform_settings');
  const out = { ...DEFAULT_PLATFORM_SETTINGS };
  for (const r of rows) out[r.key] = parseJson(r.value, r.value);
  return out;
}

export function setPlatformSetting(db, key, value, actorId, nowIso) {
  db.run(
    `INSERT INTO platform_settings (key, value, updated_by, updated_at) VALUES (?, ?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_by = excluded.updated_by, updated_at = excluded.updated_at`,
    key, JSON.stringify(value), actorId, nowIso
  );
}

export function getSettings(db, restaurantId) {
  const row = db.get('SELECT json, version FROM settings WHERE restaurant_id = ?', restaurantId);
  if (!row) return { ...DEFAULT_RESTAURANT_SETTINGS, version: 0 };
  return { ...DEFAULT_RESTAURANT_SETTINGS, ...parseJson(row.json, {}), version: row.version };
}

export function saveSettings(db, restaurantId, settings, actorId, nowIso, expectedVersion) {
  const existing = db.get('SELECT version FROM settings WHERE restaurant_id = ?', restaurantId);
  const version = existing ? existing.version : 0;
  if (expectedVersion !== undefined && expectedVersion !== null && Number(expectedVersion) !== version) {
    const err = new Error('Settings changed since you loaded them');
    err.code = 'version_conflict';
    err.status = 409;
    throw err;
  }
  const { version: _v, ...rest } = settings;
  const next = version + 1;
  if (existing) {
    db.run('UPDATE settings SET json = ?, version = ?, updated_by = ?, updated_at = ? WHERE restaurant_id = ?',
      JSON.stringify(rest), next, actorId, nowIso, restaurantId);
  } else {
    db.run('INSERT INTO settings (restaurant_id, json, version, updated_by, updated_at) VALUES (?, ?, ?, ?, ?)',
      restaurantId, JSON.stringify(rest), next, actorId, nowIso);
  }
  return next;
}

export function audit(db, { actorId = null, actorRole = null, restaurantId = null, action, resourceType = null, resourceId = null, reason = null, oldValue = null, newValue = null, requestId = null, ip = null, now }) {
  db.run(
    `INSERT INTO audit_events (id, actor_id, actor_role, restaurant_id, action, resource_type, resource_id, reason, old_value, new_value, request_id, ip, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    newId('aud_'), actorId, actorRole, restaurantId, action, resourceType, resourceId, reason,
    oldValue === null ? null : (typeof oldValue === 'string' ? oldValue : JSON.stringify(oldValue)),
    newValue === null ? null : (typeof newValue === 'string' ? newValue : JSON.stringify(newValue)),
    requestId, ip, now
  );
}

export function recordUsage(db, { restaurantId, metric, quantity = 1, ref, now }) {
  const existing = db.get('SELECT id FROM usage_events WHERE restaurant_id = ? AND metric = ? AND ref = ?', restaurantId, metric, ref);
  if (existing) return { recorded: false, id: existing.id };
  const id = newId('usg_');
  db.run('INSERT INTO usage_events (id, restaurant_id, metric, quantity, ref, occurred_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    id, restaurantId, metric, quantity, ref, now, now);
  return { recorded: true, id };
}

function insertPlanVersion(db, plan, { status, now, actorId = null, changeNote = null, version = 1 }) {
  const id = newId('pv_');
  db.run(
    `INSERT INTO plan_versions (id, plan_code, version, name, description, prices_json, features_json, limits_json, status, change_note, created_by, created_at, published_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    id, plan.code, version, plan.name, plan.description, JSON.stringify(plan.prices),
    JSON.stringify(plan.features), JSON.stringify(plan.limits), status, changeNote, actorId, now,
    status === 'published' ? now : null
  );
  return id;
}

export function seedDatabase(db, { now = new Date().toISOString(), env = process.env, demo = true } = {}) {
  // Plans and published versions (price defaults are configurable placeholders, not final owner-approved prices)
  for (const def of PLAN_DEFAULTS) {
    const existing = db.get('SELECT * FROM plans WHERE code = ?', def.code);
    if (!existing) {
      const plan = { ...def, features: PLAN_FEATURE_DEFAULTS[def.code], limits: PLAN_LIMIT_DEFAULTS[def.code] };
      const versionId = insertPlanVersion(db, plan, { status: 'published', now, changeNote: 'Initial published configuration' });
      db.run('INSERT INTO plans (code, name, description, current_published_version_id, updated_at) VALUES (?, ?, ?, ?, ?)',
        def.code, def.name, def.description, versionId, now);
    }
  }

  for (const addon of ADDON_DEFAULTS) {
    db.run(
      `INSERT INTO addons (code, name, description, feature_key, price_paise, duration_months, trial_days, active)
       VALUES (?, ?, ?, ?, ?, ?, ?, 1)
       ON CONFLICT(code) DO NOTHING`,
      addon.code, addon.name, addon.description, addon.feature_key, addon.price_paise, addon.duration_months, addon.trial_days
    );
  }

  // Default menu template
  if (!db.get('SELECT id FROM default_menu_categories LIMIT 1')) {
    const categories = [
      { id: 'dmc_starters', name: 'Starters', sort_order: 1 },
      { id: 'dmc_mains', name: 'Main Course', sort_order: 2 },
      { id: 'dmc_beverages', name: 'Beverages', sort_order: 3 },
      { id: 'dmc_desserts', name: 'Desserts', sort_order: 4 }
    ];
    for (const c of categories) {
      db.run('INSERT INTO default_menu_categories (id, name, sort_order, active) VALUES (?, ?, ?, 1)', c.id, c.name, c.sort_order);
    }
    const items = [
      ['dmi_1', 'dmc_starters', 'Paneer Tikka', 'Char-grilled cottage cheese with spices', 22000, 'veg', 1],
      ['dmi_2', 'dmc_starters', 'Veg Spring Roll', 'Crisp rolls with vegetable filling', 16000, 'veg', 2],
      ['dmi_3', 'dmc_mains', 'Dal Tadka', 'Yellow lentils with tempered spices', 19000, 'veg', 1],
      ['dmi_4', 'dmc_mains', 'Paneer Butter Masala', 'Cottage cheese in tomato butter gravy', 28000, 'veg', 2],
      ['dmi_5', 'dmc_mains', 'Chicken Curry', 'Home-style chicken curry', 32000, 'nonveg', 3],
      ['dmi_6', 'dmc_mains', 'Steamed Rice', 'Plain steamed basmati rice', 12000, 'vegan', 4],
      ['dmi_7', 'dmc_beverages', 'Masala Chai', 'Spiced milk tea', 3000, 'veg', 1],
      ['dmi_8', 'dmc_beverages', 'Fresh Lime Soda', 'Fresh lime with soda', 6000, 'vegan', 2],
      ['dmi_9', 'dmc_desserts', 'Gulab Jamun', 'Two pieces, served warm', 9000, 'veg', 1]
    ];
    for (const [id, cat, name, desc, price, diet, sort] of items) {
      db.run('INSERT INTO default_menu_items (id, category_id, name, description, price_paise, diet, sort_order) VALUES (?, ?, ?, ?, ?, ?, ?)',
        id, cat, name, desc, price, diet, sort);
    }
  }

  // Integration registry (no secrets stored in DB, only env var names)
  const integrations = [
    ['payment_gateway_autopay', 'AutoPay gateway (subscriptions)', 'payment', 'CASHFREE_CLIENT_ID'],
    ['payment_gateway_diner', 'Diner payment gateway', 'payment', 'RAZORPAY_KEY_ID'],
    ['email', 'Email delivery', 'messaging', 'SMTP_URL'],
    ['whatsapp', 'WhatsApp receipts', 'messaging', 'WHATSAPP_ACCESS_TOKEN'],
    ['sms', 'SMS delivery', 'messaging', 'MSG91_AUTH_KEY'],
    ['menu_ocr', 'Menu photo OCR', 'messaging', 'MENU_OCR_ENDPOINT']
  ];
  for (const [key, label, category, envVar] of integrations) {
    const configured = env[envVar] ? 1 : 0;
    db.run(
      `INSERT INTO integration_configs (key, label, category, env_var, configured, mode, status, updated_at)
       VALUES (?, ?, ?, ?, ?, 'off', ?, ?)
       ON CONFLICT(key) DO NOTHING`,
      key, label, category, envVar, configured, configured ? 'healthy' : 'not_configured', now
    );
  }
  db.run(
    `INSERT INTO integration_configs (key, label, category, env_var, configured, mode, status, updated_at)
     VALUES ('autopay_provider', 'AutoPay provider adapter', 'payment', 'AUTOPAY_WEBHOOK_SECRET', ?, 'test', ?, ?)
     ON CONFLICT(key) DO NOTHING`,
    env.AUTOPAY_WEBHOOK_SECRET ? 1 : 0, env.AUTOPAY_WEBHOOK_SECRET ? 'healthy' : 'not_configured', now
  );

  // Platform Owner bootstrap account
  const existingPlatform = db.get("SELECT id FROM users WHERE role = 'platform_owner' LIMIT 1");
  if (!existingPlatform) {
    const email = env.MENVILO_SEED_PLATFORM_EMAIL || 'platform-owner@menvilo.local';
    let password = env.MENVILO_SEED_PLATFORM_PASSWORD;
    if (!password) {
      password = crypto.randomBytes(12).toString('base64url');
      if (db.filePath && db.filePath !== ':memory:') {
        const file = path.join(path.dirname(db.filePath), 'dev-bootstrap.txt');
        fs.writeFileSync(file, `Local platform owner bootstrap\nemail: ${email}\npassword: ${password}\n(Delete this file after signing in; it is gitignored.)\n`, { mode: 0o600 });
      }
    }
    db.run(
      `INSERT INTO users (id, email, name, password_hash, role, active, must_change_password, created_at, updated_at)
       VALUES (?, ?, 'Platform Owner', ?, 'platform_owner', 1, 0, ?, ?)`,
      newId('usr_'), email.toLowerCase(), hashPassword(password), now, now
    );
  }

  if (demo && env.MENVILO_DISABLE_DEMO !== '1') seedDemoTenant(db, now);

  // One-time job definitions are created lazily; queue health reads the jobs table.
  return db;
}

export function seedDemoTenant(db, now) {
  const DEMO_ID = 'rst_demo';
  if (db.get('SELECT id FROM restaurants WHERE id = ?', DEMO_ID)) return;
  const planVersion = db.get("SELECT id FROM plan_versions WHERE plan_code = 'pro' AND status = 'published' ORDER BY version DESC LIMIT 1");
  const rid = DEMO_ID;
  const slug = 'saffron-demo';
  db.run(
    `INSERT INTO restaurants (id, slug, name, owner_name, email, phone, address, city, state, status, access_enabled, is_demo, created_at, activated_at, updated_at)
     VALUES (?, ?, 'Saffron Table (Demo)', 'Demo Owner', 'demo@menvilo.local', '9999990000', '12 Demo Street', 'Pune', 'Maharashtra', 'active', 1, 1, ?, ?, ?)`,
    rid, slug, now, now, now
  );
  const subId = newId('sub_');
  const start = now;
  const end = new Date(new Date(now).getTime() + 365 * 86400000).toISOString();
  db.run(
    `INSERT INTO subscriptions (id, restaurant_id, plan_code, plan_version_id, billing_cycle_months, agreed_price_paise, status, price_status, started_at, current_period_start, current_period_end, paid_through, auto_renew, created_at, updated_at)
     VALUES (?, ?, 'pro', ?, 12, 1999900, 'active', 'paid', ?, ?, ?, ?, 0, ?, ?)`,
    subId, rid, planVersion?.id || 'pv_demo', start, start, end, end, now, now
  );
  db.run('INSERT INTO payment_preferences (restaurant_id, mode, updated_at) VALUES (?, ?, ?)', rid, 'manual', now);

  const settings = {
    ...DEFAULT_RESTAURANT_SETTINGS,
    tax_enabled: true,
    tax_mode: 'added',
    cgst_bps: 250,
    sgst_bps: 250,
    receipt_header: 'Saffron Table (Demo)',
    receipt_footer: 'Thank you for dining with us! This is a synthetic demo restaurant.',
    auto_accept_qr_orders: true
  };
  db.run('INSERT INTO settings (restaurant_id, json, version, updated_by, updated_at) VALUES (?, ?, 1, NULL, ?)', rid, JSON.stringify(settings), now);

  const outletId = newId('out_');
  db.run('INSERT INTO outlets (id, restaurant_id, name, is_default, address, created_at) VALUES (?, ?, ?, 1, ?, ?)', outletId, rid, 'Main Outlet', '12 Demo Street, Pune', now);

  const floorId = newId('flr_');
  db.run('INSERT INTO floors (id, restaurant_id, outlet_id, name, sort_order, created_at) VALUES (?, ?, ?, ?, 1, ?)', floorId, rid, outletId, 'Ground Floor', now);
  const areaId = newId('area_');
  db.run('INSERT INTO areas (id, restaurant_id, floor_id, name, sort_order, created_at) VALUES (?, ?, ?, ?, 1, ?)', areaId, rid, floorId, 'Indoor', now);

  const tableTokens = {};
  for (let i = 1; i <= 4; i++) {
    const tableId = `tbl_demo_${i}`;
    const token = crypto.randomBytes(12).toString('hex');
    tableTokens[tableId] = token;
    db.run('INSERT INTO dining_tables (id, restaurant_id, area_id, label, capacity, qr_token, active, sort_order, created_at) VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)',
      tableId, rid, areaId, `T${i}`, i === 4 ? 6 : 4, token, i, now);
  }

  const cats = {};
  const defCats = db.all('SELECT * FROM default_menu_categories ORDER BY sort_order');
  for (const c of defCats) {
    const cid = 'mcat_demo_' + c.id;
    cats[c.name] = cid;
    db.run('INSERT INTO menu_categories (id, restaurant_id, name, description, sort_order, active, created_at) VALUES (?, ?, ?, NULL, ?, 1, ?)',
      cid, rid, c.name, c.sort_order, now);
  }
  const defItems = db.all('SELECT * FROM default_menu_items ORDER BY sort_order');
  for (const it of defItems) {
    const catId = 'mcat_demo_' + it.category_id;
    db.run(
      `INSERT INTO menu_items (id, restaurant_id, category_id, name, description, price_paise, diet, available, sold_out, sort_order, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 1, 0, ?, ?, ?)`,
      'mit_demo_' + it.id, rid, catId, it.name, it.description, it.price_paise, it.diet, it.sort_order, now, now
    );
  }

  // Demo staff accounts (random passwords; demo sessions are opened via the demo switch endpoint)
  const roles = [['owner', 'Demo Owner'], ['manager', 'Demo Manager'], ['waiter', 'Demo Waiter'], ['cashier', 'Demo Cashier'], ['kitchen', 'Demo Kitchen']];
  for (const [role, name] of roles) {
    db.run(
      `INSERT INTO users (id, email, name, password_hash, role, restaurant_id, active, must_change_password, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, 1, 0, ?, ?)`,
      'usr_demo_' + role, `demo-${role}@menvilo.local`, name, hashPassword(crypto.randomBytes(18).toString('hex')), role, rid, now, now
    );
  }

  // Demo inventory + recipe for inventory feature visibility
  const invFlour = newId('inv_');
  const invPaneer = newId('inv_');
  db.run('INSERT INTO inventory_items (id, restaurant_id, name, unit, stock_milli, low_stock_milli, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    invFlour, rid, 'Paneer', 'g', 2500000, 500000, now);
  db.run('INSERT INTO inventory_items (id, restaurant_id, name, unit, stock_milli, low_stock_milli, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    invPaneer, rid, 'Rice', 'g', 4000000, 500000, now);
  db.run('INSERT INTO recipes (id, restaurant_id, menu_item_id, inventory_item_id, qty_milli) VALUES (?, ?, ?, ?, ?)',
    newId('rec_'), rid, 'mit_demo_dmi_1', invFlour, 200000);
  db.run('INSERT INTO recipes (id, restaurant_id, menu_item_id, inventory_item_id, qty_milli) VALUES (?, ?, ?, ?, ?)',
    newId('rec_'), rid, 'mit_demo_dmi_4', invFlour, 150000);
  db.run('INSERT INTO recipes (id, restaurant_id, menu_item_id, inventory_item_id, qty_milli) VALUES (?, ?, ?, ?, ?)',
    newId('rec_'), rid, 'mit_demo_dmi_6', invPaneer, 180000);
}

export function resetDemoTenant(db, now) {
  const rid = 'rst_demo';
  const tables = ['order_items', 'kot_tickets', 'assistance_requests', 'bills', 'orders', 'order_visits', 'usage_events', 'inventory_movements', 'reservations', 'support_messages', 'customers', 'notification_outbox'];
  db.tx(() => {
    for (const t of tables) {
      if (t === 'support_messages') {
        db.run('DELETE FROM support_messages WHERE ticket_id IN (SELECT id FROM support_tickets WHERE restaurant_id = ?)', rid);
      } else if (t === 'usage_events') {
        db.run('DELETE FROM usage_events WHERE restaurant_id = ?', rid);
      } else {
        db.run(`DELETE FROM ${t} WHERE restaurant_id = ?`, rid);
      }
    }
    db.run('DELETE FROM support_tickets WHERE restaurant_id = ?', rid);
    db.run('DELETE FROM tenant_addons WHERE restaurant_id = ?', rid);
    db.run('DELETE FROM inventory_items WHERE restaurant_id = ?', rid);
    db.run('DELETE FROM recipes WHERE restaurant_id = ?', rid);
    db.run('DELETE FROM restaurant_expenses WHERE restaurant_id = ?', rid);
    db.run('DELETE FROM menu_items WHERE restaurant_id = ?', rid);
    db.run('DELETE FROM menu_categories WHERE restaurant_id = ?', rid);
    db.run('DELETE FROM dining_tables WHERE restaurant_id = ?', rid);
    db.run('DELETE FROM areas WHERE restaurant_id = ?', rid);
    db.run('DELETE FROM floors WHERE restaurant_id = ?', rid);
    db.run('DELETE FROM outlets WHERE restaurant_id = ?', rid);
    // Reset settings and inventory/seed rows
    const settings = {
      ...DEFAULT_RESTAURANT_SETTINGS,
      tax_enabled: true, tax_mode: 'added', cgst_bps: 250, sgst_bps: 250,
      receipt_header: 'Saffron Table (Demo)',
      receipt_footer: 'Thank you for dining with us! This is a synthetic demo restaurant.',
      auto_accept_qr_orders: true
    };
    db.run('UPDATE settings SET json = ?, version = version + 1, updated_at = ? WHERE restaurant_id = ?', JSON.stringify(settings), now, rid);
    const outletId = newId('out_');
    db.run('INSERT INTO outlets (id, restaurant_id, name, is_default, address, created_at) VALUES (?, ?, ?, 1, ?, ?)', outletId, rid, 'Main Outlet', '12 Demo Street, Pune', now);
    const floorId = newId('flr_');
    db.run('INSERT INTO floors (id, restaurant_id, outlet_id, name, sort_order, created_at) VALUES (?, ?, ?, ?, 1, ?)', floorId, rid, outletId, 'Ground Floor', now);
    const areaId = newId('area_');
    db.run('INSERT INTO areas (id, restaurant_id, floor_id, name, sort_order, created_at) VALUES (?, ?, ?, ?, 1, ?)', areaId, rid, floorId, 'Indoor', now);
    for (let i = 1; i <= 4; i++) {
      db.run('INSERT INTO dining_tables (id, restaurant_id, area_id, label, capacity, qr_token, active, sort_order, created_at) VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)',
        `tbl_demo_${i}`, rid, areaId, `T${i}`, i === 4 ? 6 : 4, crypto.randomBytes(12).toString('hex'), i, now);
    }
    const defCats = db.all('SELECT * FROM default_menu_categories ORDER BY sort_order');
    for (const c of defCats) {
      db.run('INSERT INTO menu_categories (id, restaurant_id, name, description, sort_order, active, created_at) VALUES (?, ?, ?, NULL, ?, 1, ?)',
        'mcat_demo_' + c.id, rid, c.name, c.sort_order, now);
    }
    const defItems = db.all('SELECT * FROM default_menu_items ORDER BY sort_order');
    for (const it of defItems) {
      db.run(
        `INSERT INTO menu_items (id, restaurant_id, category_id, name, description, price_paise, diet, available, sold_out, sort_order, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 1, 0, ?, ?, ?)`,
        'mit_demo_' + it.id, rid, 'mcat_demo_' + it.category_id, it.name, it.description, it.price_paise, it.diet, it.sort_order, now, now
      );
    }
    const invA = newId('inv_');
    const invB = newId('inv_');
    db.run('INSERT INTO inventory_items (id, restaurant_id, name, unit, stock_milli, low_stock_milli, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)', invA, rid, 'Paneer', 'g', 2500000, 500000, now);
    db.run('INSERT INTO inventory_items (id, restaurant_id, name, unit, stock_milli, low_stock_milli, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)', invB, rid, 'Rice', 'g', 4000000, 500000, now);
    db.run('INSERT INTO recipes (id, restaurant_id, menu_item_id, inventory_item_id, qty_milli) VALUES (?, ?, ?, ?, ?)', newId('rec_'), rid, 'mit_demo_dmi_1', invA, 200000);
    db.run('INSERT INTO recipes (id, restaurant_id, menu_item_id, inventory_item_id, qty_milli) VALUES (?, ?, ?, ?, ?)', newId('rec_'), rid, 'mit_demo_dmi_4', invA, 150000);
    db.run('INSERT INTO recipes (id, restaurant_id, menu_item_id, inventory_item_id, qty_milli) VALUES (?, ?, ?, ?, ?)', newId('rec_'), rid, 'mit_demo_dmi_6', invB, 180000);
  });
}
