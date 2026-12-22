# P07 — Default Menu and Restaurant Menu Management

**Scope status:** CURRENT PLATFORM OWNER IMPLEMENTATION OR VERIFY EXISTING. Read AGENTS.md, docs/00-SCOPE.md, docs/06-TESTING.md. Do not create a duplicate page if existing. Read only current module and dependency contract.
- Global reusable default-menu templates for new restaurants, categories/items/prices/availability; add/edit/remove template entries, preview and copy at onboarding. Existing menus never changed automatically when template changes. From restaurant detail, scoped menu edit/support as authorized, using existing menu service and same-screen editor where available; explicit audit and confirmation, not silent edits. Updates apply prospectively; historical order prices immutable. Respect tenant plan limits and menu photo import (Pro); no new AI features. Existing photo/R2 workflow only; signed/scoped upload and validation.
- Gate: create/edit default template, copy to new tenant without overwriting existing, edit approved tenant menu and verify guest/staff visibility where enabled, historical bill unchanged, tenant B unaffected.

Record actual test commands, fixes and PASS/BLOCKED in docs/10-IMPLEMENTATION-LOG.md.
