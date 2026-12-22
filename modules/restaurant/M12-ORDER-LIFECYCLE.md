# M12 — Shared order lifecycle, manual entry and visits

**Scope status:** CORE APPROVED INTEGRATION FOR P05. Read AGENTS.md and docs/00-SCOPE.md. For regression modules preserve and verify; do not rebuild; for proposals/future do not implement until approved.

## Requirements
Authorized waiter/cashier/manager/owner can create manual dine-in with optional table/name/mobile and items/notes; QR independent. Validate pricing and tax on server; use independent order/visit ID without table, not fake common table. Idempotent orders and additional rounds; preserve existing order policy and same-bill identity. Order states distinguish pending/rejected/accepted/preparing/ready/served/settled/void. Explicit pickup confirmation; prevent illegal transitions, honor pending existing orders on feature switch. Use one order service, not duplicates.

## Dependencies / contracts
M04/M05, M10/M11, M19–M26, P05/P15.

## Acceptance gate
Manual orders with and without table, QR orders, simultaneous requests/rounds, kitchen and cashier flow, rejected/void, duplicate prevention, correct immutable amounts and tenant scope.

Record actual test commands, fixes, rerun results and evidence in docs/10-IMPLEMENTATION-LOG.md.
