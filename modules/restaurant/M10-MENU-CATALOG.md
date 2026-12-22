# M10 — Menu and catalog management

**Scope status:** REGRESSION + P07 integration. Read AGENTS.md and docs/00-SCOPE.md. For regression modules preserve and verify; do not rebuild; for proposals/future do not implement until approved.

## Requirements
CRUD category/item/manual price, availability and sold out across every plan; approved portions/modifiers/combos as configured. R2 media path scoped, validate upload format/size, signed access. Pro menu photo OCR extracts editable draft categories/items/prices; owner verifies before publication. No automatic guessing/publish, no other AI unless approved. Platform default template copy to new tenant only; authorized platform editing uses same service. Never change prior order snapshots.

## Dependencies / contracts
M03, M04, P07/P15, R2.

## Acceptance gate
Create/edit/archive with valid inputs and owner/guest visibility while QR enabled; history stable; OCR correction and approval; unauthorized upload/tenant blocked.

Record actual test commands, fixes, rerun results and evidence in docs/10-IMPLEMENTATION-LOG.md.
