# M24 — Kitchen Order Tickets / KOT

**Scope status:** REGRESSION. Read AGENTS.md and docs/00-SCOPE.md. For regression modules preserve and verify; do not rebuild; for proposals/future do not implement until approved.

## Requirements
Stable unique token/round ID, table or order number, item qty and notes, kitchen station where configured; order append/cancel round event distinct and audit. Confirmed orders only. Existing browser-print KOT; test 58/80mm device profiles when available, no hardware claim without evidence. Idempotent replay and reprint label, avoid double tickets. Keep historical ticket context and existing KDS theme.

## Dependencies / contracts
M12/M23,M25.

## Acceptance gate
QR/manual/extra round yields one correct KOT each; cancellation state visible; no duplicate print request; correct tableless order reference and kitchen permissions.

Record actual test commands, fixes, rerun results and evidence in docs/10-IMPLEMENTATION-LOG.md.
