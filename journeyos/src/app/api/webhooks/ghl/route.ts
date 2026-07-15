import { NextRequest, NextResponse } from "next/server";
import { db, insertRaw, markRaw } from "@/lib/db";
import { resolvePerson } from "@/lib/identity";
import { randomUUID, timingSafeEqual } from "crypto";

export const runtime = "nodejs";

// spec §5.4 — v0.1 processes contact create/update only; everything else is archived.
// Auth: shared secret in the webhook URL (?key=) or x-webhook-key header —
// GHL workflow webhooks support custom headers/URLs. Upgradeable to signature auth later.

function authorized(req: NextRequest): boolean {
  const expected = process.env.GHL_WEBHOOK_KEY ?? "";
  if (!expected) return process.env.NODE_ENV !== "production";
  const got = req.nextUrl.searchParams.get("key") ?? req.headers.get("x-webhook-key") ?? "";
  const a = Buffer.from(got);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

export async function POST(req: NextRequest) {
  if (!authorized(req)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "bad json" }, { status: 400 });
  }

  const sourceEventId =
    (body.webhookId as string) ?? (body.id as string) ?? `ghl:${randomUUID()}`;
  const rawId = await insertRaw("ghl", sourceEventId, body);
  if (rawId === null) return NextResponse.json({ received: true, duplicate: true });

  try {
    const type = ((body.type ?? body.event ?? "") as string).toLowerCase();
    const contact = (body.contact ?? body) as Record<string, unknown>;
    const contactId = (contact.contact_id ?? contact.id ?? body.contact_id) as string | undefined;

    const isContactEvent =
      type.includes("contact") || (!!contactId && !!(contact.email || contact.phone));

    if (!isContactEvent || !contactId) {
      // Archive-only for v0.2 (opportunities, appointments, etc.)
      await markRaw(rawId, "processed");
      return NextResponse.json({ received: true, archived: true });
    }

    // Journey token from the custom field (configurable field key)
    const tokenField = process.env.GHL_TOKEN_FIELD ?? "aj_token";
    let token: string | null = null;
    const cf = contact.customFields ?? contact.custom_fields;
    if (Array.isArray(cf)) {
      const hit = cf.find(
        (f: Record<string, unknown>) =>
          f.key === tokenField || f.name === tokenField || f.fieldKey === `contact.${tokenField}`
      );
      token = (hit?.value as string) ?? null;
    } else if (cf && typeof cf === "object") {
      token = ((cf as Record<string, unknown>)[tokenField] as string) ?? null;
    }
    token = token ?? ((contact[tokenField] as string) ?? null);

    const isTest = (process.env.TEST_EMAILS ?? "")
      .split(",")
      .map((e) => e.trim().toLowerCase())
      .filter(Boolean)
      .includes(String(contact.email ?? "").toLowerCase());

    const personId = await resolvePerson({
      journeyToken: token,
      email: contact.email as string,
      phone: contact.phone as string,
      ghlContactId: contactId,
      isTest,
      rawEventRef: rawId,
    });

    const occurredAt = (body.timestamp as string) ?? new Date().toISOString();

    // Registration signal: contact created via a form (v0.1 treats form-sourced creates as registrations;
    // refine with form IDs during Phase 2 install).
    const isCreate = type.includes("create") || !type;
    if (isCreate) {
      await db().query(
        `INSERT INTO events (event_id, event_name, occurred_at, source_system, person_id, properties, raw_event_ref, is_test)
         VALUES ($1,'lead.registration_completed',$2,'ghl',$3,$4,$5,$6)
         ON CONFLICT (event_id) DO NOTHING`,
        [
          `ghl:reg:${contactId}`,
          occurredAt,
          personId,
          JSON.stringify({ ghl_contact_id: contactId, source: contact.source ?? null, token_present: !!token }),
          rawId,
          isTest,
        ]
      );
    }
    if (token || contact.email) {
      await db().query(
        `INSERT INTO events (event_id, event_name, occurred_at, source_system, person_id, properties, raw_event_ref, is_test)
         VALUES ($1,'identity.lead_identified',$2,'ghl',$3,$4,$5,$6)
         ON CONFLICT (event_id) DO NOTHING`,
        [
          `ghl:ident:${sourceEventId}`,
          occurredAt,
          personId,
          JSON.stringify({ method: token ? "journey_token" : "email_form", ghl_contact_id: contactId }),
          rawId,
          isTest,
        ]
      );
    }

    await markRaw(rawId, "processed");
    return NextResponse.json({ received: true, person_id: personId });
  } catch (e) {
    await markRaw(rawId, "rejected", e instanceof Error ? e.message : "error");
    return NextResponse.json({ error: "processing" }, { status: 500 });
  }
}
