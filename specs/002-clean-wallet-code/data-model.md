# Data Model: Clean Wallet Code

No persisted entity or state transition changes are permitted.

## Operational Log Record

Existing safe fields remain: event, operation, player identifier, HTTP status, outcome, duration,
retry classification, and optional transaction identifier. Credentials, request bodies, client IP,
and idempotency keys remain excluded.

## Configuration Value

A configuration value is a positive base-10 integer obtained from one named environment variable.
Missing, non-integer, zero, and negative values resolve to the caller-provided positive fallback.

## HTTP Outcome

Existing success, history, balance, and error envelopes retain their exact serialized shapes.
