/**
 * JourneyOS v0.1 — golden-journey integration tests (spec §8 golden journeys,
 * §9 acceptance criteria). Runs against a REAL Postgres (TEST_DATABASE_URL);
 * the database is never mocked.
 *
 * Env is set BEFORE any src module loads, so all src imports are dynamic and
 * happen inside beforeAll.
 */
import { describe, it, expect, beforeAll, beforeEach, afterAll } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import type Stripe from "stripe";
import {
  checkoutSessionCompleted,
  paymentIntentSucceeded,
  invoicePaymentSucceeded,
  chargeRefunded,
} from "./fixtures/stripe";
import { ghlContactCreate } from "./fixtures/ghl";

let dbm: typeof import("../src/lib/db");
let tokenm: typeof import("../src/lib/token");
let identitym: typeof import("../src/lib/identity");
let stripem: typeof import("../src/lib/stripe-processor");
let normalizem: typeof import("../src/lib/normalize");

const q = (text: string, params?: unknown[]) => dbm.db().query(text, params);

/** Webhook-route equivalent: raw inbox first (idempotent), then process. */
async function ingestStripe(event: Stripe.Event): Promise<number | null> {
  const rawId = await dbm.insertRaw("stripe", event.id, event);
  if (rawId === null) return null; // duplicate → idempotent stop (spec §5.3)
  await stripem.processStripeEvent(event, { rawId });
  return rawId;
}

async function seedMappings() {
  await q(
    `INSERT INTO mapping_registry (kind, source_id, label) VALUES
       ('stripe_price', 'price_vip_17',   '$17 VIP'),
       ('stripe_price', 'price_bump_9',   'Order bump'),
       ('stripe_price', 'price_497_plan', '$497 two-pay')
     ON CONFLICT (kind, source_id) DO NOTHING`
  );
}

beforeAll(async () => {
  const url = process.env.TEST_DATABASE_URL;
  if (!url) {
    throw new Error("TEST_DATABASE_URL is not set — see tests/README.md");
  }
  // MUST happen before any src module is imported (db pool + token secret).
  process.env.DATABASE_URL = url;
  process.env.JOURNEY_TOKEN_SECRET = "test-secret";

  dbm = await import("../src/lib/db");
  tokenm = await import("../src/lib/token");
  identitym = await import("../src/lib/identity");
  stripem = await import("../src/lib/stripe-processor");
  normalizem = await import("../src/lib/normalize");

  const migration = readFileSync(
    path.resolve(process.cwd(), "migrations", "001_init.sql"),
    "utf8"
  );
  await q(migration);
  await seedMappings();
});

afterAll(async () => {
  if (dbm) await dbm.db().end();
});

beforeEach(async () => {
  await q(
    `TRUNCATE raw_events, events, identities, identity_conflicts,
             touches, sessions, transactions, mapping_registry, people
     RESTART IDENTITY CASCADE`
  );
  await seedMappings(); // re-seed: price map must exist for every test
});

// ---------------------------------------------------------------------------

const ANON = "anon_1111111111";
const SESS = "sess_1111111111";

/** What /api/collect would have written for a google-paid landing (golden 2). */
async function insertAnonSessionAndTouch() {
  await q(
    `INSERT INTO sessions (session_id, anonymous_id, started_at, landing_url, utm, click_ids, is_test)
     VALUES ($1, $2, now(), $3, $4, $5, true)`,
    [
      SESS,
      ANON,
      "https://go.example.com/webinar?gclid=test123&utm_source=google&utm_medium=cpc",
      JSON.stringify({ source: "google", medium: "cpc" }),
      JSON.stringify({ gclid: "test123" }),
    ]
  );
  await q(
    `INSERT INTO touches (anonymous_id, session_id, occurred_at, touch_type, channel, landing_url, click_ids, utm, is_test)
     VALUES ($1, $2, now(), 'paid_click', 'google', $3, $4, $5, true)`,
    [
      ANON,
      SESS,
      "https://go.example.com/webinar",
      JSON.stringify({ gclid: "test123" }),
      JSON.stringify({ source: "google", medium: "cpc" }),
    ]
  );
}

