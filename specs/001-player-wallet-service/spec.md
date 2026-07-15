# Feature Specification: Concurrent Player Wallet Service

**Feature Branch**: `001-player-wallet-service`

**Created**: 2026-07-15

**Status**: Implemented and validated, including all optional bonuses

**Input**: Build the wallet API defined in `README.md` with financial correctness,
idempotency, concurrency safety, tests, and separately gated bonus features.

## User Scenarios & Testing

### User Story 1 - Move Funds Safely (Priority: P1)

An authenticated game platform credits a player's wallet by deposit and debits it by withdrawal or
bet while the player always sees the exact resulting balance.

**Why this priority**: Correct money movement and prevention of overspend are pass/fail assignment
requirements.

**Independent Test**: Seed a wallet, perform each mutation, and compare the response, stored balance,
and transaction history with the mathematically expected result.

**Acceptance Scenarios**:

1. **Given** a wallet with `1000.00 SC`, **when** a `100.00 SC` deposit succeeds, **then** exactly one
   completed `DEPOSIT` exists and the returned balance is `1100.00`.
2. **Given** a wallet with `1000.00 SC`, **when** a `50.00 SC` withdrawal succeeds, **then** exactly
   one completed `WITHDRAWAL` exists and the returned balance is `950.00`.
3. **Given** a wallet with `1000.00 SC`, **when** a `10.00 SC` bet for a game succeeds, **then**
   exactly one completed `BET` exists, retains the game reference, and the balance is `990.00`.
4. **Given** a wallet with less than the requested debit, **when** a withdrawal or bet is attempted,
   **then** it returns `400 INSUFFICIENT_BALANCE` and neither balance nor history changes.
5. **Given** any valid sequence of operations, **then** the stored and returned balance never becomes
   negative and money values retain exactly two-decimal precision.

---

### User Story 2 - Retry and Race Without Duplicate Effects (Priority: P1)

The game platform safely retries uncertain requests and can issue simultaneous requests from many
instances without corrupting a wallet.

**Why this priority**: Idempotency and concurrency safety are explicit pass/fail requirements and the
main evaluation focus.

**Independent Test**: Launch simultaneous requests against one finite wallet and send concurrent
duplicates, then assert exact responses, successful-operation count, balance, and history count.

**Acceptance Scenarios**:

1. **Given** two identical mutations with one idempotency key, **when** they arrive sequentially or
   simultaneously, **then** one effect occurs and both callers receive the original result.
2. **Given** a completed request, **when** its idempotency key is reused for a different player,
   operation, currency, or body, **then** the caller receives `409 IDEMPOTENCY_KEY_CONFLICT` and no
   wallet changes.
3. **Given** `150.00` balance, **when** two `100.00` debits with different keys run concurrently,
   **then** exactly one succeeds, one returns `INSUFFICIENT_BALANCE`, the balance is `50.00`, and
   exactly one debit transaction exists.
4. **Given** many valid concurrent deposits and debits, **then** the final balance equals the opening
   balance plus successful credits minus successful debits and matches transaction history.
5. **Given** a transient internal transaction conflict, **when** safe retry capacity remains, **then**
   the request either completes once or returns a stable service error without a partial effect.

---

### User Story 3 - Settle a Bet Once (Priority: P1)

The game platform credits winnings for a specific valid bet while ensuring one bet cannot be settled
twice.

**Why this priority**: Win is one of the four required mutation endpoints and has unique relationship
and race conditions.

**Independent Test**: Create a bet, settle it, then repeat sequentially and concurrently while
checking the win reference, balance, and transaction count.

**Acceptance Scenarios**:

1. **Given** an unsettled bet belonging to the same player wallet and currency, **when** a positive
   win is submitted, **then** one `WIN` references the bet and the exact amount is credited.
2. **Given** an unknown transaction, a non-bet transaction, another player's bet, or a bet in another
   currency, **when** settlement is attempted, **then** it returns `404 BET_NOT_FOUND` with no effect.
3. **Given** an already settled bet, **when** another win is attempted with any key, **then** it
   returns `400 BET_ALREADY_SETTLED` with no second credit.
4. **Given** simultaneous wins for one bet with different keys, **then** at most one succeeds and the
   balance contains one win credit.

---

### User Story 4 - Review Transaction History (Priority: P2)

An authenticated platform retrieves stable, paginated history for one player's wallet currency.

**Why this priority**: History is required but does not itself change money.

**Independent Test**: Seed more than one page with tied timestamps, request pages and boundaries,
and compare order, metadata, and totals.

**Acceptance Scenarios**:

1. **Given** a player and required currency, **when** history is requested without page or limit,
   **then** page `1` with limit `20` and correct metadata is returned.
2. **Given** multiple transactions, **then** results are newest-first with a deterministic tie-breaker,
   contain only the requested wallet, and do not overlap across adjacent pages.
3. **Given** an explicit limit from `1` through `100`, **then** that limit is honored; values outside
   the range return `400 VALIDATION_ERROR`.
