# M29 — Offline behavior, PWA and hardware

**Scope status:** VERIFY EXISTING; NO NEW HARDWARE IMPLEMENTATION. Read AGENTS.md and docs/00-SCOPE.md. For regression modules preserve and verify; do not rebuild; for proposals/future do not implement until approved.

## Requirements
Where existing: service worker caches public assets and menu after first online use, IndexedDB local data/queue, retry with stable idempotency keys. Always show pending vs confirmed server acknowledgement; new order cannot reach cloud kitchen offline without local hub. If offline POS is supported preserve local invoice series and sync without duplicates. Browser/thermal print configuration only tested claims; never claim native printer or offline KDS across separate devices without verification. Future local hub/printer bridge not automatically approved.

## Dependencies / contracts
M04/M21/M24/M26, testing docs.

## Acceptance gate
Cut network mid-bill, reload, reconnect where implemented; no loss/duplicate; cached menu stale label; no false server status. Browser print evidence vs actual hardware distinctly reported.

Record actual test commands, fixes, rerun results and evidence in docs/10-IMPLEMENTATION-LOG.md.
