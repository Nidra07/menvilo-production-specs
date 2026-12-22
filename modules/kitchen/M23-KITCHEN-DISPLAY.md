# M23 — Kitchen Display System (KDS)

**Scope status:** REGRESSION. Read AGENTS.md and docs/00-SCOPE.md. For regression modules preserve and verify; do not rebuild; for proposals/future do not implement until approved.

## Requirements
Dedicated readable dark KDS for kitchen; new/preparing/ready/served/handoff boards, large token numbers, order age and colored delays, station filters when entitled. No prices or customer payment details. Authorized scoped kitchen sign-in or existing expiring link. Reconnect refetch; audio alert if device supports. Pro multi-kitchen routing only where entitled and validated.

## Dependencies / contracts
M24 and M25, M07/P15.

## Acceptance gate
Accepted orders display and no pending unconfirmed pickup; large readable cards, responsive screen, realtime/reconnect correct, role access and no leaked prices.

Record actual test commands, fixes, rerun results and evidence in docs/10-IMPLEMENTATION-LOG.md.
