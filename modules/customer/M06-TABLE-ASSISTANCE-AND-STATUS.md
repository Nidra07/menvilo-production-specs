# M06 — Table Assistance and guest status

**Scope status:** REGRESSION. Read AGENTS.md and docs/00-SCOPE.md. For regression modules preserve and verify; do not rebuild; for proposals/future do not implement until approved.

## Requirements
All plans: Call Waiter, Need Water, Extra Cutlery, Request Bill; scoped table/visit identity, dedupe/throttle, acknowledgement and resolution. Show order progress and updated ETA, not kitchen prices or internal staff identity. Pro GPS Guard only if configured, server validates location request appropriately and clearly explains unavailable/denied; no location retained unnecessarily. Receipt access via existing scoped capability.

## Dependencies / contracts
M03/M04, M20 waiter, M25 kitchen, M26 receipt, P05.

## Acceptance gate
Requests reach correct restaurant/table, resolve once, no cross tenant, wrong/expired visit denied, lag not falsely shown as ready.

Record actual test commands, fixes, rerun results and evidence in docs/10-IMPLEMENTATION-LOG.md.
