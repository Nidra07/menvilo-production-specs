# Plans, subscriptions and feature availability

Exactly three definitions: Starter, Growth, Pro. Inherit eligible lower-tier features unless explicitly configured otherwise. Global Pricing & Plans sets price, duration, feature catalog and quota; restaurant assignment is separate. Current suggested monthly market prices ₹999/₹1,499/₹1,999 are not final approved prices. Never hardcode a price or change an existing paid contract. Do not promise annual terms until defined.

| Module | Starter | Growth | Pro |
|---|---|---|---|
| Daily service | Full | Full | Full |
| Floors | 1 | Multiple as configured | Multiple as configured |
| QR, manual orders, support, KOT/KDS | Yes | Yes | Yes |
| Customer receipt | Screen/print | Screen/print + email | Screen/print + email + WhatsApp |
| Inventory | No full module; manual sold-out | Full at one location | Multiple locations |
| Audit visibility | Aggregate cancellations; secure audit stored | Staff-wise detail | Multi-outlet detail |
| Owner summary | Daily/weekly/monthly | Same + detail | Same + consolidated automation |
| CRM/loyalty | No premium CRM | Basic | Advanced as approved |
| GPS Guard | No | No | Yes |
| Photo-menu OCR | No | No | Yes, editable draft |
| Multi-kitchen/outlet | No | No | Yes within quota |

Basic role security, correct order/bill records, payments at counter, data exports and subscription management are not premium-only. Owner sees only applicable plan sections; role and plan enforcement must also happen on API, workers, jobs and realtime updates.

Per restaurant: resolved entitlement = valid access/subscription AND included feature (plan, active approved add-on or trial) AND no manual OFF override AND dependencies and role checks. Plan defaults ON; manual OFF can be restored only while entitled. No higher-tier grant via standard toggle; explicit approved add-on/trial required. OFF hides UI and blocks direct API without deleting data. QR/public order independently disable; authorized staff Create Order remains. Upgrade and downgrade do not erase past data; opt-outs remain until restored. Preview dependencies.

Seven-day trial: show terms/price/expiry upfront; day 7 send/request consent and free CSV + printable report; day 8 disable only expired trial entitlements absent accepted purchase; no surprise charge even with base AutoPay. Trial data remains exportable. Scheduled expiry idempotent; server checks time even if scheduler fails.

Current proposed progressive enhancement matrix is in [reference/PLAN-FEATURE-MATRIX-PROPOSAL.md](../reference/PLAN-FEATURE-MATRIX-PROPOSAL.md). It is a review document, not a mandate to implement every recommended option.
