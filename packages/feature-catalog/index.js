// Single source of truth for plans, feature catalog, dependencies and configurable limits.

export const PLAN_CODES = ['starter', 'growth', 'pro'];

export const FEATURES = [
  { key: 'core_pos', label: 'Daily service & counter billing', description: 'Orders, bills, receipts and settlement at the counter.', category: 'Operations', dependencies: [] },
  { key: 'qr_menu', label: 'Public QR menu & ordering', description: 'Guest menu, table QR ordering and pickup orders. Independent of staff ordering.', category: 'Ordering', dependencies: [] },
  { key: 'table_management', label: 'Floors, tables & QR', description: 'Floors, areas, tables and stable table QR identities.', category: 'Ordering', dependencies: [] },
  { key: 'manual_orders', label: 'Manual Create Order', description: 'Staff dine-in orders with optional table, name and phone. Remains available when QR is off.', category: 'Ordering', dependencies: [] },
  { key: 'takeaway', label: 'Takeaway / pickup', description: 'Pickup orders confirmed at the counter after payment.', category: 'Ordering', dependencies: [] },
  { key: 'table_assistance', label: 'Table assistance', description: 'Call waiter, water, cutlery and request bill from the table.', category: 'Operations', dependencies: [] },
  { key: 'kot_kds', label: 'Kitchen KOT / KDS', description: 'Kitchen tickets, preparation status, ETA and +5/+10/+15 minute extension.', category: 'Kitchen', dependencies: [] },
  { key: 'receipts', label: 'Receipts (screen & print)', description: 'Printable and on-screen paid receipts with configured tax profile.', category: 'Billing', dependencies: [] },
  { key: 'reports_basic', label: 'Owner summaries & free export', description: 'Day-end sales, order and cancellation counts; daily/weekly/monthly summaries and CSV.', category: 'Reports', dependencies: [] },
  { key: 'staff_management', label: 'Staff roles', description: 'Owner, manager, waiter, cashier and kitchen accounts.', category: 'Team', dependencies: [] },
  { key: 'reservations', label: 'Consultation bookings', description: 'Simple table reservations with confirmation.', category: 'Operations', dependencies: ['table_management'] },
  { key: 'reports_detailed', label: 'Detailed reports', description: 'Staff-wise audit detail, item and payment breakdowns.', category: 'Reports', dependencies: ['reports_basic'] },
  { key: 'inventory', label: 'Inventory & stock movements', description: 'Ingredients, recipes, inward, wastage and stock deduction.', category: 'Growth', dependencies: ['core_pos'] },
  { key: 'expenses', label: 'Expenses & cash control', description: 'Restaurant expense ledger and cash reports.', category: 'Growth', dependencies: ['core_pos'] },
  { key: 'audit_detailed', label: 'Detailed void/discount audit', description: 'Who voided or discounted, with reason, time and amount.', category: 'Growth', dependencies: ['core_pos'] },
  { key: 'crm_loyalty', label: 'Customer directory & loyalty', description: 'Consent-based customer history and points.', category: 'Growth', dependencies: ['core_pos'] },
  { key: 'customer_email_bills', label: 'Email bills', description: 'Send the paid receipt to the customer email within quota.', category: 'Growth', dependencies: ['receipts'] },
  { key: 'customer_whatsapp_bills', label: 'WhatsApp bills', description: 'Send the paid receipt to customer WhatsApp within quota.', category: 'Pro', dependencies: ['receipts', 'customer_email_bills'] },
  { key: 'gps_guard', label: 'GPS Guard', description: 'Reject assistance requests outside the configured restaurant radius.', category: 'Pro', dependencies: ['table_assistance'] },
  { key: 'menu_photo_import', label: 'Menu photo import draft', description: 'Import a menu photo to an editable draft that the owner approves.', category: 'Pro', dependencies: ['core_pos'] },
  { key: 'multi_outlet', label: 'Multi-outlet', description: 'Additional outlets with outlet-scoped records.', category: 'Pro', dependencies: ['core_pos'] },
  { key: 'multi_kitchen', label: 'Multi-kitchen routing', description: 'Route KOTs to configured kitchen stations.', category: 'Pro', dependencies: ['kot_kds'] }
];

