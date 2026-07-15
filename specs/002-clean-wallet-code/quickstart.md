# Quickstart: Validate Clean Wallet Code

## Constraints

- Do not edit files under `tests/`.
- Start PostgreSQL and Redis using the existing project instructions for the full suite.

## Validation

```bash
npm run build
npm run test:unit
npm test
```

Confirm that test-file hashes match the pre-implementation snapshot. Then inspect production logs:
successful operations use `log`, expected 4xx outcomes use `warn`, and 5xx outcomes use `error`.

Search for residual duplication:

```bash
rg "Number\(process\.env" src
rg "console\." src
```

The first command should find only the shared configuration helper and the second should return no
application logging calls.
