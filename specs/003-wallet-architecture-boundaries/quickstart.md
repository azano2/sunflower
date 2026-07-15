# Quickstart: Validate Wallet Architecture Boundaries

## Prerequisites

Start the existing PostgreSQL and Redis services and use the repository-local Node installation if `npm` is not on `PATH`.

```bash
export PATH="$PWD/.local/node/bin:$PWD/.local/node/lib/node_modules/corepack/shims:$PATH"
docker compose up -d
```

## Validation

```bash
npm run build
npm run format:check
npm run lint
npm run test:unit
npm run test:integration
npm run test:concurrency
npm run test:bonus
npm run test:redis-off
npm test
```

Expected: all existing and new suites pass; existing test-file hashes match the pre-refactor baseline; no Prisma or infrastructure import occurs in controller/application boundary files.
