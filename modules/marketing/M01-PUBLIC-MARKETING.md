# M01 — Public marketing site

**Scope status:** REGRESSION. Read AGENTS.md and docs/00-SCOPE.md. For regression modules preserve and verify; do not rebuild; for proposals/future do not implement until approved.

## Requirements
Home, features, pricing, plan comparison, trial/lead CTA, contact, FAQ, legal links and public visitor demo. Responsive original Menvilo frontend; real published price/limits from authorized plan service. No fake customer testimonials, fabricated claims or placeholder links; no platform owner preview. Customer menu is separate.

## Dependencies / contracts
Plan publication (P04), public read-only pricing API.

## Acceptance gate
Pricing changes display correctly; public demo excludes platform admin; CTAs/link states, responsive navigation, keyboard and no auth bypass.

Record actual test commands, fixes, rerun results and evidence in docs/10-IMPLEMENTATION-LOG.md.
