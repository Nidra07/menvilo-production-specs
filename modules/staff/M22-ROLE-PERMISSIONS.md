# M22 — Role access contract

**Scope status:** MANDATORY SHARED SAFEGUARD. Read AGENTS.md and docs/00-SCOPE.md. For regression modules preserve and verify; do not rebuild; for proposals/future do not implement until approved.

## Requirements
Map Owner/Manager/Waiter/Cashier/Kitchen actions explicitly. Owner has all within permitted tenant plan; other roles minimum needed. Navigation hides denied actions but backend always authorizes. Session identity is derived server-side; no role injection/tenant header trust. Platform Owner separate. On role deactivation/revocation or plan OFF deny stale session actions immediately.

## Dependencies / contracts
M07/P09/P15/security docs.

## Acceptance gate
Matrix of six roles against routes/mutations, direct URL/API attempts, stale token and wrong tenant; audit permission changes.

Record actual test commands, fixes, rerun results and evidence in docs/10-IMPLEMENTATION-LOG.md.
