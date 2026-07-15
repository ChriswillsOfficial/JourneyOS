# JourneyOS tests

Integration tests for the spec §8 golden journeys and §9 acceptance criteria.
They run against a **real Postgres** — the DB is never mocked. The test suite
applies `migrations/001_init.sql`, seeds `mapping_registry`, and TRUNCATEs all
tables between tests, so **point `TEST_DATABASE_URL` at a throwaway database**.

## 1. Start a Postgres

Docker (recommended):

```bash
docker run --name journeyos-test-pg \
  -e POSTGRES_PASSWORD=postgres \
  -e POSTGRES_DB=journeyos_test \
  -p 5433:5432 -d postgres:16
```

Or use any local Postgres and create an empty database:

```bash
createdb journeyos_test
```

## 2. Export TEST_DATABASE_URL

```bash
export TEST_DATABASE_URL=postgres://postgres:postgres@localhost:5433/journeyos_test
```

> Use a host string containing `localhost` for local Postgres. `src/lib/db.ts`
> only disables SSL when the URL contains the literal `localhost`; a
> `127.0.0.1` URL will attempt SSL and fail against a plain local server.

## 3. Run

```bash
npm install
npm test          # = vitest run
```

The test file sets `DATABASE_URL = TEST_DATABASE_URL` and
`JOURNEY_TOKEN_SECRET = "test-secret"` before importing any `src/` module
(dynamic imports in `beforeAll`), so no other env is needed.

## What is covered

| Test | Spec reference |
|---|---|
| Token registration links person + back-fills anonymous touch | Golden 2/3, §6 rule 1 |
| `payment_intent.succeeded` → one transaction, right amount/person | Golden 2, §5.3 |
| Same Stripe event replayed (raw dedupe + double processing) → totals unchanged | Acceptance #2 |
| PI with `invoice` set skipped; `invoice.payment_succeeded` is the money row | §5.3 double-count guard |
| `checkout.session.completed` = identity only, never money | §5.3 |
| `subscription_create` + `subscription_cycle` → purchase + installment, sum correct | Golden 4 |
| Partial refund linked to original; replay no-op; second refund = delta only | Golden 5 |
| Email→A + phone→B → conflict logged, nobody merged, no cross-links | Golden 7, §6 rules 3/4 |
| Empty utm/click ids/referrer classifies as `direct` (no touch row written) | Golden 6, doc 04 §6 |

Fixtures (`tests/fixtures/`) are minimal but structurally faithful
Stripe.Event / GHL webhook payloads; every factory accepts overrides.
