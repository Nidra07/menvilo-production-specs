# F01 — Restaurant type presets

**Scope status:** PROPOSAL — DO NOT IMPLEMENT UNTIL APPROVED. Read AGENTS.md and docs/00-SCOPE.md. For regression modules preserve and verify; do not rebuild; for proposals/future do not implement until approved.

## Requirements
Six proposed onboarding types: casual dining, fine dining, café/bistro, fast food/QSR, dhaba, hotel restaurant. One codebase, defaults tailored to tables/counter/token/quick billing; plan entitlement takes precedence; owner can adapt permitted features. No stalls/tapris/ice cream/bakery, no hotel room booking. Existing restaurant migrations would require explicit confirmation.

## Dependencies / contracts
P02/P05/P15, marketing and owner settings.

## Acceptance gate
If approved: each preset produces only eligible defaults, changing type preserves data, no hidden privilege or duplicate app.

Record actual test commands, fixes, rerun results and evidence in docs/10-IMPLEMENTATION-LOG.md.
