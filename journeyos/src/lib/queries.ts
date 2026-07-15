import { db } from "./db";

// Shared reporting/CRM queries. All exclude is_test rows. Money in minor units.
// Date params are ISO strings (inclusive from, exclusive to).

export interface DateRange {
  from: string;
  to: string;
}

export function parseRange(sp: URLSearchParams): DateRange {
  const to = sp.get("to") ?? new Date().toISOString();
  const from =
    sp.get("from") ?? new Date(Date.now() - 30 * 24 * 3600 * 1000).toISOString();
  return { from, to };
}

export async function overview(r: DateRange) {
  const q = db();
  const [money, regs, visitors, buyers, daily, bySource, funnel] = await Promise.all([
    q.query(
      `SELECT currency,
              COALESCE(SUM(amount_minor) FILTER (WHERE kind IN ('purchase','installment')),0)::bigint AS gross_minor,
              COALESCE(-SUM(amount_minor) FILTER (WHERE kind='refund'),0)::bigint AS refunded_minor,
              COALESCE(SUM(amount_minor),0)::bigint AS net_minor,
              COUNT(*) FILTER (WHERE kind IN ('purchase','installment')) AS charge_count
       FROM transactions
       WHERE NOT is_test AND occurred_at >= $1 AND occurred_at < $2
       GROUP BY currency ORDER BY net_minor DESC`,
      [r.from, r.to]
    ),
    q.query(
      `SELECT COUNT(*) AS n FROM events
       WHERE event_name='lead.registration_completed' AND NOT is_test
         AND occurred_at >= $1 AND occurred_at < $2`,
      [r.from, r.to]
    ),
    q.query(
      `SELECT COUNT(DISTINCT anonymous_id) AS n FROM sessions
       WHERE NOT is_test AND started_at >= $1 AND started_at < $2`,
      [r.from, r.to]
    ),
    q.query(
      `SELECT COUNT(DISTINCT person_id) AS n FROM transactions
       WHERE NOT is_test AND kind IN ('purchase','installment')
         AND person_id IS NOT NULL AND occurred_at >= $1 AND occurred_at < $2`,
      [r.from, r.to]
    ),
    q.query(
      `SELECT date_trunc('day', occurred_at)::date AS day, currency,
              COALESCE(SUM(amount_minor),0)::bigint AS net_minor
       FROM transactions
       WHERE NOT is_test AND occurred_at >= $1 AND occurred_at < $2
       GROUP BY 1,2 ORDER BY 1`,
      [r.from, r.to]
    ),
    q.query(
      `WITH first_paid AS (
         SELECT DISTINCT ON (person_id) person_id, channel
         FROM touches
         WHERE touch_type='paid_click' AND person_id IS NOT NULL AND NOT is_test
         ORDER BY person_id, occurred_at ASC
       )
       SELECT COALESCE(fp.channel,'unattributed') AS channel, t.currency,
              COALESCE(SUM(t.amount_minor),0)::bigint AS net_minor
       FROM transactions t
       LEFT JOIN first_paid fp ON fp.person_id = t.person_id
       WHERE NOT t.is_test AND t.occurred_at >= $1 AND t.occurred_at < $2
       GROUP BY 1,2 ORDER BY net_minor DESC`,
      [r.from, r.to]
    ),
    q.query(
      `SELECT
         (SELECT COUNT(DISTINCT anonymous_id) FROM sessions WHERE NOT is_test AND started_at >= $1 AND started_at < $2) AS visitors,
         (SELECT COUNT(*) FROM events WHERE event_name='lead.registration_completed' AND NOT is_test AND occurred_at >= $1 AND occurred_at < $2) AS registrations,
         (SELECT COUNT(DISTINCT person_id) FROM transactions WHERE NOT is_test AND kind IN ('purchase','installment') AND occurred_at >= $1 AND occurred_at < $2) AS buyers`,
      [r.from, r.to]
    ),
  ]);
  return {
    money: money.rows,
    registrations: Number(regs.rows[0].n),
    visitors: Number(visitors.rows[0].n),
    buyers: Number(buyers.rows[0].n),
    daily: daily.rows,
    by_source: bySource.rows,
    funnel: funnel.rows[0],
  };
}

export async function webinarReport(r: DateRange) {
  // v0.1: group registrations by the webinar/session label found on the
  // registration event (properties->>'webinar' / 'session'), bucket 'unknown'
  // when absent. Attendance metrics await the webinar integration (v0.2).
  const q = db();
  const rows = await q.query(
    `WITH regs AS (
       SELECT COALESCE(NULLIF(properties->>'webinar',''), NULLIF(properties->>'session',''), 'unspecified') AS session_label,
              person_id
       FROM events
       WHERE event_name='lead.registration_completed' AND NOT is_test
         AND occurred_at >= $1 AND occurred_at < $2
     ),
     buyer_totals AS (
       SELECT person_id,
              COALESCE(SUM(amount_minor),0)::bigint AS net_minor,
              bool_or(kind IN ('purchase','installment')) AS bought
       FROM transactions WHERE NOT is_test AND person_id IS NOT NULL
       GROUP BY person_id
     )
     SELECT r.session_label,
            COUNT(*) AS registrations,
            COUNT(*) FILTER (WHERE bt.bought) AS buyers,
            COALESCE(SUM(bt.net_minor),0)::bigint AS net_minor
     FROM regs r
     LEFT JOIN buyer_totals bt ON bt.person_id = r.person_id
     GROUP BY 1 ORDER BY registrations DESC`,
    [r.from, r.to]
  );
  return { sessions: rows.rows, attendance_available: false };
}

