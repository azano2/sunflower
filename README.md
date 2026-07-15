# Player Wallet Service — Backend Assignment

## Context

You're joining a gaming platform that serves hundreds of thousands of concurrent players. Every game interaction — placing a bet, winning a prize, depositing coins — flows through the wallet service. Financial correctness is critical: the balance must always be accurate, even under heavy concurrent load.

Your task is to build the core wallet service API.

## Your Task

Build a wallet service with the following endpoints:

1. **`POST /players/:id/wallet/deposit`** — Deposit coins into a player's wallet
2. **`POST /players/:id/wallet/withdraw`** — Withdraw coins (fail if insufficient balance)
3. **`POST /players/:id/wallet/bet`** — Place a bet (debit from wallet)
4. **`POST /players/:id/wallet/win`** — Credit winnings (linked to a specific bet)
5. **`GET /players/:id/wallet/transactions`** — Retrieve paginated transaction history

### Requirements

- **Idempotency:** Every request includes an `X-Idempotency-Key` header. If the same key is sent twice, return the original result without reprocessing.
- **Concurrency Safety:** Two simultaneous requests to the same wallet must never produce an incorrect balance. For example, two concurrent bets of $100 against a $150 balance must not both succeed.
- **Balance Integrity:** The balance must never go negative.
- **Tests:** Write unit/integration tests for the core logic. Include at least one test that demonstrates your concurrency guarantee works.

## Getting Started

### Prerequisites

- Docker & Docker Compose
- Node.js >= 18

### Setup

```bash
# Start PostgreSQL and Redis
docker compose up -d

# Install dependencies
npm install

# Run database migrations and seed data
npm run db:migrate
npm run db:seed

# Start the development server
npm run dev
```

The server will start on `http://localhost:3000`.

### Verify it works

```bash
curl http://localhost:3000/health
```

### Seed Data

The database comes pre-seeded with 5 players. Each player has two wallets:

- **SC** (Social Coins) — balance: 1000.00
- **GC** (Game Coins) — balance: 1000.00

### Available Scripts

| Command              | Description                                      |
| -------------------- | ------------------------------------------------ |
| `npm run dev`        | Start dev server                                 |
| `npm test`           | Run tests                                        |
| `npm run test:watch` | Run tests in watch mode                          |
| `npm run db:migrate` | Run Prisma migrations                            |
| `npm run db:seed`    | Seed the database                                |
| `npm run db:reset`   | Reset DB (drops all data, re-migrates, re-seeds) |
| `npm run db:studio`  | Open Prisma Studio (DB browser)                  |

## Tech Stack

- **NestJS** + **TypeScript** — Web framework (modules, controllers, services, dependency injection)
- **Prisma** — ORM with PostgreSQL
- **Redis** — Available via Docker Compose (usage is optional but encouraged for bonus)
- **Jest** + **Supertest** + **@nestjs/testing** — Testing
- **class-validator** + **class-transformer** — Request validation via DTOs
- **decimal.js** — Safe decimal arithmetic (included)

## Project Structure

```
src/
├── main.ts                    # NestJS bootstrap
├── app.module.ts              # Root module (imports PrismaModule, WalletModule)
├── common/
│   └── guards/
│       └── api-key.guard.ts   # API key guard (pre-built, applied to wallet routes)
├── prisma/
│   ├── prisma.module.ts       # @Global module exporting PrismaService
│   └── prisma.service.ts      # extends PrismaClient, lifecycle hooks
├── health/
│   └── health.controller.ts   # GET /health (not protected by API key)
└── wallet/
    ├── wallet.module.ts       # WalletModule
    ├── wallet.controller.ts   # Stub endpoints (your task: implement these)
    └── dto/
        ├── deposit.dto.ts     # class-validator DTO
        ├── withdraw.dto.ts
        ├── bet.dto.ts
        ├── win.dto.ts
        └── get-transactions.dto.ts  # Query params for transaction history
```

### Key Patterns

- **Modules:** Each feature is encapsulated in a NestJS module
- **Dependency Injection:** Services are `@Injectable()` and injected via constructors
- **DTOs with class-validator:** Request validation via decorators (`@IsNumber()`, `@IsPositive()`, etc.)
- **ValidationPipe:** Registered globally in `AppModule` as `APP_PIPE`
- **Guards:** `@UseGuards()` decorator for route protection (API key guard is pre-applied)
- **Exception Filters:** Use `@Catch()` exception filters to map domain errors to HTTP responses
- **@nestjs/testing:** Tests use `Test.createTestingModule({ imports: [AppModule] })` for full integration testing

## Authentication

All wallet endpoints (everything under `/players/...`) are protected by an API key guard. You must include the following header on every wallet request:

