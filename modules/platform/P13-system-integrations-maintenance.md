# P13 — System Health, Integrations and Maintenance

**Scope status:** CURRENT PLATFORM OWNER IMPLEMENTATION OR VERIFY EXISTING. Read AGENTS.md, docs/00-SCOPE.md, docs/06-TESTING.md. Do not create a duplicate page if existing. Read only current module and dependency contract.
- View real status of API/database/bucket/queue/realtime and configured messaging/payment connections; last checked, error redaction, available logs/usage references. Never display fabricated uptime. Integration configuration uses secure backend secret storage/reference, masked output and test-mode validation; no automatic new accounts or charges. Maintenance/service notice controls with target, planned time, reason and status; use existing system announcement mechanism; never disrupt ongoing restaurant transactions by default. For incidents, show actual impacted modules/restaurant where measurable. No unscoped service-disable switch or automatic downtime behavior invented.
- Gate: simulated healthy/degraded and provider failure, masked secrets, maintenance notice targeted, normal ordering unaffected, no live account changes.

Record actual test commands, fixes and PASS/BLOCKED in docs/10-IMPLEMENTATION-LOG.md.
