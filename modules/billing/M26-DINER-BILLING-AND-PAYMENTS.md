# M26 — Diner billing, receipts and merchant payments

**Scope status:** REGRESSION; LIVE GATEWAY NOT AUTHORIZED. Read AGENTS.md and docs/00-SCOPE.md. For regression modules preserve and verify; do not rebuild; for proposals/future do not implement until approved.

## Requirements
One open bill per table visit; tableless order independently identified. Price/tax/discount integer paise and immutable paid snapshot, correct receipt totals, authorized counter payment cash/staff-confirmed UPI. Merchant adapters only existing approved Razorpay/Paytm/Cashfree/PhonePe or approved Google Pay bank/PSP status API; no Stripe, no false UPI success. Restaurant is seller/merchant; no platform subscription pooling. Signed verified webhook matches amount/currency/reference before paid, idempotency and immutable ledger. Test mode/presentation only where not configured. Starter print/screen, Growth email, Pro email+WhatsApp within quotas; no live messaging.

## Dependencies / contracts
M12/M21/P15,P08 platform money distinct.

## Acceptance gate
Order rounds→receipt correct, fake callback rejected, duplicate replay, failed payment stays unpaid, historic rates unchanged, wrong tenant/role fails, optional quota never blocks basic bill.

Record actual test commands, fixes, rerun results and evidence in docs/10-IMPLEMENTATION-LOG.md.
