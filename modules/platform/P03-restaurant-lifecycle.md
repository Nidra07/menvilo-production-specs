# P03 — Restaurant List, Details and Lifecycle

**Scope status:** CURRENT PLATFORM OWNER IMPLEMENTATION OR VERIFY EXISTING. Read AGENTS.md, docs/00-SCOPE.md, docs/06-TESTING.md. Do not create a duplicate page if existing. Read only current module and dependency contract.
- Search by name, ID, slug, owner; filters for status, plan, subscription state, expiry and dates. Detail page: identity, owner contact, registration date, legal identifiers if supplied, opening status/hours, outlet/area/table/QR and staff counts by role, order totals, current plan and subscription, usage, notifications, support, history and feature-control links. Display only necessary operational data. Activate/suspend/reactivate; access toggle separately from expiry; require reason for restriction. Preview effect; preserve historical bills, menus, prior events and QR identity. Handle active orders safely (finish/handoff according to policy; no silent loss). No destructive data deletion from ordinary status buttons.
- Gate: search/filter and real detail counts, suspend/reactivate and server enforcement, correct existing QR identities and historical access, cross-tenant rejection.

Record actual test commands, fixes and PASS/BLOCKED in docs/10-IMPLEMENTATION-LOG.md.
