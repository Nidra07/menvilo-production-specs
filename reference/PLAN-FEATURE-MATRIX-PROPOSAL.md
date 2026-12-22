# Menvilo — Starter, Growth & Pro Feature Listing
**Revision 2: Proposal for Rudra's review, including progressive feature enhancements.** Confirmed directions from the discussion are distinguished from recommendations. This is product packaging, not a claim these features are already implemented or priced. All production features must pass real local and pilot tests before they are advertised.

## Tier positioning and pricing
- Starter: a small restaurant's entire daily order-to-bill operation. Discussed starting target ₹9,000/year; ₹750/month averaged across a year (not a separately confirmed monthly selling price).
- Growth: existing Starter + business management, inventory, customer retention and more detailed reports.
- Pro: existing Growth + complex/multi-outlet operations, safeguards and higher-value automation.
- Growth/Pro pricing and add-on prices are not final. No automatic 33% price increase. Illustrative ₹3,000/year optional add-on discussed; confirm actual price and entitlement separately.
- Feature availability is inherited cumulatively unless explicitly stated. Limits must be configurable by Platform Owner; do not hardcode unapproved limits. Essential security and data integrity are never premium-only.

## 1. STARTER — Daily restaurant operations
### Agreed or explicitly reviewed
- Single restaurant, single outlet; one floor.
- Menu categories, dishes, names, descriptions, manual prices, availability/sold-out.
- Public digital menu and table QR ordering, optional per-restaurant.
- Floor/area/table management, stable table QR; one floor confirmed; area and table counts still to finalize (recommend two seating areas on the same floor).
- Manual Create Order, counter/walk-in orders, waiter order creation, optional customer name/mobile and optional table number; dine-in must work without a table.
- QR OFF independently: staff menu, manual Create Order and full billing remain usable.
- Additional order rounds, same visit/bill where applicable; live order board and order history.
- Takeaway/pickup number and authorized counter confirmation; no delivery.
- Table Assistance: call waiter, water, cutlery, request bill.
- Kitchen Order Tokens (KOT), Kitchen Display System (KDS), prepare/ready and pickup/serve status, prep timer, overdue alert and one-tap 5/10/15-minute ETA extension directly from kitchen.
- Basic KOT and receipt browser printing; visual and audible kitchen alerts where supported.
- Pay at Counter (cash/UPI verified by authorized staff), on-screen receipt, printable bill; no automatic customer email or WhatsApp delivery.
- Owner, manager, waiter, cashier, kitchen accounts and role-specific dashboards; owner sees the restaurant operations permitted by its plan. Least-privilege permissions and password/reset/session safeguards.
- End-of-day summary: total sales, number of orders, number of cancellations. Daily, weekly and monthly owner summary at no extra charge. No staff-wise cancellation analytics in Starter; underlying audit remains for security and history.
- Basic download/export of owner menu, orders, bills and summary in CSV; printable receipt/summary.
- Owner's plan, subscription history, invoices, optional Manual or AutoPay choice, mandate cancel/retry eligibility and support contact. These are subscription administration, not paid feature differentiators.
- No inventory module, menu-photo import, customer email/WhatsApp bills, GPS Guard, multi-floor above limits or multi-outlet.

### Recommended Starter essentials before a paid pilot
- Menu search/filter and dietary labels; basic line-item notes, portions/add-ons if already supported, so the customer can order correctly.
- Opening hours/holiday closure, order pause, occupancy status and basic table move/handoff.
- Price/tax snapshots and legally correct configured GST invoice fields where applicable; no invented GST registrations or tax rates.
- Secure cancellation/void approval, reason capture and immutable backend audit (no detailed owner analysis); preserve bill history on plan changes.
- Payment method breakdown as needed for cashier settlement; cash handling and duplicate-prevention fundamentals; print/reprint with authorization.
- Real printer tests (58/80 mm where required) and reliable offline counter billing/sync if the prospect depends on it. Do not sell offline/cloud sync as tested unless proven. On reconnect, no duplicate invoice or payment; separate-device KDS cannot sync without network/local hub.
- Basic partner support, safe export on downgrade/exit and visible status notices; not an unlimited response-time promise.

## 2. GROWTH — Business and customer management
**Includes all entitled Starter features.**

