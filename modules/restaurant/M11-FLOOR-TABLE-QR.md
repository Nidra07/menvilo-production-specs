# M11 — Floors, seating and QR management

**Scope status:** REGRESSION + P05 integration. Read AGENTS.md and docs/00-SCOPE.md. For regression modules preserve and verify; do not rebuild; for proposals/future do not implement until approved.

## Requirements
Add/edit approved floor/area/table capacity and labels; stable table IDs and public QR links; move table between areas without regenerating identity. Starter one floor, actual area/table limit configurable; Growth multiple as defined; no forced inventory add-on. Print/download QR and availability view. QR toggle separate from table management and manual orders; no open visit loss.

## Dependencies / contracts
M03, M04, M12/P05.

## Acceptance gate
Create table/QR, change area without QR broken, limit/API enforcement, disable QR while manual order still works, no unrelated tenant data.

Record actual test commands, fixes, rerun results and evidence in docs/10-IMPLEMENTATION-LOG.md.
