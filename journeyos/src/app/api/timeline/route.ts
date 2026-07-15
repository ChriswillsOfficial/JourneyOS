import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { normalizeEmail, normalizePhone } from "@/lib/normalize";

// GET /api/timeline?q=<email|phone|ghl_contact_id|stripe_customer_id|person uuid>
// Spec §5.5: resolve via identities; person header, per-currency revenue rollup,
// first touch / first paid touch pinned, then merged chronological timeline.
// Auth is enforced by src/middleware.ts.

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TIMELINE_LIMIT = 500;

/** Resolve the lookup string to a person_id, trying identity kinds in order (spec §5.5). */
async function resolvePersonId(q: string): Promise<string | null> {
  const pool = db();

  const candidates: Array<{ kind: string; value: string }> = [];
  const email = normalizeEmail(q);
  if (email) candidates.push({ kind: "email", value: email });
  const phone = normalizePhone(q);
  if (phone) candidates.push({ kind: "phone", value: phone });
  if (!phone && /^[+\d][\d\s\-().]{5,}$/.test(q)) {
    // looks phone-ish but didn't normalize — try the raw value as stored
    candidates.push({ kind: "phone", value: q });
  }
  candidates.push({ kind: "ghl_contact_id", value: q });
  candidates.push({ kind: "stripe_customer_id", value: q });

  for (const c of candidates) {
    const r = await pool.query<{ person_id: string }>(
      `SELECT person_id FROM identities WHERE kind = $1 AND value = $2 LIMIT 1`,
      [c.kind, c.value]
    );
    if (r.rows[0]) return r.rows[0].person_id;
  }

  if (UUID_RE.test(q)) {
    const r = await pool.query<{ id: string }>(`SELECT id FROM people WHERE id = $1`, [q]);
    if (r.rows[0]) return r.rows[0].id;
  }

  return null;
}