### Agreed or explicitly reviewed
- Multiple floors/areas (exact number owner-configured), one outlet unless upgraded.
- Entire inventory module: stock counts, ingredient/raw material records, purchases, stock inward and adjustment, movement history, low-stock alerts, recipe-based deduction, wastage and stock restoration for valid cancellations.
- Staff-wise Void & Cancellation report: who, what, when, reason, amounts; detailed audit, date filters, downloadable/printable report. Starter underlying audit remains enabled.
- Expense tracking, detailed sales/finance reports, cash reconciliation and trends.
- Basic CRM/customer directory, customer history and basic loyalty (points, rewards, redemption) with privacy controls.
- Customer bill via email. Starter's free owner summary remains separate.
- Seven-day eligible add-on trial, explicit acceptance before charging, free day-seven CSV/printable report even if declined.

### Recommended Growth expansions (confirm before implementation/marketing)
- Menu variants, modifiers, add-ons, combos and variant stock management, bulk edit and CSV menu import/export; timed sold-out/restock.
- Recipe/BOM editor, ingredient yields, vendor purchase records and cost tracking; vendor invoice/expiry controls only if operationally supported.
- Revenue, item/category, hour-of-day, tax, payment and source breakdown; day/week/month and custom date comparison. Detailed GST data/export only when correctly implemented; no tax-advice guarantee.
- Cash drawer reconciliation, expense approvals, shift closing, manager PIN and discount/void/reprint approval reports.
- Table reservations/Visit Later, capacity/time slots, confirm/seat/cancel/no-show; pre-orders/deposits only if existing approved flow supports them.
- Coupon rules, offer codes, promotions/scheduled banners, guest feedback, ratings and follow-up workflow; no unsolicited marketing messages.
- Staff-specific custom permissions and basic activity reports.
- Email delivery allowance with measured quota and clear costs; manual receipt fallback if quota exhausted.
- Sandbox/live merchant-ready online payment option where approved (Razorpay, Cashfree, Paytm, PhonePe, or approved bank/PSP for Google Pay/UPI verification; no Stripe). Actual payment fees and activation separate; counters remain available. Confirm which existing plan contains gateway access before publishing.
- Advanced browser/thermal print configuration if hardware tested.

## 3. PRO — Advanced safeguards, automation and multi-location
**Includes all entitled Starter and Growth features.**

### Agreed or explicitly reviewed
- Multi-outlet and consolidated dashboard, branch switch and comparison, shared menu and central management.
- Multi-inventory management and stock transfer/reconciliation across approved inventories/outlets; multiple kitchens, station routing and management.
- GPS Guard (configured radius, location consent, server enforcement; Pro only).
- AI/OCR menu photo import: capture/upload menu, extract categories/dishes/draft prices, editable review, owner's explicit publish. Do not silently publish unreliable OCR.
- Customer email AND WhatsApp bills, subject to included usage and clear additional costs; no automatic messages without authorization or beyond approved channels.
- Advanced void/cancellation and multi-outlet audit/alerts; consolidated centralized reports.
- Extended GST report capability as configured and verified; any professional human GST review is a separately defined service with scope and qualified review, not an automatic guarantee.

### Recommended Pro expansions (confirm individually)
- Advanced recipe/inventory performance, ingredient cost and margin analysis, cross-outlet vendor/stock/waste reporting.
- Multi-outlet loyalty, customer segments, approved scheduled campaigns and reward campaigns, sensitive-data/export access restricted.
- Automated report scheduling and comparison; branch-level performance and anomaly indicators, explainable alerts rather than unverified theft accusations.
- Advanced staff permissions per outlet/kitchen/role and audited support access.
- Advanced menu work: scheduled/seasonal items, self-service photo import quota and bulk menu workflows; no extra AI features assumed. Any voice/AI tasks require explicit approval, measured cost and tested behavior.
- Device and printer integrations/automatic KOT print where supported and hardware-tested; avoid claiming compatibility with untested phones/printers.
- Custom domains/white labeling, dedicated training, priority support and SLA only once capacity and service terms are confirmed; custom domain does not silently add charges.
- Additional approved usage allowances for WhatsApp, email, OCR/AI, outlets, kitchens, inventory locations; show actual consumed, pending reset and overage policy; no unlimited claims.

