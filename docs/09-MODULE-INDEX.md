# Module index

Use this list to locate the active module. Every module has an explicit test gate. Current work follows docs/05-PHASES.md, not alphabetical order.

| Module | File | Scope |
|---|---|---|
| M01 — Public marketing site | [M01-PUBLIC-MARKETING.md](../modules/marketing/M01-PUBLIC-MARKETING.md) | REGRESSION |
| M02 — Visitor demo | [M02-VISITOR-DEMO.md](../modules/marketing/M02-VISITOR-DEMO.md) | REGRESSION |
| M03 — Public restaurant menu and QR | [M03-PUBLIC-MENU-AND-QR.md](../modules/customer/M03-PUBLIC-MENU-AND-QR.md) | REGRESSION + P05 integration |
| M04 — Cart, dine-in and rounds | [M04-CART-AND-DINE-IN.md](../modules/customer/M04-CART-AND-DINE-IN.md) | REGRESSION + P05 integration |
| M05 — Takeaway and pickup | [M05-TAKEAWAY.md](../modules/customer/M05-TAKEAWAY.md) | REGRESSION |
| M06 — Table Assistance and guest status | [M06-TABLE-ASSISTANCE-AND-STATUS.md](../modules/customer/M06-TABLE-ASSISTANCE-AND-STATUS.md) | REGRESSION |
| M07 — Identity, login and staff roles | [M07-AUTH-AND-STAFF.md](../modules/auth/M07-AUTH-AND-STAFF.md) | REGRESSION + P09 integration |
| M08 — Restaurant owner dashboard | [M08-OWNER-OVERVIEW.md](../modules/restaurant/M08-OWNER-OVERVIEW.md) | REGRESSION |
| M09 — Restaurant settings | [M09-SETTINGS-AND-BRANDING.md](../modules/restaurant/M09-SETTINGS-AND-BRANDING.md) | REGRESSION |
| M10 — Menu and catalog management | [M10-MENU-CATALOG.md](../modules/restaurant/M10-MENU-CATALOG.md) | REGRESSION + P07 integration |
| M11 — Floors, seating and QR management | [M11-FLOOR-TABLE-QR.md](../modules/restaurant/M11-FLOOR-TABLE-QR.md) | REGRESSION + P05 integration |
| M12 — Shared order lifecycle, manual entry and visits | [M12-ORDER-LIFECYCLE.md](../modules/restaurant/M12-ORDER-LIFECYCLE.md) | CORE APPROVED INTEGRATION FOR P05 |
| M13 — Inventory and purchasing | [M13-INVENTORY-AND-PURCHASING.md](../modules/restaurant/M13-INVENTORY-AND-PURCHASING.md) | GROWTH/PRO CONTRACT; VERIFY EXISTING |
| M14 — CRM, loyalty and promotions | [M14-CRM-LOYALTY-AND-OFFERS.md](../modules/restaurant/M14-CRM-LOYALTY-AND-OFFERS.md) | GROWTH/PRO CONTRACT; VERIFY EXISTING |
| M15 — Restaurant reporting and exports | [M15-REPORTS-AND-EXPORTS.md](../modules/restaurant/M15-REPORTS-AND-EXPORTS.md) | REGRESSION |
| M16 — Expenses, loss control and cash | [M16-EXPENSES-CASH-AND-AUDIT.md](../modules/restaurant/M16-EXPENSES-CASH-AND-AUDIT.md) | GROWTH/PRO CONTRACT; SECURE CORE ALL |
| M17 — Table reservations / Visit Later | [M17-TABLE-RESERVATIONS.md](../modules/restaurant/M17-TABLE-RESERVATIONS.md) | VERIFY EXISTING; FUTURE EXPANSIONS NOT AUTHORIZED |
| M18 — Multi-outlet operations | [M18-MULTI-OUTLET.md](../modules/restaurant/M18-MULTI-OUTLET.md) | PRO CONTRACT; VERIFY EXISTING |
| M19 — Manager dashboard | [M19-MANAGER.md](../modules/staff/M19-MANAGER.md) | REGRESSION |
| M20 — Waiter dashboard | [M20-WAITER.md](../modules/staff/M20-WAITER.md) | REGRESSION |
| M21 — Cashier dashboard and POS | [M21-CASHIER.md](../modules/staff/M21-CASHIER.md) | REGRESSION |
| M22 — Role access contract | [M22-ROLE-PERMISSIONS.md](../modules/staff/M22-ROLE-PERMISSIONS.md) | MANDATORY SHARED SAFEGUARD |
| M23 — Kitchen Display System (KDS) | [M23-KITCHEN-DISPLAY.md](../modules/kitchen/M23-KITCHEN-DISPLAY.md) | REGRESSION |
| M24 — Kitchen Order Tickets / KOT | [M24-KOT-AND-PRINTING.md](../modules/kitchen/M24-KOT-AND-PRINTING.md) | REGRESSION |
| M25 — Kitchen preparation and alerts | [M25-PREP-TIMERS-AND-ALERTS.md](../modules/kitchen/M25-PREP-TIMERS-AND-ALERTS.md) | REGRESSION + APPROVED ETA integration |
| M26 — Diner billing, receipts and merchant payments | [M26-DINER-BILLING-AND-PAYMENTS.md](../modules/billing/M26-DINER-BILLING-AND-PAYMENTS.md) | REGRESSION; LIVE GATEWAY NOT AUTHORIZED |
| M27 — GST and receipt contracts | [M27-TAX-AND-RECEIPTS.md](../modules/billing/M27-TAX-AND-RECEIPTS.md) | REGRESSION; VERIFY CONFIGURATION |
| M28 — Notifications, events and live order updates | [M28-NOTIFICATIONS-AND-REALTIME.md](../modules/shared/M28-NOTIFICATIONS-AND-REALTIME.md) | REGRESSION + P10/P12 integration |
| M29 — Offline behavior, PWA and hardware | [M29-OFFLINE-PWA-AND-HARDWARE.md](../modules/shared/M29-OFFLINE-PWA-AND-HARDWARE.md) | VERIFY EXISTING; NO NEW HARDWARE IMPLEMENTATION |
| F01 — Restaurant type presets | [F01-RESTAURANT-TYPE-PRESETS.md](../modules/future/F01-RESTAURANT-TYPE-PRESETS.md) | PROPOSAL — DO NOT IMPLEMENT UNTIL APPROVED |
| F02 — Event & Banquet Booking | [F02-EVENT-AND-BANQUET-BOOKING.md](../modules/future/F02-EVENT-AND-BANQUET-BOOKING.md) | FUTURE PRO IDEA — awaiting feedback; DO NOT IMPLEMENT OR ADVERTISE |
| P01 — Overview Dashboard | [P01-overview.md](../modules/platform/P01-overview.md) | CURRENT |
| P02 — Invite Restaurant Owner / Onboarding | [P02-invite-owner.md](../modules/platform/P02-invite-owner.md) | CURRENT |
| P03 — Restaurant List, Details and Lifecycle | [P03-restaurant-lifecycle.md](../modules/platform/P03-restaurant-lifecycle.md) | CURRENT |
| P04 — Pricing & Plans (global definitions, not tenant assignment) | [P04-pricing-plans.md](../modules/platform/P04-pricing-plans.md) | CURRENT |
| P05 — Per-Restaurant Feature Access Management (critical) | [P05-tenant-feature-controls.md](../modules/platform/P05-tenant-feature-controls.md) | CURRENT |
| P06 — Subscription Assignment, Add-ons, Trials and Renewals | [P06-subscriptions-addons-trials.md](../modules/platform/P06-subscriptions-addons-trials.md) | CURRENT |
| P07 — Default Menu and Restaurant Menu Management | [P07-default-tenant-menu.md](../modules/platform/P07-default-tenant-menu.md) | CURRENT |
| P08 — Billing & Finance (platform business) | [P08-billing-finance.md](../modules/platform/P08-billing-finance.md) | CURRENT |
| P09 — Account Security and Password Management | [P09-account-security.md](../modules/platform/P09-account-security.md) | CURRENT |
| P10 — Notifications & Support | [P10-notifications-support.md](../modules/platform/P10-notifications-support.md) | CURRENT |
| P11 — Reports, Audit and Data Exports | [P11-reports-audit-exports.md](../modules/platform/P11-reports-audit-exports.md) | CURRENT |
| P12 — Usage & Quotas | [P12-usage-quotas.md](../modules/platform/P12-usage-quotas.md) | CURRENT |
| P13 — System Health, Integrations and Maintenance | [P13-system-integrations-maintenance.md](../modules/platform/P13-system-integrations-maintenance.md) | CURRENT |
| P14 — Data Management, Export, Backup and Deletion | [P14-data-management.md](../modules/platform/P14-data-management.md) | CURRENT |
| P15 — Entitlement Catalog and Plan Contracts (shared integration gate) | [P15-entitlement-catalog.md](../modules/platform/P15-entitlement-catalog.md) | CURRENT |
| P16 — AutoPay Management (platform subscription billing) | [P16-autopay.md](../modules/platform/P16-autopay.md) | CURRENT |