const PAGE_SIZE = 25;

export async function crmSales(r: DateRange, page: number, kind: string | null, search: string | null) {
  const q = db();
  const params: unknown[] = [r.from, r.to];
  let baseWhere = `NOT t.is_test AND t.occurred_at >= $1 AND t.occurred_at < $2`;
  if (search) {
    params.push(`%${search.toLowerCase()}%`);
    baseWhere += ` AND (LOWER(p.primary_email) LIKE $${params.length})`;
  }
  // Chip counts use baseWhere (no kind filter) so they stay stable while filtering.
  const countQ = await q.query(
    `SELECT COUNT(*) AS n,
            COUNT(*) FILTER (WHERE t.kind='purchase') AS sales,
            COUNT(*) FILTER (WHERE t.kind='refund') AS refunds,
            COUNT(*) FILTER (WHERE t.kind='installment') AS installments
     FROM transactions t LEFT JOIN people p ON p.id=t.person_id WHERE ${baseWhere}`,
    params
  );
  let where = baseWhere;
  if (kind === "refund") where += ` AND t.kind='refund'`;
  else if (kind === "installment") where += ` AND t.kind='installment'`;
  else if (kind === "sale") where += ` AND t.kind='purchase'`;
  params.push(PAGE_SIZE, (page - 1) * PAGE_SIZE);
  const rows = await q.query(
    `WITH first_paid AS (
       SELECT DISTINCT ON (person_id) person_id, channel, campaign_name, utm
       FROM touches WHERE touch_type='paid_click' AND person_id IS NOT NULL AND NOT is_test
       ORDER BY person_id, occurred_at ASC
     )
     SELECT t.id, t.kind, t.occurred_at, t.amount_minor, t.currency, t.line_items,
            t.stripe_charge_id, t.person_id,
            p.primary_email AS email,
            fp.channel AS origin_channel,
            COALESCE(fp.campaign_name, fp.utm->>'campaign') AS origin_campaign
     FROM transactions t
     LEFT JOIN people p ON p.id = t.person_id
     LEFT JOIN first_paid fp ON fp.person_id = t.person_id
     WHERE ${where}
     ORDER BY t.occurred_at DESC
     LIMIT $${params.length - 1} OFFSET $${params.length}`,
    params
  );
  const c = countQ.rows[0];
  const total =
    kind === "sale" ? Number(c.sales)
    : kind === "refund" ? Number(c.refunds)
    : kind === "installment" ? Number(c.installments)
    : Number(c.n);
  return { rows: rows.rows, counts: c, page, page_size: PAGE_SIZE, total };
}

export async function crmLeads(page: number, search: string | null) {
  const q = db();
  const params: unknown[] = [];
  let where = `NOT p.is_test`;
  if (search) {
    params.push(`%${search.toLowerCase()}%`);
    where += ` AND (LOWER(p.primary_email) LIKE $${params.length} OR p.primary_phone LIKE $${params.length})`;
  }
  const countQ = await q.query(`SELECT COUNT(*) AS n FROM people p WHERE ${where}`, params);
  params.push(PAGE_SIZE, (page - 1) * PAGE_SIZE);
  const rows = await q.query(
    `WITH first_touch AS (
       SELECT DISTINCT ON (person_id) person_id, channel, touch_type, utm, campaign_name, occurred_at
       FROM touches WHERE person_id IS NOT NULL AND NOT is_test
       ORDER BY person_id, occurred_at ASC
     ),
     last_touch AS (
       SELECT DISTINCT ON (person_id) person_id, channel, touch_type, utm, campaign_name, occurred_at
       FROM touches WHERE person_id IS NOT NULL AND NOT is_test
       ORDER BY person_id, occurred_at DESC
     ),
     income AS (
       SELECT person_id, currency, COALESCE(SUM(amount_minor),0)::bigint AS net_minor
       FROM transactions WHERE NOT is_test GROUP BY person_id, currency
     )
     SELECT p.id, p.primary_email AS email, p.primary_phone AS phone, p.created_at,
            ft.channel AS first_channel, COALESCE(ft.campaign_name, ft.utm->>'campaign') AS first_campaign,
            lt.channel AS last_channel,  COALESCE(lt.campaign_name, lt.utm->>'campaign') AS last_campaign,
            lt.occurred_at AS last_touch_at,
            i.currency, i.net_minor
     FROM people p
     LEFT JOIN first_touch ft ON ft.person_id = p.id
     LEFT JOIN last_touch  lt ON lt.person_id = p.id
     LEFT JOIN income i ON i.person_id = p.id
     WHERE ${where}
     ORDER BY p.created_at DESC
     LIMIT $${params.length - 1} OFFSET $${params.length}`,
    params
  );
  return { rows: rows.rows, page, page_size: PAGE_SIZE, total: Number(countQ.rows[0].n) };
}
