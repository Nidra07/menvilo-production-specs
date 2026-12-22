# M28 — Notifications, events and live order updates

**Scope status:** REGRESSION + P10/P12 integration. Read AGENTS.md and docs/00-SCOPE.md. For regression modules preserve and verify; do not rebuild; for proposals/future do not implement until approved.

## Requirements
In-app order/KOT/assistance and operational alerts; owner daily/weekly/monthly summaries per plan, customer delivery channels gated separately. Use existing messaging provider only, scoped queue/events, retries/idempotency and measured quotas. WhatsApp/SMS/email via approved provider and opt-in where needed. Real-time channel scoped by tenant/outlet/role; after reconnect refetch latest state, no high-frequency blind polling if existing push works.

## Dependencies / contracts
M06/M23/M25/P10/P12; existing Workers/Durable Objects/Queues.

## Acceptance gate
No tenant cross-subscribe, duplicate alerts suppressed, delayed jobs retry safely, no live sends, message limit falls back to print/screen.

Record actual test commands, fixes, rerun results and evidence in docs/10-IMPLEMENTATION-LOG.md.
