# M18 — Multi-outlet operations

**Scope status:** PRO CONTRACT; VERIFY EXISTING. Read AGENTS.md and docs/00-SCOPE.md. For regression modules preserve and verify; do not rebuild; for proposals/future do not implement until approved.

## Requirements
Pro entitled multi-outlet, multiple kitchen/inventory locations and outlet-scoped records; switcher and outlet-specific settings with consolidated authorized reports. Separate store IDs; shared template/menu only as configured, preserve location overrides and historical bills. Limits controlled by platform. No automatic cross-business data sharing.

## Dependencies / contracts
M08–M16, P03/P15.

## Acceptance gate
Outlet switch scoped, branch reports reconcile, non-Pro rejected, cross-outlet mixing and stale order IDs rejected, quota honored.

Record actual test commands, fixes, rerun results and evidence in docs/10-IMPLEMENTATION-LOG.md.
