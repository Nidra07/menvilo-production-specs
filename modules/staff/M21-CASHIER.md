# M21 — Cashier dashboard and POS

**Scope status:** REGRESSION. Read AGENTS.md and docs/00-SCOPE.md. For regression modules preserve and verify; do not rebuild; for proposals/future do not implement until approved.

## Requirements
Counter/manual orders and open tabs, optional table, confirm pickup number/payment, settle tender after authorized cash/UPI verification, receipt/print; protect reprints, discounts/void approvals. Show unpaid/partial states if implemented, never fake paid from screenshot. Use same ledger and one bill/visit. Read and close allowed orders only.

## Dependencies / contracts
M12/M16/M26/M27, M19.

## Acceptance gate
Manual dine-in and takeaway settlement, duplicate payment protected, amounts and receipt correct, wrong-role denial; no live charge.

Record actual test commands, fixes, rerun results and evidence in docs/10-IMPLEMENTATION-LOG.md.
