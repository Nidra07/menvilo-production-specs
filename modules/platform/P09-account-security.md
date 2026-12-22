# P09 — Account Security and Password Management

**Scope status:** CURRENT PLATFORM OWNER IMPLEMENTATION OR VERIFY EXISTING. Read AGENTS.md, docs/00-SCOPE.md, docs/06-TESTING.md. Do not create a duplicate page if existing. Read only current module and dependency contract.
- Platform owner private login, existing authentication, session expiry, logout/revoke, password change/reset using single-use expiring token or existing secure mechanism; no password reveal/impersonation of restaurant owner. Platform owner can initiate reset for a selected restaurant owner, force reauthentication and revoke sessions; restaurant owner can change own password via existing UI. Deactivate/reactivate owner access (separate from subscription) with reason. Authentication rate limiting and account audit; reuse existing MFA if available; require reauthentication for sensitive destructive/billing/credential actions. Never allow guest/staff roles to enter platform screens or APIs.
- Gate: successful/auth denied, expired/reused reset rejected, session revoked, tenant scoping, secrets absent from UI and logs.

Record actual test commands, fixes and PASS/BLOCKED in docs/10-IMPLEMENTATION-LOG.md.
