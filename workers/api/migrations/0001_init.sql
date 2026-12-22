-- Menvilo schema (SQLite / Cloudflare D1 compatible)

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  phone TEXT,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('platform_owner','owner','manager','waiter','cashier','kitchen')),
  restaurant_id TEXT,
  active INTEGER NOT NULL DEFAULT 1,
  must_change_password INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  csrf_token TEXT NOT NULL,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  revoked_at TEXT,
  reauth_until TEXT,
  ip TEXT,
  user_agent TEXT
);

CREATE TABLE IF NOT EXISTS password_reset_tokens (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TEXT NOT NULL,
  used_at TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS invites (
  id TEXT PRIMARY KEY,
  code_hash TEXT NOT NULL UNIQUE,
  code_prefix TEXT NOT NULL,
  owner_name TEXT NOT NULL,
  owner_email TEXT NOT NULL,
  owner_phone TEXT,
  restaurant_name TEXT NOT NULL,
  plan_code TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  expires_at TEXT NOT NULL,
  created_by TEXT,
  created_at TEXT NOT NULL,
  accepted_at TEXT,
  restaurant_id TEXT,
  accepted_user_id TEXT,
  note TEXT,
  revoked_reason TEXT
);

CREATE TABLE IF NOT EXISTS restaurants (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  owner_name TEXT NOT NULL,
  email TEXT NOT NULL,
  phone TEXT,
  address TEXT,
  city TEXT,
  state TEXT,
  gstin TEXT,
  fssai TEXT,
  status TEXT NOT NULL DEFAULT 'listed',
  access_enabled INTEGER NOT NULL DEFAULT 1,
  is_demo INTEGER NOT NULL DEFAULT 0,
  legal_hold INTEGER NOT NULL DEFAULT 0,
  legal_hold_reason TEXT,
  created_at TEXT NOT NULL,
  activated_at TEXT,
  suspended_at TEXT,
  suspend_reason TEXT,
  deleted_at TEXT,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS plan_versions (
  id TEXT PRIMARY KEY,
  plan_code TEXT NOT NULL,
  version INTEGER NOT NULL,
  name TEXT NOT NULL,
  description TEXT NOT NULL,
  prices_json TEXT NOT NULL,
  features_json TEXT NOT NULL,
  limits_json TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft',
  change_note TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL,
  published_at TEXT,
  UNIQUE(plan_code, version)
);

CREATE TABLE IF NOT EXISTS plans (
  code TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT NOT NULL,
  current_published_version_id TEXT,
  draft_version_id TEXT,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS subscriptions (
  id TEXT PRIMARY KEY,
  restaurant_id TEXT NOT NULL,
  plan_code TEXT NOT NULL,
  plan_version_id TEXT NOT NULL,
  billing_cycle_months INTEGER NOT NULL DEFAULT 1,
  agreed_price_paise INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending_activation',
  price_status TEXT NOT NULL DEFAULT 'pending',
  started_at TEXT,
  current_period_start TEXT,
  current_period_end TEXT,
  paid_through TEXT,
  auto_renew INTEGER NOT NULL DEFAULT 0,
  cancel_at_period_end INTEGER NOT NULL DEFAULT 0,
  cancel_reason TEXT,
  scheduled_plan_code TEXT,
  scheduled_cycle_months INTEGER,
  scheduled_price_version_id TEXT,
  scheduled_effective_date TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_sub_restaurant ON subscriptions(restaurant_id);

CREATE TABLE IF NOT EXISTS tenant_feature_overrides (
  restaurant_id TEXT NOT NULL,
  feature_key TEXT NOT NULL,
  manual_enabled INTEGER NOT NULL,
  reason TEXT,
  updated_by TEXT,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (restaurant_id, feature_key)
);

CREATE TABLE IF NOT EXISTS addons (
  code TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT,
  feature_key TEXT NOT NULL,
  price_paise INTEGER NOT NULL,
  duration_months INTEGER NOT NULL DEFAULT 12,
  trial_days INTEGER NOT NULL DEFAULT 7,
  active INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS tenant_addons (
  id TEXT PRIMARY KEY,
  restaurant_id TEXT NOT NULL,
  addon_code TEXT NOT NULL,
  feature_key TEXT NOT NULL,
  status TEXT NOT NULL,
  started_at TEXT,
  ends_at TEXT,
  trial_started_at TEXT,
  trial_ends_at TEXT,
  decision TEXT,
  decided_at TEXT,
  price_paid_paise INTEGER,
  invoice_id TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS invoices (
  id TEXT PRIMARY KEY,
  number TEXT NOT NULL UNIQUE,
  restaurant_id TEXT NOT NULL,
  subscription_id TEXT,
  plan_code TEXT,
  purpose TEXT NOT NULL DEFAULT 'subscription',
  description TEXT NOT NULL,
  period_start TEXT,
  period_end TEXT,
  amount_paise INTEGER NOT NULL,
  discount_paise INTEGER NOT NULL DEFAULT 0,
  tax_enabled INTEGER NOT NULL DEFAULT 0,
  tax_paise INTEGER NOT NULL DEFAULT 0,
  total_paise INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  due_date TEXT,
  paid_at TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL,
  price_version_id TEXT,
  autopay_collection_id TEXT,
  notes TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_invoice_sub_period ON invoices(restaurant_id, purpose, period_start, period_end) WHERE purpose = 'subscription' AND status != 'void';

CREATE TABLE IF NOT EXISTS payments (
  id TEXT PRIMARY KEY,
  invoice_id TEXT NOT NULL,
  restaurant_id TEXT NOT NULL,
  amount_paise INTEGER NOT NULL,
  method TEXT NOT NULL,
  reference TEXT,
  status TEXT NOT NULL DEFAULT 'confirmed',
  notes TEXT,
  idempotency_key TEXT NOT NULL UNIQUE,
  recorded_by TEXT,
  paid_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS adjustments (
  id TEXT PRIMARY KEY,
  invoice_id TEXT NOT NULL,
  restaurant_id TEXT NOT NULL,
  type TEXT NOT NULL,
  amount_paise INTEGER NOT NULL,
  reason TEXT NOT NULL,
  created_by TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS platform_expenses (
  id TEXT PRIMARY KEY,
  category TEXT NOT NULL,
  amount_paise INTEGER NOT NULL,
  expense_date TEXT NOT NULL,
  notes TEXT,
  status TEXT NOT NULL DEFAULT 'active',
  void_reason TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS payment_preferences (
  restaurant_id TEXT PRIMARY KEY,
  mode TEXT NOT NULL DEFAULT 'manual',
  updated_by TEXT,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS mandates (
  id TEXT PRIMARY KEY,
  restaurant_id TEXT NOT NULL,
  provider TEXT NOT NULL,
  provider_ref TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'pending',
  accepted_amount_paise INTEGER NOT NULL,
  accepted_currency TEXT NOT NULL DEFAULT 'INR',
  interval_months INTEGER NOT NULL DEFAULT 1,
  plan_code TEXT NOT NULL,
  plan_version_id TEXT NOT NULL,
  max_amount_paise INTEGER NOT NULL,
  authorized_at TEXT,
  activated_at TEXT,
  cancelled_at TEXT,
  cancel_reason TEXT,
  revoked_by TEXT,
  supersedes_mandate_id TEXT,
  superseded_by_id TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS mandate_events (
  id TEXT PRIMARY KEY,
  mandate_id TEXT NOT NULL,
  type TEXT NOT NULL,
  detail TEXT,
  source TEXT NOT NULL,
  actor_id TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS collection_attempts (
  id TEXT PRIMARY KEY,
  invoice_id TEXT NOT NULL,
  mandate_id TEXT NOT NULL,
  restaurant_id TEXT NOT NULL,
  amount_paise INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'scheduled',
  provider_payment_id TEXT,
  failure_reason TEXT,
  idempotency_key TEXT NOT NULL UNIQUE,
  scheduled_for TEXT,
  completed_at TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS webhook_events (
  id TEXT PRIMARY KEY,
  provider TEXT NOT NULL,
  event_id TEXT NOT NULL,
  event_type TEXT NOT NULL,
  payload_hash TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  status TEXT NOT NULL,
  outcome TEXT,
  received_at TEXT NOT NULL,
  processed_at TEXT,
  UNIQUE(provider, event_id)
);

CREATE TABLE IF NOT EXISTS provider_state (
  provider_ref TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  state_json TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS announcements (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  audience TEXT NOT NULL DEFAULT 'all',
  status TEXT NOT NULL DEFAULT 'draft',
  publish_at TEXT,
  expires_at TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS announcement_targets (
  announcement_id TEXT NOT NULL,
  restaurant_id TEXT NOT NULL,
  PRIMARY KEY (announcement_id, restaurant_id)
);

CREATE TABLE IF NOT EXISTS announcement_reads (
  announcement_id TEXT NOT NULL,
  restaurant_id TEXT NOT NULL,
  read_at TEXT NOT NULL,
  PRIMARY KEY (announcement_id, restaurant_id)
);

CREATE TABLE IF NOT EXISTS support_tickets (
  id TEXT PRIMARY KEY,
  restaurant_id TEXT NOT NULL,
  subject TEXT NOT NULL,
  description TEXT NOT NULL,
  priority TEXT NOT NULL DEFAULT 'normal',
  status TEXT NOT NULL DEFAULT 'open',
  created_by_type TEXT NOT NULL,
  created_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS support_messages (
  id TEXT PRIMARY KEY,
  ticket_id TEXT NOT NULL,
  author_side TEXT NOT NULL,
  author_id TEXT,
  body TEXT NOT NULL,
  internal INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS audit_events (
  id TEXT PRIMARY KEY,
  actor_id TEXT,
  actor_role TEXT,
  restaurant_id TEXT,
  action TEXT NOT NULL,
  resource_type TEXT,
  resource_id TEXT,
  reason TEXT,
  old_value TEXT,
  new_value TEXT,
  request_id TEXT,
  ip TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_audit_restaurant ON audit_events(restaurant_id, created_at);
CREATE INDEX IF NOT EXISTS idx_audit_action ON audit_events(action, created_at);
CREATE TRIGGER IF NOT EXISTS audit_no_update BEFORE UPDATE ON audit_events
BEGIN SELECT RAISE(ABORT, 'audit_events is append-only'); END;
CREATE TRIGGER IF NOT EXISTS audit_no_delete BEFORE DELETE ON audit_events
BEGIN SELECT RAISE(ABORT, 'audit_events is append-only'); END;

CREATE TABLE IF NOT EXISTS maintenance_notices (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  message TEXT NOT NULL,
  target TEXT NOT NULL DEFAULT 'all',
  target_restaurant_id TEXT,
  starts_at TEXT,
  ends_at TEXT,
  status TEXT NOT NULL DEFAULT 'draft',
  created_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS integration_configs (
  key TEXT PRIMARY KEY,
  label TEXT NOT NULL,
  category TEXT NOT NULL,
  env_var TEXT,
  configured INTEGER NOT NULL DEFAULT 0,
  mode TEXT NOT NULL DEFAULT 'off',
  identifier TEXT,
  identifier_masked TEXT,
  status TEXT NOT NULL DEFAULT 'not_configured',
  last_checked_at TEXT,
  last_error TEXT,
  updated_by TEXT,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS exports (
  id TEXT PRIMARY KEY,
  restaurant_id TEXT NOT NULL,
  type TEXT NOT NULL,
  status TEXT NOT NULL,
  file_path TEXT,
  checksum TEXT,
  size_bytes INTEGER,
  summary_json TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS deletion_jobs (
  id TEXT PRIMARY KEY,
  restaurant_id TEXT NOT NULL,
  restaurant_identifier TEXT NOT NULL,
  reason TEXT NOT NULL,
  status TEXT NOT NULL,
  preview_json TEXT,
  requested_by TEXT,
  created_at TEXT NOT NULL,
  completed_at TEXT
);

CREATE TABLE IF NOT EXISTS backups (
  id TEXT PRIMARY KEY,
  file_path TEXT NOT NULL,
  checksum TEXT,
  size_bytes INTEGER,
  status TEXT NOT NULL,
  created_by TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS settings (
  restaurant_id TEXT PRIMARY KEY,
  json TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  updated_by TEXT,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS outlets (
  id TEXT PRIMARY KEY,
  restaurant_id TEXT NOT NULL,
  name TEXT NOT NULL,
  is_default INTEGER NOT NULL DEFAULT 0,
  address TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS floors (
  id TEXT PRIMARY KEY,
  restaurant_id TEXT NOT NULL,
  outlet_id TEXT,
  name TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS areas (
  id TEXT PRIMARY KEY,
  restaurant_id TEXT NOT NULL,
  floor_id TEXT NOT NULL,
  name TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS dining_tables (
  id TEXT PRIMARY KEY,
  restaurant_id TEXT NOT NULL,
  area_id TEXT NOT NULL,
  label TEXT NOT NULL,
  capacity INTEGER NOT NULL DEFAULT 4,
  qr_token TEXT NOT NULL UNIQUE,
  active INTEGER NOT NULL DEFAULT 1,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS menu_categories (
  id TEXT PRIMARY KEY,
  restaurant_id TEXT NOT NULL,
  name TEXT NOT NULL,
  description TEXT,
  sort_order INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS menu_items (
  id TEXT PRIMARY KEY,
  restaurant_id TEXT NOT NULL,
  category_id TEXT NOT NULL,
  name TEXT NOT NULL,
  description TEXT,
  price_paise INTEGER NOT NULL,
  diet TEXT NOT NULL DEFAULT 'none',
  available INTEGER NOT NULL DEFAULT 1,
  sold_out INTEGER NOT NULL DEFAULT 0,
  image_url TEXT,
  sort_order INTEGER NOT NULL DEFAULT 0,
  gst_rate_bps INTEGER,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS default_menu_categories (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS default_menu_items (
  id TEXT PRIMARY KEY,
  category_id TEXT NOT NULL,
  name TEXT NOT NULL,
  description TEXT,
  price_paise INTEGER NOT NULL,
  diet TEXT NOT NULL DEFAULT 'none',
  sort_order INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS order_visits (
  id TEXT PRIMARY KEY,
  restaurant_id TEXT NOT NULL,
  type TEXT NOT NULL,
  table_id TEXT,
  table_label TEXT,
  customer_name TEXT,
  customer_phone TEXT,
  status TEXT NOT NULL DEFAULT 'open',
  secret_hash TEXT NOT NULL,
  share_token TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL,
  closed_at TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_one_open_visit_per_table ON order_visits(restaurant_id, table_id) WHERE status = 'open' AND table_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS orders (
  id TEXT PRIMARY KEY,
  restaurant_id TEXT NOT NULL,
  outlet_id TEXT,
  visit_id TEXT NOT NULL,
  number INTEGER NOT NULL,
  channel TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  table_id TEXT,
  table_label TEXT,
  customer_name TEXT,
  customer_phone TEXT,
  note TEXT,
  subtotal_paise INTEGER NOT NULL DEFAULT 0,
  discount_paise INTEGER NOT NULL DEFAULT 0,
  tax_paise INTEGER NOT NULL DEFAULT 0,
  total_paise INTEGER NOT NULL DEFAULT 0,
  payment_status TEXT NOT NULL DEFAULT 'unpaid',
  placed_by_user_id TEXT,
  idempotency_key TEXT,
  created_at TEXT NOT NULL,
  confirmed_at TEXT,
  accepted_at TEXT,
  preparing_at TEXT,
  ready_at TEXT,
  served_at TEXT,
  settled_at TEXT,
  eta_at TEXT,
  void_reason TEXT,
  voided_by TEXT,
  updated_at TEXT NOT NULL,
  UNIQUE(restaurant_id, number)
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_order_idem ON orders(restaurant_id, idempotency_key) WHERE idempotency_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_orders_visit ON orders(visit_id);

CREATE TABLE IF NOT EXISTS order_items (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL,
  restaurant_id TEXT NOT NULL,
  menu_item_id TEXT,
  name TEXT NOT NULL,
  price_paise INTEGER NOT NULL,
  qty INTEGER NOT NULL,
  notes TEXT,
  diet TEXT,
  line_total_paise INTEGER NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS kot_tickets (
  id TEXT PRIMARY KEY,
  restaurant_id TEXT NOT NULL,
  order_id TEXT NOT NULL UNIQUE,
  visit_id TEXT NOT NULL,
  token TEXT NOT NULL,
  sequence INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'preparing',
  station TEXT,
  eta_at TEXT,
  printed_count INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS assistance_requests (
  id TEXT PRIMARY KEY,
  restaurant_id TEXT NOT NULL,
  table_id TEXT,
  visit_id TEXT NOT NULL,
  type TEXT NOT NULL,
  note TEXT,
  status TEXT NOT NULL DEFAULT 'open',
  created_at TEXT NOT NULL,
  acknowledged_at TEXT,
  acknowledged_by TEXT,
  resolved_at TEXT
);

CREATE TABLE IF NOT EXISTS bills (
  id TEXT PRIMARY KEY,
  restaurant_id TEXT NOT NULL,
  visit_id TEXT NOT NULL UNIQUE,
  bill_number TEXT NOT NULL,
  customer_name TEXT,
  subtotal_paise INTEGER NOT NULL,
  discount_paise INTEGER NOT NULL,
  tax_paise INTEGER NOT NULL,
  total_paise INTEGER NOT NULL,
  payment_method TEXT,
  paid_at TEXT NOT NULL,
  snapshot_json TEXT NOT NULL,
  share_token TEXT NOT NULL UNIQUE,
  created_by TEXT,
  created_at TEXT NOT NULL,
  reprint_count INTEGER NOT NULL DEFAULT 0,
  discount_reason TEXT,
  UNIQUE(restaurant_id, bill_number)
);

CREATE TABLE IF NOT EXISTS restaurant_expenses (
  id TEXT PRIMARY KEY,
  restaurant_id TEXT NOT NULL,
  category TEXT NOT NULL,
  amount_paise INTEGER NOT NULL,
  expense_date TEXT NOT NULL,
  notes TEXT,
  status TEXT NOT NULL DEFAULT 'active',
  void_reason TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS inventory_items (
  id TEXT PRIMARY KEY,
  restaurant_id TEXT NOT NULL,
  name TEXT NOT NULL,
  unit TEXT NOT NULL,
  stock_milli INTEGER NOT NULL DEFAULT 0,
  low_stock_milli INTEGER,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS inventory_movements (
  id TEXT PRIMARY KEY,
  restaurant_id TEXT NOT NULL,
  item_id TEXT NOT NULL,
  delta_milli INTEGER NOT NULL,
  reason TEXT NOT NULL,
  ref_type TEXT,
  ref_id TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS recipes (
  id TEXT PRIMARY KEY,
  restaurant_id TEXT NOT NULL,
  menu_item_id TEXT NOT NULL,
  inventory_item_id TEXT NOT NULL,
  qty_milli INTEGER NOT NULL,
  UNIQUE(menu_item_id, inventory_item_id)
);

CREATE TABLE IF NOT EXISTS customers (
  id TEXT PRIMARY KEY,
  restaurant_id TEXT NOT NULL,
  phone TEXT NOT NULL,
  name TEXT,
  email TEXT,
  consent INTEGER NOT NULL DEFAULT 0,
  points INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(restaurant_id, phone)
);

CREATE TABLE IF NOT EXISTS reservations (
  id TEXT PRIMARY KEY,
  restaurant_id TEXT NOT NULL,
  table_id TEXT,
  date TEXT NOT NULL,
  start_time TEXT NOT NULL,
  end_time TEXT NOT NULL,
  party_size INTEGER NOT NULL,
  guest_name TEXT NOT NULL,
  phone TEXT,
  note TEXT,
  status TEXT NOT NULL DEFAULT 'requested',
  created_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS usage_events (
  id TEXT PRIMARY KEY,
  restaurant_id TEXT NOT NULL,
  metric TEXT NOT NULL,
  quantity INTEGER NOT NULL DEFAULT 1,
  ref TEXT NOT NULL,
  occurred_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE(restaurant_id, metric, ref)
);

CREATE TABLE IF NOT EXISTS jobs (
  id TEXT PRIMARY KEY,
  type TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  payload_json TEXT,
  created_at TEXT NOT NULL,
  processed_at TEXT,
  error TEXT
);

CREATE TABLE IF NOT EXISTS media_files (
  id TEXT PRIMARY KEY,
  restaurant_id TEXT NOT NULL,
  filename TEXT NOT NULL,
  content_type TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  storage_path TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS platform_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_by TEXT,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS notification_outbox (
  id TEXT PRIMARY KEY,
  restaurant_id TEXT NOT NULL,
  channel TEXT NOT NULL,
  recipient TEXT,
  template TEXT NOT NULL,
  payload_json TEXT,
  status TEXT NOT NULL DEFAULT 'suppressed_not_configured',
  ref TEXT,
  created_at TEXT NOT NULL
);
