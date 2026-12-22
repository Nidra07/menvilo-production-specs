# M27 — GST and receipt contracts

**Scope status:** REGRESSION; VERIFY CONFIGURATION. Read AGENTS.md and docs/00-SCOPE.md. For regression modules preserve and verify; do not rebuild; for proposals/future do not implement until approved.

## Requirements
Use configured lawful tax profile only; preserve tax disabled/included/added where supported, per-item and CGST/SGST/IGST details only when defined. Never invent registration/tax rates. Receipt number, date, seller/outlet, line items, amount, tax, discount/payment method and paid snapshot. Print/download appropriate layout, reprint audit; distinguish full tax-report/filing from existing basic invoice. Human GST advice not implied.

## Dependencies / contracts
M09/M15/M26.

## Acceptance gate
Known price/tax fixtures, rounded paise total, tax-exempt/disabled, valid receipt access and replay, archived menu price changes no effect. No filing action.

Record actual test commands, fixes, rerun results and evidence in docs/10-IMPLEMENTATION-LOG.md.