4. **Given** an unknown player, **then** history returns `404 PLAYER_NOT_FOUND`.
5. **Given** a known player without the requested currency wallet, **then** history returns
   `404 WALLET_NOT_FOUND`.

---

### User Story 5 - Receive Consistent Protected API Responses (Priority: P2)

API consumers receive the documented authentication, validation, success, and error contracts.

**Why this priority**: Predictable contracts make retry behavior safe and the service operable.

**Independent Test**: Exercise every route with valid and invalid authentication, headers, paths,
bodies, and queries and compare the complete status and response shape.

**Acceptance Scenarios**:

1. **Given** a wallet route without the configured API key, **then** it returns the documented
   `401 UNAUTHORIZED`; the health route remains public.
2. **Given** a mutation without a non-empty idempotency key, **then** it returns
   `400 IDEMPOTENCY_KEY_REQUIRED` before any effect.
3. **Given** invalid amount, currency, game reference, bet reference, page, or limit input, **then**
   it returns `400 VALIDATION_ERROR` using `{ error, message }`.
4. **Given** a successful mutation, **then** status is `200`, money is serialized as a string, and
   the response contains the documented transaction summary and resulting balance.

---

### User Story 6 - Add Optional Operational Enhancements (Priority: P3)

After the complete core passes all gates, the evaluator can inspect separately testable rollback,
cache, rate-limit, and design-document enhancements.

**Why this priority**: These are bonus challenges and must not risk core correctness within the
assignment's time expectation.

**Independent Test**: Enable and validate each bonus independently after all core checkpoints pass.

**Acceptance Scenarios**:

1. **Given** a reversible completed transaction, **when** rollback is requested, **then** a new
   compensating `ROLLBACK` entry applies the opposite effect exactly once; history is not deleted.
2. **Given** cached balance reads, **when** a core write commits, **then** subsequent reads never
   treat stale cache data as authoritative and can fall back to the durable balance.
3. **Given** a documented per-player request threshold, **when** the threshold is exceeded, **then**
   excess traffic is rejected without changing idempotent replay correctness.
4. **Given** the completed solution, **then** a concise design document explains core tradeoffs and
   likely changes at 10x and 100x scale.

### Edge Cases

- Positive amounts with more than two fractional digits, values that exceed `DECIMAL(18,2)`, `NaN`,
  infinity, zero, and negative values are rejected before mutation.
- Currency matching is case-sensitive for this assignment; a player's missing currency wallet is not
  created implicitly.
- A duplicate key for a stored deterministic domain error replays that error; authentication,
  pre-execution validation, and transient infrastructure failures are not stored as completed results.
- A duplicate request racing the original waits for its outcome within a bounded request duration; it
  does not execute a second wallet mutation.
- A database transaction that fails before commit leaves no ledger, balance, settlement, or completed
  idempotency result behind.
- A page beyond the last page returns an empty list with accurate totals; zero transactions produce
  `totalPages: 0`.
- Timestamp ties use transaction ID as the stable secondary sort key.
- A win cannot reference a withdrawal, deposit, win, rollback, another player's bet, or another
  currency wallet.
- Core rollback is out of scope. If the bonus is selected, rollback of a prior rollback is rejected,
  an original transaction can be rolled back once, and reversing a credit cannot overdraw the wallet.

## Scope Boundaries

- **In scope**: The five README endpoints, exact decimal wallet balance, immutable transaction
  history, authentication preservation, request validation, idempotency, concurrent correctness,
  error mapping, and automated tests including real concurrent requests.
- **Optional after core**: Redis balance-read caching, compensating rollback endpoint, per-player/IP
  rate limiting, and `DESIGN.md`.
- **Out of scope**: External payment rails, real-money compliance, currency conversion, wallet
  creation, transfers between players, holds/pending balances, event streaming, multi-region writes,
  sharding, and a production double-entry general ledger.

## Requirements

### Functional Requirements

- **FR-001**: The system MUST expose the five routes and request/response shapes documented in
  `README.md`.
- **FR-002**: Every wallet route MUST require the provided API key; `/health` MUST remain public.
- **FR-003**: Every mutation MUST require a non-empty `X-Idempotency-Key` no longer than 255
  characters.
- **FR-004**: An idempotency key MUST be bound to its player, operation, currency, and canonical
  validated request body.
- **FR-005**: An exact duplicate MUST replay the originally stored HTTP status and response body and
  MUST NOT create another financial effect.
- **FR-006**: Reusing a key for a non-identical request MUST return `409
IDEMPOTENCY_KEY_CONFLICT` without a financial effect.
- **FR-007**: Concurrent duplicate requests MUST resolve to one stored outcome without duplicate
  financial effects.
- **FR-008**: Each successful mutation MUST atomically persist one completed immutable transaction
  and the exact resulting wallet balance.
- **FR-009**: Deposits and wins MUST add the exact validated amount; withdrawals and bets MUST
  subtract it.
- **FR-010**: Amounts MUST be positive, have at most two fractional digits, fit the service's money
  range, and be returned as fixed-scale decimal strings.
