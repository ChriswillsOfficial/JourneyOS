/**
 * Minimal, structurally faithful Stripe.Event factories for tests.
 *
 * Only the fields the processor (src/lib/stripe-processor.ts) reads are
 * guaranteed to be present; everything else Stripe would send is omitted
 * rather than faked. All events default to livemode:false (spec §5.3:
 * livemode=false → is_test=true throughout).
 *
 * Every factory takes an overrides object; `object` merges into
 * event.data.object last, `event` overrides the envelope (id/created/livemode).
 */
import type Stripe from "stripe";

let seq = 0;
const uid = (prefix: string) =>
  `${prefix}_t${(++seq).toString().padStart(4, "0")}${Math.random().toString(36).slice(2, 8)}`;

export interface EventOverrides {
  id?: string;
  created?: number; // unix seconds
  livemode?: boolean;
}

function baseEvent(
  type: string,
  object: Record<string, unknown>,
  ev: EventOverrides = {}
): Stripe.Event {
  return {
    id: ev.id ?? uid("evt"),
    object: "event",
    api_version: "2024-06-20",
    created: ev.created ?? Math.floor(Date.now() / 1000),
    livemode: ev.livemode ?? false,
    pending_webhooks: 1,
    request: { id: null, idempotency_key: null },
    type,
    data: { object },
  } as unknown as Stripe.Event;
}

/** checkout.session.completed — identity only (client_reference_id journey token), never money. */
export function checkoutSessionCompleted(
  o: {
    id?: string;
    clientReferenceId?: string | null;
    customer?: string | null;
    email?: string | null;
    phone?: string | null;
    metadata?: Record<string, string>;
    mode?: "payment" | "subscription";
    object?: Record<string, unknown>;
    event?: EventOverrides;
  } = {}
): Stripe.Event {
  const object = {
    id: o.id ?? uid("cs"),
    object: "checkout.session",
    mode: o.mode ?? "payment",
    status: "complete",
    payment_status: "paid",
    client_reference_id: o.clientReferenceId ?? null,
    customer: o.customer ?? null,
    customer_email: o.email ?? null,
    customer_details: { email: o.email ?? null, phone: o.phone ?? null },
    metadata: o.metadata ?? {},
    livemode: false,
    ...o.object,
  };
  return baseEvent("checkout.session.completed", object, o.event);
}

/**
 * payment_intent.succeeded.
 * One-off payment by default (invoice: null). Pass `invoice` to simulate a
 * plan/subscription PI — the processor MUST skip it (double-count guard).
 */
export function paymentIntentSucceeded(
  o: {
    id?: string;
    amount?: number; // minor units
    currency?: string;
    customer?: string | null;
    receiptEmail?: string | null;
    invoice?: string | null;
    latestCharge?: string | null;
    metadata?: Record<string, string>;
    object?: Record<string, unknown>;
    event?: EventOverrides;
  } = {}
): Stripe.Event {
  const amount = o.amount ?? 1700;
  const object = {
    id: o.id ?? uid("pi"),
    object: "payment_intent",
    status: "succeeded",
    amount,
    amount_received: amount,
    currency: o.currency ?? "usd",
    customer: o.customer ?? null,
    receipt_email: o.receiptEmail ?? null,
    invoice: o.invoice ?? null,
    latest_charge: o.latestCharge === undefined ? uid("ch") : o.latestCharge,
    metadata: o.metadata ?? {},
    livemode: false,
    ...o.object,
  };
  return baseEvent("payment_intent.succeeded", object, o.event);
}

export interface InvoiceLine {
  priceId: string;
  amount: number; // minor units
  quantity?: number;
}

/**
 * invoice.payment_succeeded.
 * billing_reason "subscription_create" = first plan payment (kind purchase);
 * "subscription_cycle" = later installment (kind installment).
 */
export function invoicePaymentSucceeded(
  o: {
    id?: string;
    billingReason?: "subscription_create" | "subscription_cycle" | string;
    amountPaid?: number; // minor units
    currency?: string;
    customer?: string | null;
    customerEmail?: string | null;
    paymentIntent?: string | null;
    lines?: InvoiceLine[];
    object?: Record<string, unknown>;
    event?: EventOverrides;
  } = {}
): Stripe.Event {
  const amountPaid = o.amountPaid ?? 24850;
  const lines = (o.lines ?? [{ priceId: "price_497_plan", amount: amountPaid }]).map((l) => ({
    id: uid("il"),
    object: "line_item",
    amount: l.amount,
    currency: o.currency ?? "usd",
    quantity: l.quantity ?? 1,
    price: { id: l.priceId, object: "price" },
  }));
  const object = {
    id: o.id ?? uid("in"),
    object: "invoice",
    status: "paid",
    billing_reason: o.billingReason ?? "subscription_create",
    amount_paid: amountPaid,
    currency: o.currency ?? "usd",
    customer: o.customer ?? null,
    customer_email: o.customerEmail ?? null,
    payment_intent: o.paymentIntent ?? null,
    lines: { object: "list", data: lines, has_more: false },
    livemode: false,
    ...o.object,
  };
  return baseEvent("invoice.payment_succeeded", object, o.event);
}

/**
 * charge.refunded.
 * `amountRefunded` is CUMULATIVE on the charge (Stripe semantics) — a second
 * partial refund arrives as a new event with a higher amount_refunded.
 */
export function chargeRefunded(
  o: {
    chargeId?: string;
    paymentIntent?: string | null;
    amount?: number; // original charge amount, minor units
    amountRefunded?: number; // cumulative refunded, minor units
    currency?: string;
    customer?: string | null;
    object?: Record<string, unknown>;
    event?: EventOverrides;
  } = {}
): Stripe.Event {
  const amount = o.amount ?? 9700;
  const amountRefunded = o.amountRefunded ?? amount;
  const object = {
    id: o.chargeId ?? uid("ch"),
    object: "charge",
    status: "succeeded",
    amount,
    amount_refunded: amountRefunded,
    refunded: amountRefunded >= amount,
    payment_intent: o.paymentIntent ?? null,
    currency: o.currency ?? "usd",
    customer: o.customer ?? null,
    livemode: false,
    ...o.object,
  };
  return baseEvent("charge.refunded", object, o.event);
}