## 4. Across all plans — mandatory controls
- Secure owner/staff auth, roles, private admin middleware, API permission and tenant checks, audit logging, data isolation, session revocation, correct pricing and immutable financial history, idempotency and recovery.
- Existing plan features ON by default, Platform Owner per-restaurant OFF/ON within entitlement. Plan changes, subscription state, add-on and trial expiry are enforced server-side. Manual disable only affects that restaurant, never deletes data. Retain historical exports.
- QR Menu and Table Management independent from Manual Create Order; optional table number, no shared fake table for all dine-in customers. No accidental lockout of live operations.
- Add-on trial: 7 days, disclose terms, provide day-seven PDF+CSV, day-eight only trial entitlements turn off absent explicit accepted purchase; no surprise charge (even with a base AutoPay mandate).
- AutoPay or Manual payment for Menvilo subscriptions: provider approval required, mandate cancellation stops future debits without deleting already paid period. Diner funds are the restaurant's own merchant account, not platform subscription revenue.
- User explicitly excluded delivery, riders, dispatch, delivery fees/zones, proof of delivery, delivery marketplace integration and Stripe. Takeaway remains. Features outside confirmed scope remain recommendations; don't add or claim implementation without approval.

## 5. Decision sheet — before final public prices
| Choice | Current recommendation |
|---|---|
| Starter floor/area/table cap | 1 floor; recommend 2 same-floor areas; final table count configurable |
| Growth floor/area cap | Multiple, set after real pilot |
| Growth outlets/kitchens/inventory locations | Single outlet, single inventory location/kitchen unless entitled feature is explicitly configured |
| Pro limits | Multiple outlets/inventories/kitchens with transparent quotas |
| Starter price | ₹9,000/year discussed; final price and tax treatment need confirmation |
| Growth / Pro prices | Not finalized |
| 7-day add-on pricing | Show actual approved price before activation; no auto-conversion |
| Email/WhatsApp/OCR quotas | Set from measured use and provider costs before selling |
| Live payments/printing/offline | Test with real target device and approved sandbox before promise |

**Business test:** the ₹9,000 Starter competes when it can actually replace the prospect's daily billing workflow, not just list similar options. If the prospect already depends on inventory, compare Growth against their actual annual invoice rather than presenting Starter as feature-equivalent. Test three restaurants, record time saved and support burden, and measure paid adoption and retention before broad onboarding. No price increase or feature removal from an existing paid term without clear notice and terms.

## 6. Progressive upgrade ladder — recommended UX enhancements for review
**Goal:** Every tier must be functional, while higher tiers remove repeated work. The following is a proposed feature-by-feature enhancement design, not implicit authorization to add these capabilities to the source. Existing agreed exclusions and limits above take priority.

