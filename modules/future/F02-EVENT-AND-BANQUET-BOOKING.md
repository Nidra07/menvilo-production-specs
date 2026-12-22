# F02 — Event & Banquet Booking

**Scope status:** FUTURE PRO IDEA — awaiting feedback; DO NOT IMPLEMENT OR ADVERTISE. Read AGENTS.md and docs/00-SCOPE.md. For regression modules preserve and verify; do not rebuild; for proposals/future do not implement until approved.

## Requirements
Hotel/restaurant owner defines hall/lawn/private space, capacity, time availability and packages. Customer requests wedding/birthday/meeting/function with date/time, guests and needs. Owner confirms availability and custom quotation; customer accepts and optional authorized advance; confirmed reservation prevents time/resource overlap. Calendar tracks pending, confirmed, advance, balance, cancellation/reschedule and confirmation. Request-and-confirm before automatic booking. Restaurant merchant receives any advance; separate platform subscription. Not hotel room booking, not delivery. Seek real workflow feedback before finalizing policies/prices.

## Dependencies / contracts
If approved: booking schema/locking, P04/P05 Pro entitlement, M26 merchant verifications, customer public event page, owner calendar.

## Acceptance gate
If approved: overlapping holds, quote revision/acceptance, expiry, cancellation/refund rules, signed deposit webhook, no double booking, permissions and tenant isolation. Sandbox only.

Record actual test commands, fixes, rerun results and evidence in docs/10-IMPLEMENTATION-LOG.md.
