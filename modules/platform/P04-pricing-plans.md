# P04 — Pricing & Plans (global definitions, not tenant assignment)

**Scope status:** CURRENT PLATFORM OWNER IMPLEMENTATION OR VERIFY EXISTING. Read AGENTS.md, docs/00-SCOPE.md, docs/06-TESTING.md. Do not create a duplicate page if existing. Read only current module and dependency contract.
- Exactly Starter, Growth, Pro; enable/disable approved catalog features per plan, set prices for supported durations (monthly/annual and existing 1/3/6 month options where product supports them), limits, and display descriptions. Use INR paise. Discussed Starter annual target ₹9,000 is not authorization to overwrite existing live rates; review/import existing configured prices, owner confirms final numbers. Do not invent Growth/Pro prices. Draft/preview/save with audit, validation and clear affected restaurant count; price revisions versioned, prospective unless authorized, existing paid periods retain contracted price. Public pricing reads published configuration; never hardcode independent pricing.
- Gate: save and readback all three plan definitions; publication reflects public pricing and entitlements; existing paid price unchanged; invalid prices/limits rejected; no fourth plan.

Record actual test commands, fixes and PASS/BLOCKED in docs/10-IMPLEMENTATION-LOG.md.
