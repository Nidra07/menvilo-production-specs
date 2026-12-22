# M03 — Public restaurant menu and QR

**Scope status:** REGRESSION + P05 integration. Read AGENTS.md and docs/00-SCOPE.md. For regression modules preserve and verify; do not rebuild; for proposals/future do not implement until approved.

## Requirements
Stable restaurant slug/table identifier links, responsive menu, searchable categories/available items, dietary labels where provided, prices, image and modifiers from approved catalog; table QR and pickup route separate. No mandatory account. Use secure scoped token, enforce active restaurant and effective feature access. QR OFF shows unavailable and stops new public orders without deleting links/data. Do not gate internal staff menu by public QR.

## Dependencies / contracts
Owner menu M10, floor M11, entitlement P05, public read-only API.

## Acceptance gate
Scan valid QR, invalid/disabled/outside-tenant token returns safe error; menu price availability reflect updates, existing QR stable; other tenant unaffected.

Record actual test commands, fixes, rerun results and evidence in docs/10-IMPLEMENTATION-LOG.md.