```
X-API-Key: <your-api-key>
```

The API key is configured via the `API_KEY` environment variable (defaults to `test-api-key`). Requests without a valid key receive a `401` response:

```json
{ "error": "UNAUTHORIZED", "message": "Invalid or missing API key" }
```

The health check endpoint (`GET /health`) is **not** protected and does not require an API key.

> **Note:** The `ApiKeyGuard` is already implemented and applied at `src/common/guards/api-key.guard.ts`. You do not need to build this — it is provided as scaffolding.

## API Specification

All wallet endpoints are under `/players/:id/wallet/...`

Every mutating request must include the header:

```
X-Idempotency-Key: <unique-string>
```

### Deposit

```
POST /players/:id/wallet/deposit
Body: { "amount": 100.00, "currency": "SC" }

Success (200):
{
  "transaction": {
    "id": "clx...",
    "type": "DEPOSIT",
    "amount": "100.00",
    "status": "COMPLETED"
  },
  "balance": "1100.00"
}
```

### Withdraw

```
POST /players/:id/wallet/withdraw
Body: { "amount": 50.00, "currency": "SC" }

Success (200): Same structure as deposit, type = "WITHDRAWAL"

Error (400):
{ "error": "INSUFFICIENT_BALANCE", "message": "Wallet balance is insufficient for this withdrawal" }
```

### Bet

```
POST /players/:id/wallet/bet
Body: { "amount": 10.00, "currency": "SC", "gameId": "roulette-123" }

Success (200): Same structure, type = "BET"

Error (400): INSUFFICIENT_BALANCE
```

### Win

```
POST /players/:id/wallet/win
Body: { "amount": 25.00, "currency": "SC", "betTransactionId": "clx..." }

Success (200): Same structure, type = "WIN" (referenceId links to the bet)

Error (404): { "error": "BET_NOT_FOUND", "message": "..." }
Error (400): { "error": "BET_ALREADY_SETTLED", "message": "..." }
```

### Transaction History

```
GET /players/:id/wallet/transactions?currency=SC&page=1&limit=20

Query Parameters:
  currency (required) — Wallet currency to filter by (e.g. "SC", "GC")
  page     (optional) — Page number, default 1
  limit    (optional) — Results per page, default 20, max 100

Success (200):
{
  "transactions": [
    {
      "id": "clx...",
      "type": "DEPOSIT",
      "amount": "100",
      "status": "COMPLETED",
      "createdAt": "2026-01-15T12:00:00.000Z"
    }
  ],
  "pagination": {
    "page": 1,
    "limit": 20,
    "total": 45,
    "totalPages": 3
  }
}

Error (404): { "error": "PLAYER_NOT_FOUND", "message": "..." }
Error (400): { "error": "VALIDATION_ERROR", "message": "..." } (missing currency)
```

### Error Format

All errors follow this structure:

```json
{ "error": "ERROR_CODE", "message": "Human readable description" }
```

## Evaluation Criteria

| Area                     | What we look for                                                                              | Weight |
| ------------------------ | --------------------------------------------------------------------------------------------- | ------ |
| **Correctness**          | Transactions are atomic, balance is always consistent, edge cases are handled                 | 30%    |
| **Concurrency Handling** | Your approach to preventing race conditions and the reasoning behind your choice              | 25%    |
| **Code Quality**         | Clear NestJS structure, proper use of modules/DI/decorators, error handling, TypeScript usage | 20%    |
| **Testing**              | Meaningful tests using @nestjs/testing, especially one proving the concurrency guarantee      | 15%    |
| **Design Thinking**      | Trade-off awareness — what would you change at 10x or 100x scale?                             | 10%    |

### Must-Haves (pass/fail)

- All four endpoints work correctly
- Concurrent requests never produce incorrect balances
- Idempotency prevents duplicate processing
- Balance never goes negative

## Bonus Challenges

If you finish the core requirements early:

1. **Redis caching** — Cache wallet balances in Redis for fast reads, invalidate on writes
2. **Rollback endpoint** — `POST /players/:id/wallet/rollback/:transactionId` to reverse a transaction
3. **Rate limiting** — Limit requests per player to prevent abuse
4. **Design doc** — Write a brief document (DESIGN.md) explaining your trade-offs and what you'd change at higher scale

## Time Expectation

We expect this to take approximately **2-3 hours**. We value quality and thoughtfulness over completeness — it's better to have well-tested core endpoints than all bonuses done hastily.

## Submission

Please submit your solution as a **private GitHub repository** or a **zip file** containing the full project. Include all source code, tests, and any documentation you've written.

Do NOT include `node_modules/` in your submission.
