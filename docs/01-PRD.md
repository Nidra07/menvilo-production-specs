# Product requirements — Menvilo

## Purpose
Enable restaurants to run their own service with fast ordering, kitchen visibility, counter billing, management reports and centrally managed subscriptions. A restaurant must be able to run a shift without QR if wanted, and multiple isolated tenants must safely share infrastructure.

## Personas & surfaces
- Visitor: marketing home, features, pricing, visitor demo and contact; no platform-admin entry.
- Diner: opens restaurant/table QR or takeaway public page, optionally gives minimal info, browses menu, orders, requests assistance, sees status and permitted receipt.
- Restaurant owner: controls restaurant settings and permitted operations, staff, floor/menu/stock/reporting and subscription; sees only own tenant.
- Manager: approved operation oversight, confirm/reject pickup, discounts/voids and settlement as granted.
- Waiter: table/visit order and rounds, assistance requests, pickup/serve; no account, plan, or payment privilege unless explicitly granted.
- Cashier: manual counter orders, authorized pickup confirmation, bill totals, settlement, receipt; no platform access.
- Kitchen: only accepted KOT/KDS, items, prep timers, notes, ready status; no payments/prices or admin access.
- Platform Owner: all authorized tenant administration, entitlement and subscription control, AutoPay tracking, finance, audit, usage, settings and bounded support.
- Tenant isolation applies at every operation; no guest or staff can access platform owner data or another restaurant.

## Core journeys
1. Invite owner → restaurant setup → plan entitlement → activation → scoped login/access.
2. Scan table QR → add items/rounds → KOT → prepare/ready → waiter serves → cash/UPI verified → bill/receipt.
3. Manual dine-in with or without table → same KOT/billing flow; QR may be disabled without breaking it.
4. Pickup order → counter confirmation by authorized role → kitchen → pickup handoff → staff-verified payment/receipt.
5. Plan upgrade/disable/renewal/trial expiry → correct UI and API access; older bills and reports preserved.
6. Subscription Manual or AutoPay → approved provider confirmation → one invoice and paid-through period → cancel future debit without cancelling purchased period.
7. Day-end/export, manager controls and auditable events.
8. Tenant suspend/reactivate/export and authorized scoped delete with holds and confirmation.

## Product success
Real browser/low-end phone usable, correct totals, no duplicate orders or bills, no cross-tenant access, retry safety, reliable printer/KOT workflow, stable links, accurate role-specific permissions, no misleading test-mode payment. Product-ready only when agreed acceptance tests pass; local results do not prove production capacity. Target rehearsal 100 tenants using synthetic fixtures, then pilot with three restaurants before scaling.
