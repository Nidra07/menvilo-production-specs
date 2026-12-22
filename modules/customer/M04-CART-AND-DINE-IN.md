# M04 — Cart, dine-in and rounds

**Scope status:** REGRESSION + P05 integration. Read AGENTS.md and docs/00-SCOPE.md. For regression modules preserve and verify; do not rebuild; for proposals/future do not implement until approved.

## Requirements
Quantity, variants/add-ons where configured, notes, validated pricing; submit idempotent first order, append additional rounds to same open visit/bill; preserve historical price snapshot. Customer cannot set order totals, roles, paid status or arbitrary visit IDs. Current approved auto-accept policy preserved. Show acknowledged state only after server confirmation; offline cached menu is not order delivery.

## Dependencies / contracts
M03, M12 orders, M24 KOT, M21 cashier.

## Acceptance gate
Concurrent first/extra rounds never create two open bills; forged price/menu/tenant rejected, duplicate submission returns original result; KOT and receipt match.

Record actual test commands, fixes, rerun results and evidence in docs/10-IMPLEMENTATION-LOG.md.