| Module | Starter — operate | Growth — easier and smarter | Pro — more automated and coordinated |
|---|---|---|---|
| Owner home | Day-end total sales/orders/cancellations; free regular summary | Drill into sales, margin/expense, stock and staff audit; customizable shortcuts; period comparison | Unified multi-outlet command center; exceptions/alerts and consolidated scheduled insights |
| Menu setup | Manually add categories/dishes/prices and mark sold out | Bulk editing grid, CSV, drag-to-sort, modifier/variant/combos, duplicate item, search/filter, stock rules | Photo-to-editable menu draft and approval, template reuse across outlets, central publish with location override; scheduled seasonal updates |
| Menu chart & public menu | Simple category cards, search, clear rates and availability | Enhanced browse layout, dietary/allergen labels, photos, variants/add-ons and promo banners as approved | Brand templates across outlets, location-specific availability, one-click republish, QR asset templates, custom domain/branding only if approved |
| Table/floor | One floor; selectable tables, stable QR; help requests | Multiple floors/areas, occupancy map, table move, waiter assignment, filtered active tables | Cross-outlet floor visibility, advanced table/area rules and Pro GPS Guard; no extra clicks for common service tasks |
| Manual & guest orders | Staff and guest order entry, optional table/customer details, added rounds and takeaway approval | Fast reorder/favorites and modifiers, saved common order options, order filters, booking-linked order where supported | Branch-aware menu/availability, cross-location overview and workflow templates; flag exceptions, never auto-create orders without authorization |
| Table assistance | Waiter, water, cutlery, bill | Queue, urgency/age, waiter assignment, resolve and re-open | Service time and alert trends across outlets; routing and escalation within configured permissions |
| Kitchen KOT/KDS | Tokens, timer, prepared and ready, 5/10/15-minute extensions, delayed alert and printing | Station filters, batch view, item-level status, preparation SLA/report, configurable routing within one kitchen | Multiple kitchens/outlets, automatic station routing with verified rules, station load alerts, central KDS status and tested multi-device print workflows |
| Billing & counter | Final bill, authorized cash/UPI confirmation, printable receipt, accurate totals/history | Split bills/discount approval where implemented, improved receipt branding, email receipt, payment breakdown and cash reconciliation | Email + WhatsApp with opt-in/quota, automatic approved merchant verification where supported, multiple outlets' reconciliation; exceptions require human approval |
| Offline & reliability | Safe device-local offline counter billing if tested, clear pending sync, no double billing | Sync status and failed-job alerts, better retry/reconciliation UI | Fleet-wide device health, per-outlet sync exceptions, tested printer routing; local hub only if separately approved |
| Inventory | No access to complete inventory module; manual menu Sold Out remains | Full single inventory: ingredient/BOM stock deduction, purchases, thresholds, restoration, waste, vendor movements | Multiple inventory locations, transfers and reconciliation, consolidated purchase/usage and margin trends, low-stock exceptions; suggested replenishment, not automatic purchase |
| Expenses/cash | No advanced expense module; day-end totals and receipt/export | Expense categories, shift closing, cash reconciliation, approved adjustments and reports | Consolidated outlet expenses/margins, comparison and configurable exception alerts; owner reviews approvals |
| Void/cancellation | Core authorization and underlying logs; owner only aggregate cancellations | Detailed staff/time/reason/amount, approval and report/CSV | Cross-outlet analysis, filters, thresholds and alert review; never label an employee a thief based solely on a signal |
| Customer CRM/loyalty | Guest ordering without account; optional operational info, no premium CRM | Customer directory/history, points, redemption and basic rewards with consent | Shared loyalty across outlets, segments, approved templates and campaigns, expiry/retention insights |
| Reservations & offers | Core dine-in/takeaway flow; no premium booking assumption | Slot/capacity management, confirm/seat/cancel, discounts and offer schedule | Multi-outlet booking/reporting, reminders only through eligible channels, consolidated promotion performance |
| Reporting & GST | Daily, weekly, monthly owner summaries free; CSV/print, correct invoice tax when configured | Date/category/shift/item/payment/stock report drill-down, detailed GST data/export and audit reports | Automated summaries, consolidated outlet reports, exception review and advanced GST export as verified; human tax review only if agreed/service-qualified |
| Staff management | Owner/manager/waiter/cashier/kitchen roles and essential security | Configurable permissions and staff activity, shift-level filters | Per-branch/outlet/kitchen access policies, centralized account control and cross-location reporting |
| Notifications | In-app essential kitchen/order/service notifications, owner summary | Customer email bills, configurable operational email alerts | Email + WhatsApp bills/approved messages, use monitoring, notification templates/quotas, exception digest |
| Setup/help | Guided checklist, manual configuration, basic support | Reusable setup templates, bulk import and assisted onboarding if offered | Multi-location setup templates and central rollout preview; dedicated training/priority support only if service terms approved |
| Plan & payments | Platform subscription Manual/AutoPay, paid-period history, own data export | Same core billing rights + eligible trials/usage details | Same rights + consolidated subscription/outlet usage and charge visibility; no paywall for cancellation/data ownership |

### Design principle for the AI agent (after approval)
- Do not merely add more tabs. Reduce clicks, duplicate typing and cross-screen lookups at each level. Keep the same layout and workflows so an upgraded owner does not have to relearn the product.
- Starter should remain complete for a one-outlet restaurant. Growth should turn repetitive manual tasks into clear dashboards, batch actions and reusable settings. Pro should handle scale with centralized configuration and reliable automation, while exposing exception handling and human override.
- Never fake automation; every summary, scheduled action, permission check, status and alert needs evidence. No automated financial action, order, tax filing, purchase or customer communication without the appropriate approval and validation.
- Pilot test the improvements: compare time/clicks to update 20 menu prices, close the day, reconcile a void, onboard another outlet and locate an overdue KOT. Measure real outcomes before calling an enhancement commercial-ready.
