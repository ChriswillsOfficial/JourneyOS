import type Stripe from "stripe";
import { db, markRaw } from "./db";
import { resolvePerson } from "./identity";

/**
 * Stripe event processing — spec §5.3.
 *
 * Double-count guard (one payment appears as Session + PI + Charge + maybe Invoice):
 *   - payment_intent.succeeded  → THE money row for one-off payments,
 *                                 SKIPPED when the PI belongs to an invoice (plan/subscription).
 *   - invoice.payment_succeeded → THE money row for plan installments.
 *   - checkout.session.completed→ identity only (client_reference_id / metadata token). Never money.
 *   - charge.refunded           → negative row linked to the original transaction.
 *
 * Idempotency: raw_events unique (source, event id) upstream; transactions.stripe_event_id unique here.
 */

interface Ctx {
  rawId: number;
}

async function emitEvent(
  name: string,
  occurredAt: Date,
  personId: string | null,
  props: Record<string, unknown>,
  stripeEventId: string,
  rawId: number,
  isTest: boolean
) {
  await db().query(
    `INSERT INTO events (event_id, event_name, occurred_at, source_system, person_id, properties, raw_event_ref, is_test)
     VALUES ($1,$2,$3,'stripe',$4,$5,$6,$7)
     ON CONFLICT (event_id) DO NOTHING`,
    [`stripe:${stripeEventId}`, name, occurredAt, personId, JSON.stringify(props), rawId, isTest]
  );
}

async function labelFor(kind: string, sourceId: string | null): Promise<string | null> {
  if (!sourceId) return null;
  const r = await db().query(
    `SELECT label FROM mapping_registry WHERE kind=$1 AND source_id=$2`,
    [kind, sourceId]
  );
  return r.rows[0]?.label ?? null;
}

