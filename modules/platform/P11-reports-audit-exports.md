# P11 — Reports, Audit and Data Exports

**Scope status:** CURRENT PLATFORM OWNER IMPLEMENTATION OR VERIFY EXISTING. Read AGENTS.md, docs/00-SCOPE.md, docs/06-TESTING.md. Do not create a duplicate page if existing. Read only current module and dependency contract.
- Platform reports: tenant counts, plan/subscription changes, renewal/collection status, usage, platform financial summary. Date/plan/tenant filters, actual CSV reports and printable summaries; show source and period. Audit: append-only events for platform/tenant scoped administrative mutations, sensitive access and session actions (actor, action, resource, tenant, timestamp, reason, old/new redacted values, request ID). Search/filter/paginate/export; no raw secrets, passwords or unnecessary customer data. Audit backend remains active even when a restaurant's advanced reporting entitlement is OFF.
- Restaurant-facing gating integration: Starter owner gets only day-end totals (sales, order count, cancellation count) with daily/weekly/monthly summary at no extra charge; detailed who-cancelled analytics restricted to Growth/Pro; basic data export and receipts remain accessible under authorized role. Preserve security and underlying records across all tiers. Seven-day add-on report accessible without purchase. No fabricated data.
- Gate: totals match seeded source data, exported data matches authorized filters, immutable logs, masked values, distinct role views, no cross-tenant leakage or formula injection in CSV.

Record actual test commands, fixes and PASS/BLOCKED in docs/10-IMPLEMENTATION-LOG.md.
