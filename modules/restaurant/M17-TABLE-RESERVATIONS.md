# M17 — Table reservations / Visit Later

**Scope status:** VERIFY EXISTING; FUTURE EXPANSIONS NOT AUTHORIZED. Read AGENTS.md and docs/00-SCOPE.md. For regression modules preserve and verify; do not rebuild; for proposals/future do not implement until approved.

## Requirements
Existing basic reservation request, date/time, guest count, status, staff confirmation/seat/cancel/no-show; prevent overlapping assigned table/time holds. Respect actual configured entitlement. Proposed richer capacity/slot/deposit features not automatically authorized; do not combine with banquet planning. No lodging room bookings.

## Dependencies / contracts
M11, M12, P05/P15.

## Acceptance gate
Valid booking, capacity overlap rejection, cancellation frees reservation, wrong role denied, correct restaurant scope; no actual payment.

Record actual test commands, fixes, rerun results and evidence in docs/10-IMPLEMENTATION-LOG.md.