describe("golden journeys (spec §8) + acceptance criteria (spec §9)", () => {
  // (a) golden 2/3 — registration with journey token joins the anonymous journey
  it("token registration links person to prior anonymous session and back-fills the touch", async () => {
    await insertAnonSessionAndTouch();

    const token = tokenm.signJourneyToken(ANON, SESS);
    const body = ghlContactCreate({
      email: "Lead@Example.com", // un-normalized on purpose
      phone: "+15557778888",
      token,
    });
    const contact = body.contact;
    const tokenField = contact.customFields.find((f) => f.key === "aj_token");
    expect(tokenField?.value).toBe(token);

    const personId = await identitym.resolvePerson({
      journeyToken: tokenField!.value,
      email: contact.email,
      phone: contact.phone,
      ghlContactId: contact.id,
      isTest: true,
    });
    expect(personId).toBeTruthy();

    // person created with normalized email
    const people = await q(`SELECT id, primary_email FROM people`);
    expect(people.rowCount).toBe(1);
    expect(people.rows[0].id).toBe(personId);
    expect(people.rows[0].primary_email).toBe("lead@example.com");

    // anonymous_id linked via the journey-token rule (spec §6 rule 1)
    const anonLink = await q(
      `SELECT person_id, link_rule FROM identities WHERE kind='anonymous_id' AND value=$1`,
      [ANON]
    );
    expect(anonLink.rowCount).toBe(1);
    expect(anonLink.rows[0].person_id).toBe(personId);
    expect(anonLink.rows[0].link_rule).toBe("journey_token");

    // prior anonymous touch back-filled with person_id
    const touch = await q(`SELECT person_id, touch_type, channel FROM touches WHERE anonymous_id=$1`, [ANON]);
    expect(touch.rowCount).toBe(1);
    expect(touch.rows[0].person_id).toBe(personId);
    expect(touch.rows[0].touch_type).toBe("paid_click");
    expect(touch.rows[0].channel).toBe("google");
  });

  // (b) purchase — one money row, matched to the person via prior stripe customer link
  it("payment_intent.succeeded creates exactly one transaction with correct amount/currency/person", async () => {
    const personId = await identitym.resolvePerson({
      email: "buyer@example.com",
      stripeCustomerId: "cus_TEST1",
      isTest: true,
    });
    expect(personId).toBeTruthy();

    const ev = paymentIntentSucceeded({
      amount: 1700,
      currency: "usd",
      customer: "cus_TEST1",
      receiptEmail: "buyer@example.com",
    });
    await ingestStripe(ev);

    const tx = await q(`SELECT * FROM transactions`);
    expect(tx.rowCount).toBe(1);
    const row = tx.rows[0];
    expect(row.kind).toBe("purchase");
    expect(Number(row.amount_minor)).toBe(1700);
    expect(row.currency).toBe("USD");
    expect(row.person_id).toBe(personId);
    expect(row.stripe_customer_id).toBe("cus_TEST1");
    expect(row.stripe_event_id).toBe(ev.id);
    expect(row.livemode).toBe(false);
    expect(row.is_test).toBe(true); // livemode:false → is_test (spec §5.3)
  });

  // (c) IDEMPOTENCY — acceptance criterion #2: zero duplicate money under replay
  it("replaying the same Stripe event (raw dedupe AND double processing) changes no totals", async () => {
    const ev = paymentIntentSucceeded({
      amount: 1700,
      customer: "cus_TEST1",
      receiptEmail: "buyer@example.com",
    });

    const rawId = await ingestStripe(ev);
    expect(rawId).not.toBeNull();

    // Replay path 1: raw inbox dedupe (webhook redelivery)
    const dup = await dbm.insertRaw("stripe", ev.id, ev);
    expect(dup).toBeNull();

    // Replay path 2: processor invoked again anyway (e.g. manual reprocess from raw_events)
    await stripem.processStripeEvent(ev, { rawId: rawId! });
    await stripem.processStripeEvent(ev, { rawId: rawId! });

    const tx = await q(
      `SELECT count(*)::int AS n, COALESCE(sum(amount_minor),0)::bigint AS total FROM transactions`
    );
    expect(tx.rows[0].n).toBe(1);
    expect(Number(tx.rows[0].total)).toBe(1700);

    const evts = await q(
      `SELECT count(*)::int AS n FROM events WHERE event_name='commerce.purchase_succeeded'`
    );
    expect(evts.rows[0].n).toBe(1);
  });

  // (d) double-count guard — invoice-backed PI is skipped; invoice event is the money row
  it("payment_intent with invoice set creates NO transaction; the invoice event creates exactly one", async () => {
    const pi = paymentIntentSucceeded({
      id: "pi_plan_1",
      invoice: "in_plan_1",
      amount: 24850,
      customer: "cus_PLAN",
      receiptEmail: "plan@example.com",
    });
    await ingestStripe(pi);
    expect((await q(`SELECT count(*)::int AS n FROM transactions`)).rows[0].n).toBe(0);

    const inv = invoicePaymentSucceeded({
      id: "in_plan_1",
      billingReason: "subscription_create",
      amountPaid: 24850,
      customer: "cus_PLAN",
      customerEmail: "plan@example.com",
      paymentIntent: "pi_plan_1",
      lines: [{ priceId: "price_497_plan", amount: 24850 }],
    });
    await ingestStripe(inv);

    const tx = await q(`SELECT * FROM transactions`);
    expect(tx.rowCount).toBe(1);
    expect(tx.rows[0].kind).toBe("purchase");
    expect(tx.rows[0].stripe_invoice_id).toBe("in_plan_1");
    expect(tx.rows[0].stripe_payment_intent_id).toBe("pi_plan_1");
    expect(Number(tx.rows[0].amount_minor)).toBe(24850);
  });

  // extra guard: checkout.session.completed is identity-only, never money (spec §5.3)
  it("checkout.session.completed links identity via journey token but never creates money", async () => {
    await insertAnonSessionAndTouch();
    const token = tokenm.signJourneyToken(ANON, SESS);

    const ev = checkoutSessionCompleted({
      clientReferenceId: token,
      customer: "cus_CS1",
      email: "buyer@example.com",
    });
    await ingestStripe(ev);

    expect((await q(`SELECT count(*)::int AS n FROM transactions`)).rows[0].n).toBe(0);

    const link = await q(
      `SELECT person_id FROM identities WHERE kind='stripe_customer_id' AND value='cus_CS1'`
    );
    expect(link.rowCount).toBe(1);
    // the anonymous journey is joined too
    const anonLink = await q(
      `SELECT person_id FROM identities WHERE kind='anonymous_id' AND value=$1`,
      [ANON]
    );
    expect(anonLink.rows[0]?.person_id).toBe(link.rows[0].person_id);
    expect(
      (await q(`SELECT count(*)::int AS n FROM events WHERE event_name='checkout.started'`)).rows[0].n
    ).toBe(1);
  });

  // (e) golden 4 — $497 two-pay: purchase + installment, totals correct
  it("subscription_create then subscription_cycle invoices → purchase + installment summing correctly", async () => {
    const inv1 = invoicePaymentSucceeded({
      billingReason: "subscription_create",
      amountPaid: 24850,
      customer: "cus_2PAY",
      customerEmail: "twopay@example.com",
      lines: [{ priceId: "price_497_plan", amount: 24850 }],
    });
    const inv2 = invoicePaymentSucceeded({
      billingReason: "subscription_cycle",
      amountPaid: 24850,
      customer: "cus_2PAY",
      customerEmail: "twopay@example.com",
      lines: [{ priceId: "price_497_plan", amount: 24850 }],
    });
    await ingestStripe(inv1);
    await ingestStripe(inv2);

    const tx = await q(`SELECT kind, amount_minor, person_id, line_items FROM transactions ORDER BY id`);
    expect(tx.rowCount).toBe(2);
    expect(tx.rows.map((r) => r.kind)).toEqual(["purchase", "installment"]);
    expect(tx.rows.reduce((s, r) => s + Number(r.amount_minor), 0)).toBe(49700);

    // same buyer on both rows, matched via stripe customer (spec §6 rule 2)
    expect(tx.rows[0].person_id).not.toBeNull();
    expect(tx.rows[1].person_id).toBe(tx.rows[0].person_id);

    // line items resolved through mapping_registry
    expect(tx.rows[0].line_items[0].price_id).toBe("price_497_plan");
    expect(tx.rows[0].line_items[0].product_family).toBe("$497 two-pay");
    // nothing quarantined — known price
    expect(
      (await q(`SELECT count(*)::int AS n FROM raw_events WHERE status='quarantined'`)).rows[0].n
    ).toBe(0);
  });

  // (f) golden 5 — refund: linked, replay-safe, delta-only on a second refund
  it("partial refund links original; replay is a no-op; second refund records only the delta", async () => {
    const pi = paymentIntentSucceeded({
      id: "pi_ref_1",
      amount: 9700,
      customer: "cus_REF",
      receiptEmail: "refund@example.com",
      latestCharge: "ch_ref_1",
    });
    await ingestStripe(pi);
    const purchase = (await q(`SELECT id FROM transactions WHERE kind='purchase'`)).rows[0];
    expect(purchase).toBeTruthy();

    // First partial refund: cumulative amount_refunded = 2000
    const r1 = chargeRefunded({
      chargeId: "ch_ref_1",
      paymentIntent: "pi_ref_1",
      amount: 9700,
      amountRefunded: 2000,
      customer: "cus_REF",
    });
    const rawId = await ingestStripe(r1);

    let refunds = await q(`SELECT * FROM transactions WHERE kind='refund' ORDER BY id`);
    expect(refunds.rowCount).toBe(1);
    expect(Number(refunds.rows[0].amount_minor)).toBe(-2000);
    expect(Number(refunds.rows[0].original_txn_id)).toBe(Number(purchase.id));

    // Replay the SAME refund event: raw dedupe + reprocessing → no change
    expect(await dbm.insertRaw("stripe", r1.id, r1)).toBeNull();
    await stripem.processStripeEvent(r1, { rawId: rawId! });
    refunds = await q(
      `SELECT count(*)::int AS n, COALESCE(sum(amount_minor),0)::bigint AS total FROM transactions WHERE kind='refund'`
    );
    expect(refunds.rows[0].n).toBe(1);
    expect(Number(refunds.rows[0].total)).toBe(-2000);

    // Second refund event: cumulative amount_refunded = 5000 → only the 3000 delta recorded
    const r2 = chargeRefunded({
      chargeId: "ch_ref_1",
      paymentIntent: "pi_ref_1",
      amount: 9700,
      amountRefunded: 5000,
      customer: "cus_REF",
    });
    await ingestStripe(r2);

    const rows = await q(`SELECT amount_minor FROM transactions WHERE kind='refund' ORDER BY id`);
    expect(rows.rowCount).toBe(2);
    expect(rows.rows.map((r) => Number(r.amount_minor))).toEqual([-2000, -3000]);

    // Golden 5: net goes down, gross doesn't
    const totals = await q(
      `SELECT COALESCE(sum(amount_minor) FILTER (WHERE kind IN ('purchase','installment')), 0)::bigint AS gross,
              COALESCE(sum(amount_minor), 0)::bigint AS net
       FROM transactions`
    );
    expect(Number(totals.rows[0].gross)).toBe(9700);
    expect(Number(totals.rows[0].net)).toBe(4700);
  });

  // (g) golden 7 — conflicting identifiers: log, never merge
  it("email→person A + phone→person B logs an identity conflict and merges nothing", async () => {
    const a = await identitym.resolvePerson({ email: "a@x.com", isTest: true });
    const b = await identitym.resolvePerson({ phone: "+15550001111", isTest: true });
    expect(a).toBeTruthy();
    expect(b).toBeTruthy();
    expect(a).not.toBe(b);

    const identitiesBefore = (await q(`SELECT count(*)::int AS n FROM identities`)).rows[0].n;

    await identitym.resolvePerson({
      email: "a@x.com",
      phone: "+15550001111",
      isTest: true,
    });

    // conflict logged (spec §6 rule 3/4)
    const conflicts = await q(`SELECT description, candidates FROM identity_conflicts`);
    expect(conflicts.rowCount).toBe(1);
    expect(conflicts.rows[0].candidates.by_email).toBe(a);
    expect(conflicts.rows[0].candidates.by_phone).toBe(b);

    // people NOT merged: both still exist, no third person created
    expect((await q(`SELECT count(*)::int AS n FROM people`)).rows[0].n).toBe(2);

    // no cross-links added — identities table unchanged
    const identitiesAfter = (await q(`SELECT count(*)::int AS n FROM identities`)).rows[0].n;
    expect(identitiesAfter).toBe(identitiesBefore);
    expect(
      (await q(`SELECT person_id FROM identities WHERE kind='email' AND value='a@x.com'`)).rows[0]
        .person_id
    ).toBe(a);
    expect(
      (await q(`SELECT person_id FROM identities WHERE kind='phone' AND value='+15550001111'`)).rows[0]
        .person_id
    ).toBe(b);
  });

  // (h) golden 6 — direct classification: no acquisition touch, never overwrites
  it("classifyTouch with no utm/click ids/referrer returns 'direct' (collect route writes no touch for it)", () => {
    const t = normalizem.classifyTouch({}, {}, null);
    expect(t).toEqual({ touch_type: "direct", channel: "direct" });

    // sanity: a paid click id still classifies as paid regardless of empty utm
    expect(normalizem.classifyTouch({}, { gclid: "x" }, null)).toEqual({
      touch_type: "paid_click",
      channel: "google",
    });
    expect(normalizem.classifyTouch({}, { fbclid: "x" }, null)).toEqual({
      touch_type: "paid_click",
      channel: "meta",
    });
  });
});
