# JourneyOS v0.1

First-party attribution backend for Adviser Digital. Spec: `../journeyos-v0.1-build-spec.md`.

## What's here

| Path | Purpose |
|---|---|
| `public/t.js` | First-party tracker (install snippet in file header) |
| `src/app/api/collect` | Browser event ingestion (idempotent, origin-allowlisted) |
| `src/app/api/token` | Signed journey-token issuer for form decoration |
| `src/app/api/webhooks/stripe` | Signature-verified Stripe money events |
| `src/app/api/webhooks/ghl` | GHL contact webhooks → registration + identity |
| `src/app/dashboard` | Overview dashboard: KPIs, daily revenue, source split, funnel |
| `src/app/webinar` | Webinar funnel report (session comparison; attendance metrics await v0.2) |
| `src/app/crm` | Hyros-style CRM: sales + leads tables, lead-details journey drawer |
| `src/app/timeline` | Admin lead-timeline lookup (basic auth) |
| `src/app/api/reports`, `src/app/api/crm` | JSON APIs behind the screens |
| `src/lib/` | db, tokens, normalization, identity rules, Stripe processor |
| `migrations/001_init.sql` | Full schema |
| `tests/` | Golden-journey integration suite (real Postgres, 9 tests) |

## Deploy (Vercel + Neon)

1. Create Neon project → copy the **pooled** connection string.
2. `npm run migrate` with `DATABASE_URL` set (run locally once).
3. Import repo into Vercel (Pro), set env vars from `.env.example`.
4. Point `t.adviser-digital.com` (or chosen subdomain) at the Vercel project.
5. Install tag on funnel pages:
   `<script src="https://t.adviser-digital.com/t.js" async></script>`
6. Phase 2: GHL — create `aj_token` custom field, add hidden `aj_token` input to registration forms, add workflow webhook to `/api/webhooks/ghl?key=<GHL_WEBHOOK_KEY>`.
7. Phase 3: Stripe — add webhook endpoint `/api/webhooks/stripe` subscribed to `checkout.session.completed`, `payment_intent.succeeded`, `invoice.payment_succeeded`, `charge.refunded`; set signing secret.

## Test

See `tests/README.md`. `npm test` with `TEST_DATABASE_URL` pointing at a throwaway Postgres.

## Policy decisions encoded (do not change casually)

- Direct traffic never creates an acquisition touch or overwrites a source.
- Identity conflicts are logged (`identity_conflicts`), never auto-merged; the resolver returns the strongest existing match but adds no links.
- Unknown Stripe prices: money is still recorded, raw event flagged `quarantined` until mapped in `mapping_registry`.
- Refunds are cumulative-delta rows; originals are never mutated.
