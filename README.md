# Menvilo

Multi-tenant restaurant management and QR ordering platform, with guest ordering, restaurant operations and a platform-owner portal.

## Technology stack

- React 18, React Router 7, Vite 8 and CSS
- Node.js 24 (recommended, matching CI), JavaScript ES modules
- SQLite via built-in `node:sqlite`, SQL migrations and WAL for file-backed databases
- Vitest integration tests and GitHub Actions CI

## Local setup

Install Node.js 24 and npm, then run:

```sh
git clone https://github.com/Nidra07/menvilo-production-specs.git
cd menvilo-production-specs
npm ci
npm run dev
```

Open http://localhost:3000. The development server integrates the API. The database is initialized automatically; a synthetic demo restaurant is seeded by default. On initial bootstrap, if no platform password is supplied, check the local `data/dev-bootstrap.txt` file. Never publish this file or its credentials.

## Application routes

| Route | Purpose |
| --- | --- |
| / | Public landing page |
| /demo | Visitor demo |
| /login | Restaurant staff login |
| /platform/login | Platform owner login |
| /platform/ | Platform management |
| /app/ | Restaurant operations |
| /kds | Authenticated kitchen display |
| /r/:slug | Restaurant guest entry |
| /r/:slug/t/:token | Table QR menu |
| /receipt/:token | Receipt |
| /invite/:code | Invitation acceptance |

The code includes guest ordering, staff workflows, restaurant management, plan entitlements, subscription administration, billing and audit functionality. Route presence does not certify complete end-to-end functionality. AutoPay is sandbox-oriented; live payment and external messaging integrations require separate configuration and validation.

## Environment configuration

Use `.env.example` as a reference. Supply values through the process environment; do not assume that the standalone Node server automatically loads a .env file. Never commit secrets.

| Variable | Purpose / example |
| --- | --- |
| PORT | Standalone server port (8787) |
| HOST | Bind address (127.0.0.1 for local use) |
| TRUST_PROXY | 1 only behind a trusted reverse proxy |
| MENVILO_DB_PATH | SQLite path (./data/menvilo.sqlite) |
| AUTOPAY_PROVIDER | cashfree-sandbox |
| AUTOPAY_WEBHOOK_SECRET | Webhook verification secret |
| MENVILO_VISIT_SECRET | Random analytics hash salt |
| MENVILO_SEED_PLATFORM_EMAIL | Initial platform owner email |
| MENVILO_SEED_PLATFORM_PASSWORD | Initial platform owner password |
| MENVILO_DISABLE_DEMO | Set to 1 to disable synthetic demo seeding |

## Build and run

```sh
npm run build
HOST=127.0.0.1 PORT=8787 npm start
```

Open http://127.0.0.1:8787. The standalone Node server serves the built frontend and API.

For deployment, use a Node.js host with persistent writable storage for SQLite, HTTPS, protected secrets, backups and a tested restore procedure. A static-only host is insufficient for the current backend. Disable demo seeding before production initialization. Do not enable live payments until provider integration and webhook verification have been validated.

## Testing

```sh
npm test
npm run check
npm audit --audit-level=high
```

GitHub Actions runs dependency installation, tests, build and dependency audit on main pushes and pull requests. See the Actions tab for actual results. Authenticated browser testing, production readiness and load capacity are not certified by this README.

## Repository structure

| Path | Purpose |
| --- | --- |
| src/ | React frontend |
| workers/api/src/ | Node API and business logic |
| workers/api/migrations/ | SQLite schema migrations |
| packages/feature-catalog/ | Plans and feature definitions |
| tests/ | API integration tests |
| .github/workflows/ci.yml | Continuous integration |
| .env.example | Environment configuration reference |

