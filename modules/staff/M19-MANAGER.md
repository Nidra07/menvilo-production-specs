# M19 — Manager dashboard

**Scope status:** REGRESSION. Read AGENTS.md and docs/00-SCOPE.md. For regression modules preserve and verify; do not rebuild; for proposals/future do not implement until approved.

## Requirements
Manager sees restaurant operations authorized by owner; manage active order exceptions, capacity/table statuses, approved pickup confirmation, delay alerts, void/discount/reprint approval and staff supervision as permitted. Cannot change global plan, platform prices, other tenant records or owner account security. Explicit reason for approvals; use manager PIN/auth where existing.

## Dependencies / contracts
M07/M12/M16,M21/P15.

## Acceptance gate
Manager confirmation and approval allowed; waiter/kitchen blocked; audit records; unauthorized platform access denied, status updates reflected.

Record actual test commands, fixes, rerun results and evidence in docs/10-IMPLEMENTATION-LOG.md.