export const FEATURE_KEYS = FEATURES.map((f) => f.key);
export const FEATURE_MAP = Object.fromEntries(FEATURES.map((f) => [f.key, f]));

export const PLAN_FEATURE_DEFAULTS = {
  starter: [
    'core_pos', 'qr_menu', 'table_management', 'manual_orders', 'takeaway',
    'table_assistance', 'kot_kds', 'receipts', 'reports_basic', 'staff_management', 'reservations'
  ],
  growth: [
    'core_pos', 'qr_menu', 'table_management', 'manual_orders', 'takeaway',
    'table_assistance', 'kot_kds', 'receipts', 'reports_basic', 'staff_management', 'reservations',
    'reports_detailed', 'inventory', 'expenses', 'audit_detailed', 'crm_loyalty', 'customer_email_bills'
  ],
  pro: [
    'core_pos', 'qr_menu', 'table_management', 'manual_orders', 'takeaway',
    'table_assistance', 'kot_kds', 'receipts', 'reports_basic', 'staff_management', 'reservations',
    'reports_detailed', 'inventory', 'expenses', 'audit_detailed', 'crm_loyalty', 'customer_email_bills',
    'customer_whatsapp_bills', 'gps_guard', 'menu_photo_import', 'multi_outlet', 'multi_kitchen'
  ]
};

// Configurable limits. Values are defaults owned by the Platform Owner and editable in Pricing & Plans.
export const PLAN_LIMIT_DEFAULTS = {
  starter: { floors: 1, areas: 2, tables: 20, menu_items: 150, outlets: 1, kitchens: 1, inventories: 1, sms: 0, emails: 0, whatsapp: 0, photo_imports: 0 },
  growth: { floors: 3, areas: 8, tables: 80, menu_items: 600, outlets: 1, kitchens: 1, inventories: 1, sms: 0, emails: 500, whatsapp: 0, photo_imports: 0 },
  pro: { floors: 10, areas: 40, tables: 400, menu_items: 3000, outlets: 5, kitchens: 3, inventories: 5, sms: 0, emails: 3000, whatsapp: 1500, photo_imports: 50 }
};

// Suggested market prices from scope docs; not final owner-approved prices. Editable by Platform Owner.
export const PLAN_DEFAULTS = [
  { code: 'starter', name: 'Starter', description: 'Complete daily order-to-bill for a single-outlet restaurant.', prices: { 1: 99900, 3: 289900, 6: 559900, 12: 999900 } },
  { code: 'growth', name: 'Growth', description: 'Starter plus inventory, expenses, detailed reports and customer loyalty.', prices: { 1: 149900, 3: 434900, 6: 839900, 12: 1499900 } },
  { code: 'pro', name: 'Pro', description: 'Growth plus WhatsApp bills, GPS Guard, photo menu import, multi-outlet and multi-kitchen.', prices: { 1: 199900, 3: 579900, 6: 1119900, 12: 1999900 } }
];

export const SUPPORTED_BILLING_CYCLES = [1, 3, 6, 12];

export const ADDON_DEFAULTS = [
  { code: 'inventory', name: 'Inventory add-on', description: 'Full inventory module for the selected restaurant.', feature_key: 'inventory', price_paise: 300000, duration_months: 12, trial_days: 7 },
  { code: 'growth_reports', name: 'Detailed reports add-on', description: 'Detailed staff-wise reports and cancellation analysis.', feature_key: 'reports_detailed', price_paise: 120000, duration_months: 12, trial_days: 7 },
  { code: 'whatsapp_bills', name: 'WhatsApp bills add-on', description: 'WhatsApp receipt delivery within quota.', feature_key: 'customer_whatsapp_bills', price_paise: 180000, duration_months: 12, trial_days: 7 }
];

export const USAGE_METRICS = [
  { key: 'emails', label: 'Customer email bills', unit: 'messages' },
  { key: 'whatsapp', label: 'Customer WhatsApp bills', unit: 'messages' },
  { key: 'sms', label: 'SMS', unit: 'messages' },
  { key: 'photo_imports', label: 'Menu photo imports', unit: 'imports' }
];

export function defaultPlanFeatures() {
  return PLAN_FEATURE_DEFAULTS;
}

export function defaultLimits() {
  return PLAN_LIMIT_DEFAULTS;
}
