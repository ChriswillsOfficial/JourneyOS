import { NextRequest, NextResponse } from "next/server";
import Stripe from "stripe";
import { insertRaw, markRaw } from "@/lib/db";
import { processStripeEvent } from "@/lib/stripe-processor";

export const runtime = "nodejs";

// spec §5.3 — signature verified, raw archived, idempotent by Stripe event id.

export async function POST(req: NextRequest) {
  const sig = req.headers.get("stripe-signature");
  const secret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!sig || !secret) return NextResponse.json({ error: "config" }, { status: 400 });

  const payload = await req.text();
  let event: Stripe.Event;
  try {
    const stripe = new Stripe(process.env.STRIPE_SECRET_KEY ?? "sk_placeholder");
    event = stripe.webhooks.constructEvent(payload, sig, secret);
  } catch {
    return NextResponse.json({ error: "invalid signature" }, { status: 400 });
  }

  // Durable receipt BEFORE processing; ack duplicates immediately.
  const rawId = await insertRaw("stripe", event.id, event);
  if (rawId === null) return NextResponse.json({ received: true, duplicate: true });

  try {
    await processStripeEvent(event, { rawId });
    await markRaw(rawId, "processed");
  } catch (e) {
    // Non-2xx → Stripe retries; raw row keeps the error for diagnostics.
    await markRaw(rawId, "rejected", e instanceof Error ? e.message : "error");
    return NextResponse.json({ error: "processing" }, { status: 500 });
  }
  return NextResponse.json({ received: true });
}
