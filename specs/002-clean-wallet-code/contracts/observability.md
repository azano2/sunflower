# Observability Contract

| Outcome                    | Required level | Required safe context                                      |
| -------------------------- | -------------- | ---------------------------------------------------------- |
| HTTP status below 400      | `log`          | event, operation, playerId, outcome, duration, retry class |
| HTTP status 400-499        | `warn`         | same safe context                                          |
| HTTP status 500+           | `error`        | same safe context                                          |
| Optional Redis degradation | `warn`         | component event and bounded outcome only                   |

API keys, idempotency keys, authorization values, raw request bodies, and Redis URLs must not be
logged.
