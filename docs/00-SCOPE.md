# Scope and decisions

## Active work
Preserve current Menvilo source, especially public marketing/customer menu, restaurant owner/staff/cashier/manager/waiter login and dashboards, kitchen KOT/KDS. Owner reports these surfaces largely complete; verify, do not assume. Finish missing Platform Owner pages and approved shared integration first. No framework rewrite or duplicate app. Existing source and routes are authoritative; the folder tree is a logical target.

## Confirmed product direction
- Restaurant software business (multi-tenant): licensed partner restaurants operate their food service; the platform sells software subscriptions, not diner food. No delivery, riders, courier dispatch, delivery marketplace sync, or Stripe. Dine-in and takeaway/pickup remain.
- Vercel for frontend; Cloudflare Workers for backend; Cloudflare D1 (SQLite, not PostgreSQL), R2 for files; existing React/Vite and JavaScript conventions. Use tooling already in the repo; no logged-in Cloudflare access or live deployments for this task.
- Exactly Starter, Growth, Pro. Platform owner controls published prices, per-plan eligibility, per-restaurant overrides and timed add-ons. Manual and optional consent-based AutoPay for platform subscriptions. Existing paid periods are not destroyed by cancelling future AutoPay.
- Manual QR-independent dine-in order creation, optional table, name and phone; no shared fake table. Table assistance in all tiers. Kitchen can extend ETA by +5/+10/+15 min with alerts. Takeaway confirmed by owner/manager/cashier at counter.
- Starter one floor and basic operations; owner summary sales, order count, cancellation count daily/weekly/monthly; underlying audit always; detailed analysis and inventory Growth; GPS Guard and photo-menu import Pro; Growth customer email bills; Pro email and WhatsApp bills; multi-outlet/inventory/kitchen Pro. Final numeric quotas and rates are configurable/unconfirmed.
- Seven-day add-on trial: day 7 free CSV/printable PDF and request explicit accept/decline; day 8 expiry absent explicit paid authorization, no charges; preserve paid base and history.
- User discussed domain-based public links, not authority to buy or modify domains or enable live merchant payments. Platform Owner must not appear in demo preview.
- UX: separate public marketing, guest menu, restaurant operations, kitchen KDS and platform admin; staff roles separate logically. Bright blue/white owner and staff workspace, dark KDS, navy/lavender Platform Owner. Reuse existing design.

## Open decisions, do not invent
- Prices: independent market recommendation ₹999 / ₹1,499 / ₹1,999 per month (not owner-approved, not a live change); map agreed feature limits and final tax treatment only after approval.
- Proposed onboarding presets: Casual Dining, Fine Dining, Café/Bistro, Fast Food/QSR, Dhaba, Hotel Restaurant. Use one codebase and configurable defaults; no stall, tapri, bakery/ice-cream business or hotel room booking in current scope. Read future/presets module for review only.
- Event & Banquet Booking is a future Pro idea awaiting feedback. Do not implement, market or charge for it now.
- No new AI beyond approved photo-menu OCR; other AI proposals not authorized. Card, UPI gateway, refund, GST, actual WhatsApp and SMS, offline/hardware behavior must be validated where implemented and legally/configuration dependent. Never claim a feature is live based only on a spec.
