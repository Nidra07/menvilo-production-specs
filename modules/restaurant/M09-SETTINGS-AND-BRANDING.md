# M09 — Restaurant settings

**Scope status:** REGRESSION. Read AGENTS.md and docs/00-SCOPE.md. For regression modules preserve and verify; do not rebuild; for proposals/future do not implement until approved.

## Requirements
Restaurant details/hours, logo/receipt and QR branding, permitted order flow, taxes and printer choices, manager PIN, plan/usage; outlet switching only entitled. Provide actual controls, validation and persistence where implemented; no fake toggles. Pro GPS Guard radius rule via existing capability. Restaurant owner data scoped. Tax configuration is owner-approved; do not hardcode taxes or offer unauthorized tax review.

## Dependencies / contracts
M07, M11, M26, P05/P15.

## Acceptance gate
Save settings and reload, verify effects on future receipts/menu not history; permission denied for staff; unimplemented field clearly unavailable.

Record actual test commands, fixes, rerun results and evidence in docs/10-IMPLEMENTATION-LOG.md.