export async function processStripeEvent(event: Stripe.Event, ctx: Ctx): Promise<void> {
  const isTest = !event.livemode;

  switch (event.type) {
    case "checkout.session.completed": {
      const cs = event.data.object as Stripe.Checkout.Session;
      // Identity ONLY — never money (money arrives via PI/invoice events).
      const token =
        cs.client_reference_id ?? (cs.metadata?.aj_token || null);
      const personId = await resolvePerson({
        journeyToken: token,
        email: cs.customer_details?.email ?? cs.customer_email,
        phone: cs.customer_details?.phone,
        stripeCustomerId: typeof cs.customer === "string" ? cs.customer : cs.customer?.id ?? null,
        isTest,
        rawEventRef: ctx.rawId,
      });
      await emitEvent(
        "checkout.started",
        new Date(event.created * 1000),
        personId,
        { checkout_session_id: cs.id, mode: cs.mode },
        event.id,
        ctx.rawId,
        isTest
      );
      break;
    }

    case "payment_intent.succeeded": {
      const pi = event.data.object as Stripe.PaymentIntent;
      // Plan/subscription payments are counted from invoice.payment_succeeded instead.
      // Stripe attaches an invoice to such PIs.
      const invoiceId = (pi as unknown as { invoice?: string | { id: string } | null }).invoice;
      if (invoiceId) return; // skip — invoice event is the money row

      const personId = await resolvePerson({
        journeyToken: pi.metadata?.aj_token ?? null,
        email: pi.receipt_email,
        stripeCustomerId: typeof pi.customer === "string" ? pi.customer : pi.customer?.id ?? null,
        isTest,
        rawEventRef: ctx.rawId,
      });

      const chargeId =
        typeof pi.latest_charge === "string" ? pi.latest_charge : pi.latest_charge?.id ?? null;

      await db().query(
        `INSERT INTO transactions
          (person_id, kind, occurred_at, amount_minor, currency,
           stripe_customer_id, stripe_payment_intent_id, stripe_charge_id,
           stripe_event_id, line_items, livemode, is_test)
         VALUES ($1,'purchase',$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
         ON CONFLICT (stripe_event_id) DO NOTHING`,
        [
          personId,
          new Date(event.created * 1000),
          pi.amount_received,
          pi.currency.toUpperCase(),
          typeof pi.customer === "string" ? pi.customer : pi.customer?.id ?? null,
          pi.id,
          chargeId,
          event.id,
          JSON.stringify(pi.metadata?.line_items ?? null),
          event.livemode,
          isTest,
        ]
      );
      await emitEvent(
        "commerce.purchase_succeeded",
        new Date(event.created * 1000),
        personId,
        { payment_intent: pi.id, amount_minor: pi.amount_received, currency: pi.currency.toUpperCase() },
        event.id,
        ctx.rawId,
        isTest
      );
      break;
    }

    case "invoice.payment_succeeded": {
      const inv = event.data.object as Stripe.Invoice;
      const personId = await resolvePerson({
        email: inv.customer_email,
        stripeCustomerId: typeof inv.customer === "string" ? inv.customer : inv.customer?.id ?? null,
        isTest,
        rawEventRef: ctx.rawId,
      });

      const priceIds = (inv.lines?.data ?? [])
        .map((l) => (l as unknown as { price?: { id?: string } }).price?.id)
        .filter(Boolean) as string[];
      const lineItems = await Promise.all(
        (inv.lines?.data ?? []).map(async (l) => {
          const priceId = (l as unknown as { price?: { id?: string } }).price?.id ?? null;
          return {
            price_id: priceId,
            product_family: await labelFor("stripe_price", priceId),
            amount_minor: l.amount,
            qty: l.quantity ?? 1,
          };
        })
      );
      // Quarantine unknown prices (spec §5.3): keep raw, flag, still record money.
      const unknown = lineItems.some((li) => li.price_id && !li.product_family);
      if (unknown) await markRaw(ctx.rawId, "quarantined", `unknown price in ${priceIds.join(",")}`);

      // First invoice of a plan = purchase; later ones = installment.
      const kind =
        (inv as unknown as { billing_reason?: string }).billing_reason === "subscription_cycle"
          ? "installment"
          : "purchase";

      const piId =
        typeof (inv as unknown as { payment_intent?: string | { id: string } }).payment_intent === "string"
          ? ((inv as unknown as { payment_intent: string }).payment_intent)
          : ((inv as unknown as { payment_intent?: { id: string } }).payment_intent?.id ?? null);

      await db().query(
        `INSERT INTO transactions
          (person_id, kind, occurred_at, amount_minor, currency,
           stripe_customer_id, stripe_payment_intent_id, stripe_invoice_id,
           stripe_event_id, line_items, livemode, is_test)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
         ON CONFLICT (stripe_event_id) DO NOTHING`,
        [
          personId,
          kind,
          new Date(event.created * 1000),
          inv.amount_paid,
          inv.currency.toUpperCase(),
          typeof inv.customer === "string" ? inv.customer : inv.customer?.id ?? null,
          piId,
          inv.id,
          event.id,
          JSON.stringify(lineItems),
          event.livemode,
          isTest,
        ]
      );
      await emitEvent(
        kind === "installment" ? "commerce.installment_paid" : "commerce.purchase_succeeded",
        new Date(event.created * 1000),
        personId,
        { invoice: inv.id, amount_minor: inv.amount_paid, currency: inv.currency.toUpperCase() },
        event.id,
        ctx.rawId,
        isTest
      );
      break;
    }

    case "charge.refunded": {
      const ch = event.data.object as Stripe.Charge;
      const refunded = ch.amount_refunded; // cumulative on the charge
      // Find the original transaction by charge or PI.
      const orig = await db().query(
        `SELECT id, person_id, amount_minor FROM transactions
         WHERE (stripe_charge_id=$1 OR stripe_payment_intent_id=$2) AND kind IN ('purchase','installment')
         ORDER BY id LIMIT 1`,
        [ch.id, typeof ch.payment_intent === "string" ? ch.payment_intent : ch.payment_intent?.id ?? null]
      );
      const original = orig.rows[0] ?? null;

      // Amount for THIS refund event = cumulative refunded minus refunds we already recorded.
      const prior = await db().query(
        `SELECT COALESCE(SUM(-amount_minor),0) AS s FROM transactions
         WHERE kind='refund' AND (stripe_charge_id=$1)`,
        [ch.id]
      );
      const thisRefund = refunded - Number(prior.rows[0].s);
      if (thisRefund <= 0) return; // nothing new (replay or out-of-order)

      await db().query(
        `INSERT INTO transactions
          (person_id, kind, occurred_at, amount_minor, currency,
           stripe_customer_id, stripe_charge_id, stripe_event_id,
           original_txn_id, livemode, is_test)
         VALUES ($1,'refund',$2,$3,$4,$5,$6,$7,$8,$9,$10)
         ON CONFLICT (stripe_event_id) DO NOTHING`,
        [
          original?.person_id ?? null,
          new Date(event.created * 1000),
          -thisRefund,
          ch.currency.toUpperCase(),
          typeof ch.customer === "string" ? ch.customer : ch.customer?.id ?? null,
          ch.id,
          event.id,
          original?.id ?? null,
          event.livemode,
          !event.livemode,
        ]
      );
      await emitEvent(
        "commerce.refund_created",
        new Date(event.created * 1000),
        original?.person_id ?? null,
        { charge: ch.id, amount_minor: -thisRefund, currency: ch.currency.toUpperCase() },
        event.id,
        ctx.rawId,
        !event.livemode
      );
      break;
    }

    default:
      // Unsubscribed types are archived in raw_events only.
      break;
  }
}
