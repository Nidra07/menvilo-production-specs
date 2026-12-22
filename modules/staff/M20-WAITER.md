# M20 — Waiter dashboard

**Scope status:** REGRESSION. Read AGENTS.md and docs/00-SCOPE.md. For regression modules preserve and verify; do not rebuild; for proposals/future do not implement until approved.

## Requirements
Select table/create manual dine-in, optional table if configured, item/order notes, add rounds correctly, respond to call waiter/water/cutlery/bill assistance. See KOT readiness and delays, collect/mark served when authorized; notify customer of updated prep time. Cannot mark payments paid, change plan, grant own roles or fabricate kitchen ready.

## Dependencies / contracts
M06/M12, M24/M25.

## Acceptance gate
Order→round→KOT→ready→serve, table assistance acknowledgement, delay alert and updated ETA, wrong role settlement blocked.

Record actual test commands, fixes, rerun results and evidence in docs/10-IMPLEMENTATION-LOG.md.
