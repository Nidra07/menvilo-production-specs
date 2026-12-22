# M02 — Visitor demo

**Scope status:** REGRESSION. Read AGENTS.md and docs/00-SCOPE.md. For regression modules preserve and verify; do not rebuild; for proposals/future do not implement until approved.

## Requirements
Isolated synthetic restaurant demonstration of guest QR menu, kitchen, waiter/manager/cashier and owner views per existing demo; reset scoped data only. No real restaurants, secrets, charges, production account creation, platform owner access, or misleading real payment claims.

## Dependencies / contracts
Auth, seeded tenant, public marketing; local fixture-only.

## Acceptance gate
Use demo without accessing platform owner or live records; sample checkout never charges; simulated changes isolated and reset safely.

Record actual test commands, fixes, rerun results and evidence in docs/10-IMPLEMENTATION-LOG.md.
