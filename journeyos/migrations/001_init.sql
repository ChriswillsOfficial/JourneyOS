-- JourneyOS v0.1 — initial schema (spec §3)
CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS raw_events (
  id            bigserial PRIMARY KEY,
  source_system text NOT NULL,
  source_event_id text,
  payload       jsonb NOT NULL,
  headers       jsonb,
  received_at   timestamptz NOT NULL DEFAULT now(),
  status        text NOT NULL DEFAULT 'received',
  error         text,
  UNIQUE (source_system, source_event_id)
);

CREATE TABLE IF NOT EXISTS people (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  created_at      timestamptz NOT NULL DEFAULT now(),
  primary_email   text,
  primary_phone   text,
  country         text,
  is_test         boolean NOT NULL DEFAULT false
);
CREATE UNIQUE INDEX IF NOT EXISTS people_primary_email_idx
  ON people (primary_email) WHERE primary_email IS NOT NULL;

CREATE TABLE IF NOT EXISTS events (
  event_id      text PRIMARY KEY,
  event_name    text NOT NULL,
  event_version int  NOT NULL DEFAULT 1,
  occurred_at   timestamptz NOT NULL,
  received_at   timestamptz NOT NULL DEFAULT now(),
  source_system text NOT NULL,
  person_id     uuid REFERENCES people(id),
  anonymous_id  text,
  session_id    text,
  consent_state text,
  page_url      text,
  referrer_url  text,
  properties    jsonb NOT NULL DEFAULT '{}',
  raw_event_ref bigint REFERENCES raw_events(id),
  is_test       boolean NOT NULL DEFAULT false
);
CREATE INDEX IF NOT EXISTS events_person_idx ON events (person_id, occurred_at);
CREATE INDEX IF NOT EXISTS events_anon_idx   ON events (anonymous_id, occurred_at);
CREATE INDEX IF NOT EXISTS events_name_idx   ON events (event_name, occurred_at);

CREATE TABLE IF NOT EXISTS identities (
  id          bigserial PRIMARY KEY,
  person_id   uuid NOT NULL REFERENCES people(id),
  kind        text NOT NULL,
  value       text NOT NULL,
  first_seen  timestamptz NOT NULL DEFAULT now(),
  link_rule   text NOT NULL,
  link_evidence jsonb,
  UNIQUE (kind, value)
);
CREATE INDEX IF NOT EXISTS identities_person_idx ON identities (person_id);

CREATE TABLE IF NOT EXISTS identity_conflicts (
  id          bigserial PRIMARY KEY,
  created_at  timestamptz NOT NULL DEFAULT now(),
  description text NOT NULL,
  candidates  jsonb NOT NULL,        -- {email_person_id, phone_person_id, source, raw_event_ref}
  resolved    boolean NOT NULL DEFAULT false
);

CREATE TABLE IF NOT EXISTS sessions (
  session_id    text PRIMARY KEY,
  anonymous_id  text NOT NULL,
  started_at    timestamptz NOT NULL,
  landing_url   text,
  referrer_url  text,
  utm           jsonb,
  click_ids     jsonb,
  device_class  text,
  consent_state text,
  is_test       boolean NOT NULL DEFAULT false
);

CREATE TABLE IF NOT EXISTS touches (
  id            bigserial PRIMARY KEY,
  person_id     uuid REFERENCES people(id),
  anonymous_id  text,
  session_id    text REFERENCES sessions(session_id),
  occurred_at   timestamptz NOT NULL,
  touch_type    text NOT NULL,
  channel       text,
  campaign_id   text, adset_id text, ad_id text,
  campaign_name text, adset_name text, ad_name text,
  landing_url   text,
  referrer_url  text,
  click_ids     jsonb,
  utm           jsonb,
  is_test       boolean NOT NULL DEFAULT false
);
CREATE INDEX IF NOT EXISTS touches_person_idx ON touches (person_id, occurred_at);
CREATE INDEX IF NOT EXISTS touches_anon_idx   ON touches (anonymous_id, occurred_at);

CREATE TABLE IF NOT EXISTS transactions (
  id                 bigserial PRIMARY KEY,
  person_id          uuid REFERENCES people(id),
  kind               text NOT NULL,          -- purchase|installment|refund
  occurred_at        timestamptz NOT NULL,
  amount_minor       bigint NOT NULL,        -- refunds negative
  currency           text NOT NULL,
  stripe_customer_id text,
  stripe_payment_intent_id text,
  stripe_charge_id   text,
  stripe_invoice_id  text,
  stripe_event_id    text NOT NULL UNIQUE,
  original_txn_id    bigint REFERENCES transactions(id),
  line_items         jsonb,
  livemode           boolean NOT NULL,
  is_test            boolean NOT NULL DEFAULT false
);
CREATE INDEX IF NOT EXISTS transactions_person_idx ON transactions (person_id, occurred_at);
CREATE INDEX IF NOT EXISTS transactions_pi_idx ON transactions (stripe_payment_intent_id);

CREATE TABLE IF NOT EXISTS mapping_registry (
  id         bigserial PRIMARY KEY,
  kind       text NOT NULL,
  source_id  text NOT NULL,
  label      text NOT NULL,
  meta       jsonb,
  UNIQUE (kind, source_id)
);
