# M05 — Takeaway and pickup

**Scope status:** REGRESSION. Read AGENTS.md and docs/00-SCOPE.md. For regression modules preserve and verify; do not rebuild; for proposals/future do not implement until approved.

## Requirements
Dedicated pickup link/cart, order number, pending counter confirmation; only owner/manager/cashier can confirm after counter payment or presenting number. Number-only confirmation does not mark paid. Kitchen receives accepted tickets only. Pickup ready and handoff; no delivery, dispatch, rider or delivery fees.

## Dependencies / contracts
M12, M19, M21, M24, P05.

## Acceptance gate
Create pending pickup; kitchen cannot see until authorized confirmation; number-only remains unpaid; wrong-role denial; payment and handoff recorded once.

Record actual test commands, fixes, rerun results and evidence in docs/10-IMPLEMENTATION-LOG.md.
