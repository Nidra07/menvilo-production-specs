# M15 — Restaurant reporting and exports

**Scope status:** REGRESSION. Read AGENTS.md and docs/00-SCOPE.md. For regression modules preserve and verify; do not rebuild; for proposals/future do not implement until approved.

## Requirements
Day-end total sales/orders/cancellation count; daily, weekly, monthly owner summary free. Growth detailed business and staff-wise audit report; Pro multi-outlet aggregation where entitled. Use paid/void states, timezone, tax discounts first principles; figures reconcile with source snapshots. CSV and printable reports/receipts with scoped permissions and spreadsheet injection protection. Daily summaries separate from customer email/WhatsApp bill limits.

## Dependencies / contracts
M26/M27, P06/P11/P15.

## Acceptance gate
Seed correct amounts/rows/refunds/cancellations, day boundary, exports match; Starter gets summaries not detailed reports, no data leak.

Record actual test commands, fixes, rerun results and evidence in docs/10-IMPLEMENTATION-LOG.md.
