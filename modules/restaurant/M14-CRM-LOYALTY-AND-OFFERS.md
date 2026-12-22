# M14 — CRM, loyalty and promotions

**Scope status:** GROWTH/PRO CONTRACT; VERIFY EXISTING. Read AGENTS.md and docs/00-SCOPE.md. For regression modules preserve and verify; do not rebuild; for proposals/future do not implement until approved.

## Requirements
Minimal customer info for necessary orders across all plans. Growth customer directory/history and basic loyalty; points earn/redeem only if configured and atomic, prevent repeated redemption. Existing offers/coupon rules, valid dates/minimum, permission-controlled discounts. Pro advanced/customer segments/multi-outlet only if approved and scoped. No unsolicited promotion or unnecessary personal data; opt-in where required.

## Dependencies / contracts
M04, M26, P15.

## Acceptance gate
Opt-in, customer scope, points/discount validation, duplicated redeem protected; Starter denied premium analytics; consent and export preserve privacy.

Record actual test commands, fixes, rerun results and evidence in docs/10-IMPLEMENTATION-LOG.md.
