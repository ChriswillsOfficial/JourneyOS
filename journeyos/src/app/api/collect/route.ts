import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { db, insertRaw, markRaw } from "@/lib/db";
import { parseAcquisition, classifyTouch } from "@/lib/normalize";
import { resolvePerson } from "@/lib/identity";

export const runtime = "nodejs";

// spec §5.2 — browser event ingestion. ALWAYS 200 (never break the funnel);
// failures are recorded in raw_events, not surfaced to the page.

const EventSchema = z.object({
  event_id: z.string().uuid(),
  event_name: z.enum([
    "web.session_started",
    "web.page_viewed",
    "identity.lead_identified",
    "checkout.started",
  ]),
  occurred_at: z.string().datetime(),
  anonymous_id: z.string().min(8).max(64),
  session_id: z.string().min(8).max(64),
  consent_state: z.enum(["granted", "denied", "essential_only", "unknown"]),
  page_url: z.string().url().max(2048),
  referrer_url: z.string().max(2048).optional().nullable(),
  properties: z.record(z.unknown()).default({}),
});

const BodySchema = z.object({ events: z.array(EventSchema).min(1).max(20) });

function allowedOrigin(req: NextRequest): boolean {
  const allow = (process.env.ALLOWED_ORIGINS ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  const origin = req.headers.get("origin") ?? "";
  if (allow.length === 0) return true; // unset = dev mode
  try {
    const host = new URL(origin).hostname;
    return allow.some((d) => host === d || host.endsWith("." + d));
  } catch {
    return false;
  }
}

function corsHeaders(req: NextRequest) {
  return {
    "Access-Control-Allow-Origin": req.headers.get("origin") ?? "*",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "content-type",
  };
}

export async function OPTIONS(req: NextRequest) {
  return new NextResponse(null, { status: 204, headers: corsHeaders(req) });
}

export async function POST(req: NextRequest) {
  const headers = corsHeaders(req);
  try {
    if (!allowedOrigin(req)) return NextResponse.json({ ok: false }, { status: 403, headers });
    const text = await req.text();
    if (text.length > 32 * 1024) return NextResponse.json({ ok: false }, { status: 413, headers });

    let body: unknown;
    try {
      body = JSON.parse(text);
    } catch {
      return NextResponse.json({ ok: true }, { headers }); // garbage in — swallow
    }

    const parsed = BodySchema.safeParse(body);
    if (!parsed.success) {
      await insertRaw("web", null, body, { note: "schema_rejected" } as never).catch(() => null);
      return NextResponse.json({ ok: true }, { headers });
    }

    const isTest = req.nextUrl.searchParams.get("test") === "1";

    for (const ev of parsed.data.events) {
      const rawId = await insertRaw("web", ev.event_id, ev);
      if (rawId === null) continue; // duplicate — idempotent stop

      try {
        // Upsert session on session_started (or first sight of a session)
        if (ev.event_name === "web.session_started") {
          const { utm, clickIds } = parseAcquisition(ev.page_url);
          await db().query(
            `INSERT INTO sessions (session_id, anonymous_id, started_at, landing_url, referrer_url, utm, click_ids, device_class, consent_state, is_test)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
             ON CONFLICT (session_id) DO NOTHING`,
            [
              ev.session_id, ev.anonymous_id, ev.occurred_at, ev.page_url,
              ev.referrer_url ?? null, JSON.stringify(utm), JSON.stringify(clickIds),
              (ev.properties.device_class as string) ?? null, ev.consent_state, isTest,
            ]
          );
          // Derive touch (doc 04 §4: one acquisition touch per session unless new attributable link)
          const t = classifyTouch(utm, clickIds, ev.referrer_url ?? null);
          if (t && t.touch_type !== "direct") {
            await db().query(
              `INSERT INTO touches (anonymous_id, session_id, occurred_at, touch_type, channel, landing_url, referrer_url, click_ids, utm, campaign_id, adset_id, ad_id, is_test)
               VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
              [
                ev.anonymous_id, ev.session_id, ev.occurred_at, t.touch_type, t.channel,
                ev.page_url, ev.referrer_url ?? null, JSON.stringify(clickIds), JSON.stringify(utm),
                (utm as Record<string, string>).campaign ?? null,
                (ev.properties.adset_id as string) ?? null,
                (ev.properties.ad_id as string) ?? null,
                isTest,
              ]
            );
          }
        }

        // Identity call from the browser
        let personId: string | null = null;
        if (ev.event_name === "identity.lead_identified") {
          personId = await resolvePerson({
            email: (ev.properties.email as string) ?? null,
            phone: (ev.properties.phone as string) ?? null,
            anonymousId: ev.anonymous_id,
            isTest,
            rawEventRef: rawId,
          });
        } else {
          // Attach person if this anonymous journey is already linked
          const r = await db().query(
            `SELECT person_id FROM identities WHERE kind='anonymous_id' AND value=$1`,
            [ev.anonymous_id]
          );
          personId = r.rows[0]?.person_id ?? null;
        }

        await db().query(
          `INSERT INTO events (event_id, event_name, occurred_at, source_system, person_id, anonymous_id, session_id, consent_state, page_url, referrer_url, properties, raw_event_ref, is_test)
           VALUES ($1,$2,$3,'web',$4,$5,$6,$7,$8,$9,$10,$11,$12)
           ON CONFLICT (event_id) DO NOTHING`,
          [
            ev.event_id, ev.event_name, ev.occurred_at, personId, ev.anonymous_id,
            ev.session_id, ev.consent_state, ev.page_url, ev.referrer_url ?? null,
            JSON.stringify(ev.properties), rawId, isTest,
          ]
        );
        await markRaw(rawId, "processed");
      } catch (e) {
        await markRaw(rawId, "rejected", e instanceof Error ? e.message : "processing error");
      }
    }

    return NextResponse.json({ ok: true }, { headers });
  } catch {
    return NextResponse.json({ ok: true }, { headers }); // never break the funnel
  }
}
