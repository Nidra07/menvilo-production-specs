# P02 — Invite Restaurant Owner / Onboarding

**Scope status:** CURRENT PLATFORM OWNER IMPLEMENTATION OR VERIFY EXISTING. Read AGENTS.md, docs/00-SCOPE.md, docs/06-TESTING.md. Do not create a duplicate page if existing. Read only current module and dependency contract.
- Create an invite using owner name, email/mobile, restaurant name, initial selected or pending plan and expiry; generate secure single-use registration code/link (copyable, expires, revoke/resend where authorized). Validate unique identifiers, slug availability, duplicate owner/tenant records and valid email/phone. Track pending/accepted/expired/revoked, with timestamps. No public uncontrolled registration bypass. Existing restaurant owner uses existing onboarding/login, receives correct entitlements on activation. Support restaurant name, address, owner/contact, optional GST/FSSAI details, and initial outlet. Mark listed separately from active; avoid automatic production activation without required review. No plain password storage.
- Gate: invite lifecycle, expired/reused/invalid code rejection, duplicate handling, login+tenant isolation, initial template and entitlements, no actual outbound communication in local.

Record actual test commands, fixes and PASS/BLOCKED in docs/10-IMPLEMENTATION-LOG.md.
