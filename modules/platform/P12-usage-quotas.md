# P12 — Usage & Quotas

**Scope status:** CURRENT PLATFORM OWNER IMPLEMENTATION OR VERIFY EXISTING. Read AGENTS.md, docs/00-SCOPE.md, docs/06-TESTING.md. Do not create a duplicate page if existing. Read only current module and dependency contract.
- Per-restaurant and overall usage for measured SMS/email/WhatsApp, AI/photo import if supported, storage, outlets, kitchens, inventories and other approved plan limits. Show period, actual consumed vs quota, current plan and add-on allowance, alerts and reset dates; explicitly distinguish unavailable telemetry from measured zero. Validate numeric limits; server enforcement on relevant operations; include usage counters/idempotency. If no exact provider cost available, label estimate or unknown; do not invent quotas/rates. Core bill settlement must not be blocked by exhausted optional message quota.
- Gate: threshold, quota denial and safe fallback, tenant isolation, duplicate events do not double-count, reset period and limits update, optional quota exhaustion leaves order/KOT/billing intact.

Record actual test commands, fixes and PASS/BLOCKED in docs/10-IMPLEMENTATION-LOG.md.
