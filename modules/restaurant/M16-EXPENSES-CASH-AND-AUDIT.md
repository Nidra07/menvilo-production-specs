# M16 — Expenses, loss control and cash

**Scope status:** GROWTH/PRO CONTRACT; SECURE CORE ALL. Read AGENTS.md and docs/00-SCOPE.md. For regression modules preserve and verify; do not rebuild; for proposals/future do not implement until approved.

## Requirements
Role-authorized void, cancellation, discount or reprint requires reason and protected approval (existing Manager PIN where applicable). Store immutable actor/action/time/amount/order and redacted old/new data across plans. Starter owner sees aggregate cancellations not who-cancelled analysis; Growth detailed report, expenses and cash reconciliation, Pro consolidated if approved. Do not auto-accuse staff of theft. Preserve settlement and historical ledger.

## Dependencies / contracts
M19, M21, M26, M15.

## Acceptance gate
Invalid PIN/role denied; valid action audit persists, original invoice not silently altered; cash/expense math, Growth detail vs Starter aggregates, report scope.

Record actual test commands, fixes, rerun results and evidence in docs/10-IMPLEMENTATION-LOG.md.
