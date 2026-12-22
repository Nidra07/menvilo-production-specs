# M07 — Identity, login and staff roles

**Scope status:** REGRESSION + P09 integration. Read AGENTS.md and docs/00-SCOPE.md. For regression modules preserve and verify; do not rebuild; for proposals/future do not implement until approved.

## Requirements
Owner invite/registration with approved one-time code, owner and staff sign-in separated logically, role scope derived server-side. Staff roles owner/manager/waiter/cashier/kitchen; invite/deactivate, change password and reset, session expiry/revoke, expiring revocable kitchen link where existing. Staff cannot self-grant access or access another restaurant. Optional OTP provider only approved configuration; never store plaintext credentials. Platform owner P09 separate.

## Dependencies / contracts
P02, P09, P15, shared authentication middleware.

## Acceptance gate
Valid role route loads; wrong role, stale invite, revoked link/session, cross tenant blocked; owner/password reset and staff creation persist; no secrets in logs.

Record actual test commands, fixes, rerun results and evidence in docs/10-IMPLEMENTATION-LOG.md.