export async function GET(req: NextRequest) {
  const q = (req.nextUrl.searchParams.get("q") ?? "").trim();
  if (!q) {
    return NextResponse.json({ error: "Missing ?q=<email|phone|id>" }, { status: 400 });
  }

  try {
    const pool = db();
    const personId = await resolvePersonId(q);
    if (!personId) {
      return NextResponse.json({ error: "No person found for lookup" }, { status: 404 });
    }

    const [personR, identitiesR, revenueR, firstTouchR, firstPaidR, touchesR, eventsR, txnsR] =
      await Promise.all([
        pool.query(
          `SELECT id, primary_email, primary_phone, created_at FROM people WHERE id = $1`,
          [personId]
        ),
        pool.query(
          `SELECT kind, value FROM identities WHERE person_id = $1 ORDER BY first_seen ASC, id ASC`,
          [personId]
        ),
        // Revenue rollup per currency (test rows excluded; refunds stored negative).
        pool.query(
          `SELECT currency,
                  COALESCE(SUM(CASE WHEN kind IN ('purchase','installment') AND amount_minor > 0
                                    THEN amount_minor ELSE 0 END), 0) AS gross_minor,
                  COALESCE(SUM(CASE WHEN kind = 'refund' THEN -amount_minor ELSE 0 END), 0) AS refunded_minor
           FROM transactions
           WHERE person_id = $1 AND is_test = false
           GROUP BY currency
           ORDER BY currency`,
          [personId]
        ),
        pool.query(
          `SELECT id, occurred_at, touch_type, channel, campaign_id, campaign_name,
                  adset_name, ad_name, landing_url, referrer_url, utm, click_ids
           FROM touches
           WHERE person_id = $1 AND is_test = false
           ORDER BY occurred_at ASC, id ASC
           LIMIT 1`,
          [personId]
        ),
        pool.query(
          `SELECT id, occurred_at, touch_type, channel, campaign_id, campaign_name,
                  adset_name, ad_name, landing_url, referrer_url, utm, click_ids
           FROM touches
           WHERE person_id = $1 AND is_test = false AND touch_type = 'paid_click'
           ORDER BY occurred_at ASC, id ASC
           LIMIT 1`,
          [personId]
        ),
        pool.query(
          `SELECT id, occurred_at, touch_type, channel, campaign_id, campaign_name,
                  adset_name, ad_name, landing_url, referrer_url, utm, is_test
           FROM touches
           WHERE person_id = $1
           ORDER BY occurred_at ASC, id ASC
           LIMIT $2`,
          [personId, TIMELINE_LIMIT]
        ),
        pool.query(
          `SELECT event_id, event_name, occurred_at, source_system, page_url,
                  properties, raw_event_ref, is_test
           FROM events
           WHERE person_id = $1
           ORDER BY occurred_at ASC, event_id ASC
           LIMIT $2`,
          [personId, TIMELINE_LIMIT]
        ),
        // Transactions carry no raw_event_ref column; recover the raw_events row
        // via stripe_event_id so every money row traces to its raw payload (spec §9.6).
        pool.query(
          `SELECT t.id, t.kind, t.occurred_at, t.amount_minor, t.currency,
                  t.stripe_payment_intent_id, t.stripe_customer_id, t.original_txn_id,
                  t.line_items, t.is_test, re.id AS raw_event_ref
           FROM transactions t
           LEFT JOIN raw_events re
             ON re.source_system = 'stripe' AND re.source_event_id = t.stripe_event_id
           WHERE t.person_id = $1
           ORDER BY t.occurred_at ASC, t.id ASC
           LIMIT $2`,
          [personId, TIMELINE_LIMIT]
        ),
      ]);

    const person = personR.rows[0];
    if (!person) {
      return NextResponse.json({ error: "No person found for lookup" }, { status: 404 });
    }

    const revenue = revenueR.rows.map((r) => {
      const gross = Number(r.gross_minor);
      const refunded = Number(r.refunded_minor);
      return {
        currency: r.currency as string,
        gross_minor: gross,
        refunded_minor: refunded,
        net_minor: gross - refunded,
      };
    });

    type Item = { type: "touch" | "event" | "transaction"; occurred_at: string } & Record<
      string,
      unknown
    >;

    const iso = (d: unknown): string =>
      d instanceof Date ? d.toISOString() : String(d ?? "");

    const timeline: Item[] = [
      ...touchesR.rows.map(
        (t): Item => ({
          type: "touch",
          occurred_at: iso(t.occurred_at),
          id: Number(t.id),
          touch_type: t.touch_type,
          channel: t.channel,
          campaign_id: t.campaign_id,
          campaign_name: t.campaign_name,
          adset_name: t.adset_name,
          ad_name: t.ad_name,
          landing_url: t.landing_url,
          referrer_url: t.referrer_url,
          utm: t.utm,
          is_test: t.is_test,
          raw_event_ref: null, // touches are derived rows; no direct raw ref in v0.1
        })
      ),
      ...eventsR.rows.map(
        (e): Item => ({
          type: "event",
          occurred_at: iso(e.occurred_at),
          event_id: e.event_id,
          event_name: e.event_name,
          source_system: e.source_system,
          page_url: e.page_url,
          properties: e.properties,
          is_test: e.is_test,
          raw_event_ref: e.raw_event_ref !== null ? Number(e.raw_event_ref) : null,
        })
      ),
      ...txnsR.rows.map(
        (t): Item => ({
          type: "transaction",
          occurred_at: iso(t.occurred_at),
          id: Number(t.id),
          kind: t.kind,
          amount_minor: Number(t.amount_minor),
          currency: t.currency,
          stripe_payment_intent_id: t.stripe_payment_intent_id,
          stripe_customer_id: t.stripe_customer_id,
          original_txn_id: t.original_txn_id !== null ? Number(t.original_txn_id) : null,
          line_items: t.line_items,
          is_test: t.is_test,
          raw_event_ref: t.raw_event_ref !== null ? Number(t.raw_event_ref) : null,
        })
      ),
    ]
      .sort((a, b) => a.occurred_at.localeCompare(b.occurred_at))
      .slice(0, TIMELINE_LIMIT);

    const touchToJson = (rows: any[]) => {
      const t = rows[0];
      if (!t) return null;
      return {
        occurred_at: iso(t.occurred_at),
        touch_type: t.touch_type,
        channel: t.channel,
        campaign_id: t.campaign_id,
        campaign_name: t.campaign_name,
        adset_name: t.adset_name,
        ad_name: t.ad_name,
        landing_url: t.landing_url,
        referrer_url: t.referrer_url,
        utm: t.utm,
        click_ids: t.click_ids,
      };
    };

    return NextResponse.json({
      person: {
        id: person.id,
        primary_email: person.primary_email,
        primary_phone: person.primary_phone,
        created_at: iso(person.created_at),
        identities: identitiesR.rows.map((i) => ({ kind: i.kind, value: i.value })),
      },
      revenue,
      first_touch: touchToJson(firstTouchR.rows),
      first_paid_touch: touchToJson(firstPaidR.rows),
      timeline,
    });
  } catch (err) {
    console.error("timeline lookup failed", err);
    return NextResponse.json({ error: "Internal error" }, { status: 500 });
  }
}