- **FR-011**: A debit MUST fail with `400 INSUFFICIENT_BALANCE` if its complete amount is not
  available at the instant the debit is applied.
- **FR-012**: No sequential or concurrent request sequence may produce a negative wallet balance.
- **FR-013**: Concurrent mutations MUST have the same financial result as some one-at-a-time order of
  the successful operations.
- **FR-014**: A bet MUST retain its non-empty game identifier.
- **FR-015**: A win MUST reference an existing completed bet in the same player wallet and currency.
- **FR-016**: A bet MUST be settled by at most one win, including under concurrent requests.
- **FR-017**: Invalid win references MUST return `404 BET_NOT_FOUND`; repeated settlement MUST return
  `400 BET_ALREADY_SETTLED`.
- **FR-018**: Transaction history MUST require currency and support page default `1`, limit default
  `20`, and limit range `1..100`.
- **FR-019**: History MUST be filtered by player and currency and ordered newest-first by creation
  time then transaction ID.
- **FR-020**: History MUST return `page`, `limit`, `total`, and `totalPages` matching the filtered set.
- **FR-021**: Missing players MUST return `404 PLAYER_NOT_FOUND`; a known player without the
  requested wallet MUST return `404 WALLET_NOT_FOUND`.
- **FR-022**: All errors MUST use `{ "error": "CODE", "message": "Human readable description" }`.
- **FR-023**: Invalid DTO, query, header, and monetary precision input MUST return `400
VALIDATION_ERROR`, except the missing idempotency header which uses the specific code in FR-003.
- **FR-024**: The system MUST preserve the original result for deterministic executed domain
  outcomes; it MUST allow retry after authentication, pre-execution validation, or transient internal
  failures that produced no effect.
- **FR-025**: Tests MUST cover core success, domain errors, validation, authentication, idempotency,
  rollback-on-failure, settlement uniqueness, pagination, and balance reconciliation.
- **FR-026**: At least one automated test MUST issue genuinely overlapping requests against one
  finite wallet and prove the exact success count, final balance, non-negative invariant, and ledger
  count.
- **FR-027**: Bonus rollback, if selected, MUST use a new idempotent compensating transaction and
  MUST NOT delete or alter the original transaction.
- **FR-028**: Bonus cache, if selected, MUST be a derived read optimization with durable-store
  fallback and post-commit invalidation or update.
- **FR-029**: Bonus rate limiting, if selected, MUST define a measurable scope and threshold and MUST
  not prevent replay of an already completed idempotent request.
- **FR-030**: Bonus design documentation, if selected, MUST explain invariants, chosen tradeoffs,
  rejected alternatives, failure handling, and likely 10x/100x changes.

### Key Entities

- **Player**: The authenticated API subject identified by route ID; owns currency-specific wallets.
- **Wallet**: One player's balance for one currency; unique within that player and never negative.
- **Transaction**: Immutable record of one completed financial effect, including type, positive
  amount, status, references, and creation time.
- **Idempotency Record**: Identity and stored outcome of one attempted mutation, used to replay an
  exact executed result or reject conflicting reuse.

## Success Criteria

### Measurable Outcomes

- **SC-001**: All five required endpoint scenarios return the documented status and response fields,
  with exact string money values.
- **SC-002**: Across at least 20 simultaneous equal debits, the successful count is exactly the
  maximum supported by the opening balance, the balance never goes negative, and stored history
  matches those successes; the scenario passes on 10 consecutive repetitions.
- **SC-003**: Across at least 20 simultaneous identical requests, one financial transaction is
  created and every completed caller receives the same stored outcome.
- **SC-004**: Across at least 20 simultaneous win attempts on one bet, at most one win is stored and
  credited.
- **SC-005**: For every tested mutation failure injected before commit, the before/after balance and
  transaction count are identical.
- **SC-006**: Recomputing the balance from all completed transaction effects equals the stored wallet
  balance after every integration and concurrency scenario.
- **SC-007**: Adjacent history pages have stable ordering, no overlap, correct totals, and enforce the
  maximum page size.
- **SC-008**: The project build and complete automated test suite pass from the documented clean
  setup without manual data correction.
- **SC-009**: All core acceptance criteria and quality gates pass before any bonus is considered
  complete.

## Assumptions

- `SC` and `GC` are opaque seeded wallet currency codes; the service operates only on wallets that
  already exist and performs no foreign exchange.
- README's `BET_ALREADY_SETTLED` contract means one win settlement per bet, regardless of win amount.
- The supplied win amount is authoritative game-platform input and need not equal a formula based on
  bet amount.
- Idempotency keys are globally unique within this service for the assignment and retained without a
  pruning job; production retention and tenant scoping are documented scale concerns.
- The current `COMPLETED` transaction lifecycle is sufficient for core scope; pending funds and
  asynchronous settlement are not modeled.
- Offset pagination is retained because the README explicitly specifies page/limit and the assignment
  dataset is small; cursor pagination is a production-scale alternative.
- No externally mandated financial regulation or real-money custody requirement applies to the
  fictional coin assignment.
