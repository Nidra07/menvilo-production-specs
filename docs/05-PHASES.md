# Implementation phases

## Phase 0 — audit and baseline
Inventory existing folders, routes, feature catalog, middleware, auth, schema and migrations; test all current surfaces locally using synthetic data. Maintain docs/10-IMPLEMENTATION-LOG.md. Fix only safe blockers in scope, record actual baseline failures. Do not duplicate completed modules.

## Phase 1 — platform foundation
Establish verified server BFF/middleware, role/tenant enforcement, schema compatibility, central entitlement resolver. Build platform P09 authentication/security and P15 entitlement foundation before dependent pages. Gate each.

## Phase 2 — platform owner core
P01 overview → P02 invitation → P03 lifecycle/details → P04 pricing → P05 per-restaurant overrides → P06 subscriptions and trials → P07 menu templates/scoped edit. Every page gets test/fix/retest before the next; minimal approved shared consumer integration during P05/P15. Verify separate tenant unaffected.

## Phase 3 — billing and operations
P08 platform billing/finance → P16 AutoPay (sandbox only) → P10 notifications/support → P11 reports/audit → P12 usage → P13 system/maintenance → P14 scoped data operations. Each page gate mandatory. Separate platform subscription money from merchant food sales. No actual debit or external message.

## Phase 4 — verify all protected surfaces
Run regression on marketing, guest QR/manual/takeaway, owner, manager, waiter, cashier, kitchen KOT/KDS, data, plan permissions, payment simulation and actual prints where possible. Module files serve as baseline contracts. Missing operations can be labeled BLOCKED or future; do not rebuild restaurant apps just because a file is in this pack. Fix regressions introduced by current work and explicitly authorized integration. Product-wide changes that exceed current scope require direction.

## Phase 5 — final acceptance
Complete full QA matrix in docs/06-TESTING.md, resolve all in-scope defects, prove 100 synthetic tenant rehearsal if local resources permit, record limits, verify backups/restoration, final builds and release report. No real deployments, changes to logged-in Cloudflare or customer data. Production credentials, merchant approval, DNS and deployment are separate owner decisions.

## Future phases — proposals only
Restaurant type presets, plan enhancement recommendations, Event & Banquet Booking, and any unapproved optional integrations require explicit scope approval first. No building them to fill perceived gaps.
