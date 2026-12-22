# M13 — Inventory and purchasing

**Scope status:** GROWTH/PRO CONTRACT; VERIFY EXISTING. Read AGENTS.md and docs/00-SCOPE.md. For regression modules preserve and verify; do not rebuild; for proposals/future do not implement until approved.

## Requirements
Starter no inventory access; manual sold-out stays. Growth ingredient/raw materials, stock counts, inward/adjustment, movement, recipe deduction/restoration, purchases and wastage where implemented; no ghost stock, use atomic stock update and recorded adjustment reason. Pro multiple inventory locations, controlled transfer and consolidated views. Proposed vendor/expiry automation only after approval.

## Dependencies / contracts
M10, M12, M26, P15.

## Acceptance gate
Unauthorized Starter/API blocked; seeded stock movement math, concurrent last portion, void restoration per policy, ledger/audit and isolation; no unsupported automatic purchase.

Record actual test commands, fixes, rerun results and evidence in docs/10-IMPLEMENTATION-LOG.md.
