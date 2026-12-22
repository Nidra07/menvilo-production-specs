# M25 — Kitchen preparation and alerts

**Scope status:** REGRESSION + APPROVED ETA integration. Read AGENTS.md and docs/00-SCOPE.md. For regression modules preserve and verify; do not rebuild; for proposals/future do not implement until approved.

## Requirements
Kitchen sets/updates preparation ETA; one-click +5/+10/+15 minute extension updates waiter and cashier; deadline elapsed means overdue not ready. Kitchen explicitly marks Ready. Realtime event and safe reconnect/state refresh; use existing audio alerts with mute/test. Authorization and idempotent status update. Do not expose stale or duplicate alert as fresh order.

## Dependencies / contracts
M23/M24,M20/M21.

## Acceptance gate
Simulated clock, overdue alert vs ready, +5/+10/+15 extension and persistence, other role receives update, reconnect no duplicate order, wrong role cannot mark.

Record actual test commands, fixes, rerun results and evidence in docs/10-IMPLEMENTATION-LOG.md.
