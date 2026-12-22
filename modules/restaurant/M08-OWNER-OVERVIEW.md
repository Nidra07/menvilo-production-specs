# M08 — Restaurant owner dashboard

**Scope status:** REGRESSION. Read AGENTS.md and docs/00-SCOPE.md. For regression modules preserve and verify; do not rebuild; for proposals/future do not implement until approved.

## Requirements
Owner of tenant sees permitted operation status and role dashboards, subscription, navigation and actual metrics. Starter end-of-day sales/order/cancellation totals and daily/weekly/monthly summary no extra charge, not staff-level analytics; Growth and Pro extend reporting. Blue/white reference theme; prevent hidden premium modules from direct access. No fake KPI data.

## Dependencies / contracts
M15 reporting, P05/P15 entitlement, M07.

## Acceptance gate
Verify known totals and date/IST ranges, role scope, responsive sidebar, feature OFF hides nav and blocks API, reports/receipts still accessible where allowed.

Record actual test commands, fixes, rerun results and evidence in docs/10-IMPLEMENTATION-LOG.md.
