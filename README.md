# Menvilo — modular production specification pack

Use this pack **with the existing Menvilo source**, not as an instruction to create another application. Every Markdown file has a narrow responsibility. The source repository is authoritative for already implemented routes, file extensions and components. The pack describes wanted functionality; it does not certify completion.

Read in order:
1. [AGENTS.md](AGENTS.md) — mandatory coding and test rules.
2. [PRD](docs/01-PRD.md) and [scope and decisions](docs/00-SCOPE.md).
3. [Architecture](docs/02-ARCHITECTURE.md), [folder structure](docs/03-FOLDER-STRUCTURE.md), [data and API](docs/04-DATA-API.md).
4. [Phases](docs/05-PHASES.md), [test gates](docs/06-TESTING.md), [plan entitlements](docs/07-PLANS.md).
5. [Security, deployment and operations](docs/08-SECURITY-DEPLOYMENT.md).
6. [Module index](docs/09-MODULE-INDEX.md): read only the module(s) for the active gate and their shared dependencies.
7. [Implementation checklist](docs/10-IMPLEMENTATION-LOG.md). Record actual evidence as you work.

Platform Owner is the current implementation priority. Restaurant-facing modules are both the contract for platform feature gating and a regression baseline. Only repair them to satisfy explicitly authorized integration or if the owner separately approves that work. Planned features marked `PROPOSAL` or `FUTURE` are not approved implementation tasks.

The 16 Platform Owner modules are extracted from the reviewed Platform Owner v2 specification; the proposed plan matrix is retained as a non-authorizing reference. Each additional module is separate to minimize repeated context.
