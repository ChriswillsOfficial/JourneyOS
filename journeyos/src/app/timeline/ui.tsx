"use client";

import { useState, type FormEvent } from "react";

// Client half of the /timeline page (spec §5.5).
// Fetches /api/timeline?q=... and renders person header, per-currency revenue,
// pinned first touch / first paid touch, and the merged chronological timeline.

interface Touch {
  occurred_at: string;
  touch_type: string;
  channel: string | null;
  campaign_id: string | null;
  campaign_name: string | null;
  adset_name: string | null;
  ad_name: string | null;
  landing_url: string | null;
  referrer_url: string | null;
  utm: Record<string, string> | null;
}

interface TimelineItem {
  type: "touch" | "event" | "transaction";
  occurred_at: string;
  raw_event_ref: number | null;
  is_test?: boolean;
  // touch
  touch_type?: string;
  channel?: string | null;
  campaign_name?: string | null;
  landing_url?: string | null;
  // event
  event_name?: string;
  source_system?: string;
  page_url?: string | null;
  // transaction
  kind?: string;
  amount_minor?: number;
  currency?: string;
  stripe_payment_intent_id?: string | null;
  original_txn_id?: number | null;
}

interface ApiResponse {
  person: {
    id: string;
    primary_email: string | null;
    primary_phone: string | null;
    created_at: string;
    identities: Array<{ kind: string; value: string }>;
  };
  revenue: Array<{
    currency: string;
    gross_minor: number;
    refunded_minor: number;
    net_minor: number;
  }>;
  first_touch: Touch | null;
  first_paid_touch: Touch | null;
  timeline: TimelineItem[];
}

function money(minor: number, currency: string): string {
  let formatted: string;
  try {
    formatted = new Intl.NumberFormat("en", {
      style: "currency",
      currency,
      currencyDisplay: "narrowSymbol",
    }).format(minor / 100);
  } catch {
    formatted = (minor / 100).toFixed(2);
  }
  return `${formatted} ${currency.toUpperCase()}`;
}

function ts(isoString: string): string {
  const d = new Date(isoString);
  if (isNaN(d.getTime())) return isoString;
  return d.toISOString().replace("T", " ").replace(/\.\d+Z$/, " UTC");
}

function touchSummary(t: Touch): string {
  const parts = [t.touch_type, t.channel ? `via ${t.channel}` : null];
  if (t.campaign_name || t.campaign_id) parts.push(`— ${t.campaign_name ?? t.campaign_id}`);
  return parts.filter(Boolean).join(" ");
}

function TouchPin({ label, touch }: { label: string; touch: Touch | null }) {
  return (
    <div className="pin">
      <span className="pin-label">{label}</span>
      {touch ? (
        <span>
          <span className="badge badge-touch">{touch.touch_type}</span>{" "}
          <strong>{touch.channel ?? "unknown"}</strong>
          {(touch.campaign_name || touch.campaign_id) && (
            <> · {touch.campaign_name ?? touch.campaign_id}</>
          )}
          {touch.landing_url && <span className="muted"> · {touch.landing_url}</span>}
          <span className="muted"> · {ts(touch.occurred_at)}</span>
        </span>
      ) : (
        <span className="muted">none recorded</span>
      )}
    </div>
  );
}

function Row({ item }: { item: TimelineItem }) {
  let badgeClass = "badge-event";
  let badgeText: string = item.type;
  let summary: React.ReactNode = null;

  if (item.type === "touch") {
    badgeClass = "badge-touch";
    badgeText = "touch";
    summary = (
      <>
        <strong>{item.touch_type}</strong>
        {item.channel && <> via {item.channel}</>}
        {item.campaign_name && <> · {item.campaign_name}</>}
        {item.landing_url && <span className="muted"> · {item.landing_url}</span>}
      </>
    );
  } else if (item.type === "event") {
    badgeClass = "badge-event";
    badgeText = "event";
    summary = (
      <>
        <strong>{item.event_name}</strong>
        {item.source_system && <span className="muted"> · {item.source_system}</span>}
        {item.page_url && <span className="muted"> · {item.page_url}</span>}
      </>
    );
  } else {
    const isRefund = item.kind === "refund" || (item.amount_minor ?? 0) < 0;
    badgeClass = isRefund ? "badge-refund" : "badge-txn";
    badgeText = item.kind ?? "transaction";
    summary = (
      <>
        <strong>{money(item.amount_minor ?? 0, item.currency ?? "USD")}</strong>
        {item.original_txn_id != null && (
          <span className="muted"> · refund of txn #{item.original_txn_id}</span>
        )}
        {item.stripe_payment_intent_id && (
          <span className="muted"> · {item.stripe_payment_intent_id}</span>
        )}
      </>
    );
  }

  return (
    <li className="row">
      <span className="row-time">{ts(item.occurred_at)}</span>
      <span className={`badge ${badgeClass}`}>{badgeText}</span>
      <span className="row-summary">
        {summary}
        {item.is_test && <span className="badge badge-test">test</span>}
      </span>
      <span className="row-raw">
        {item.raw_event_ref != null ? `raw #${item.raw_event_ref}` : "—"}
      </span>
    </li>
  );
}

export default function TimelineClient() {
  const [q, setQ] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [data, setData] = useState<ApiResponse | null>(null);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    const query = q.trim();
    if (!query) return;
    setLoading(true);
    setError(null);
    setData(null);
    try {
      const res = await fetch(`/api/timeline?q=${encodeURIComponent(query)}`);
      if (res.status === 404) {
        setError(`No person found for “${query}”.`);
        return;
      }
      if (!res.ok) {
        setError(`Lookup failed (${res.status}).`);
        return;
      }
      setData((await res.json()) as ApiResponse);
    } catch {
      setError("Network error — is the API reachable?");
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className="wrap">
      <h1>Lead timeline</h1>
      <form onSubmit={onSubmit} className="search">
        <input
          type="text"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Email, phone, GHL contact ID, Stripe customer ID, or person UUID"
          aria-label="Lookup"
          autoFocus
        />
        <button type="submit" disabled={loading}>
          {loading ? "Looking up…" : "Look up"}
        </button>
      </form>

      {error && <p className="error">{error}</p>}

      {data && (
        <>
          <section className="card person">
            <h2>
              {data.person.primary_email ?? data.person.primary_phone ?? data.person.id}
            </h2>
            <p className="muted">
              {data.person.primary_phone && <>Phone {data.person.primary_phone} · </>}
              Person {data.person.id} · created {ts(data.person.created_at)}
            </p>
            <div className="chips">
              {data.person.identities.map((i) => (
                <span className="chip" key={`${i.kind}:${i.value}`}>
                  <span className="chip-kind">{i.kind}</span> {i.value}
                </span>
              ))}
            </div>
          </section>

          <section className="revenue">
            {data.revenue.length === 0 && (
              <div className="card rev-card">
                <p className="muted">No (non-test) transactions recorded.</p>
              </div>
            )}
            {data.revenue.map((r) => (
              <div className="card rev-card" key={r.currency}>
                <h3>{r.currency.toUpperCase()}</h3>
                <dl>
                  <div>
                    <dt>Gross</dt>
                    <dd>{money(r.gross_minor, r.currency)}</dd>
                  </div>
                  <div>
                    <dt>Refunded</dt>
                    <dd className={r.refunded_minor > 0 ? "neg" : ""}>
                      {money(r.refunded_minor, r.currency)}
                    </dd>
                  </div>
                  <div>
                    <dt>Net</dt>
                    <dd>
                      <strong>{money(r.net_minor, r.currency)}</strong>
                    </dd>
                  </div>
                </dl>
              </div>
            ))}
          </section>

          <section className="card pins">
            <TouchPin label="First touch" touch={data.first_touch} />
            <TouchPin label="First paid touch" touch={data.first_paid_touch} />
          </section>

          <section className="card">
            <h3 className="tl-head">
              Timeline <span className="muted">({data.timeline.length} rows, oldest first)</span>
            </h3>
            {data.timeline.length === 0 ? (
              <p className="muted">Nothing recorded yet.</p>
            ) : (
              <ul className="timeline">
                {data.timeline.map((item, idx) => (
                  <Row key={idx} item={item} />
                ))}
              </ul>
            )}
          </section>
        </>
      )}

      <style>{`
        .wrap { max-width: 960px; margin: 0 auto; padding: 24px 16px 64px;
                font: 14px/1.5 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
                color: #1a202c; }
        h1 { font-size: 22px; margin: 0 0 16px; }
        h2 { font-size: 18px; margin: 0 0 4px; }
        h3 { font-size: 14px; margin: 0 0 8px; text-transform: uppercase; letter-spacing: 0.04em; color: #4a5568; }
        .muted { color: #718096; }
        .error { color: #c53030; background: #fff5f5; border: 1px solid #feb2b2;
                 border-radius: 6px; padding: 10px 12px; }

        .search { display: flex; gap: 8px; margin-bottom: 20px; }
        .search input { flex: 1; padding: 10px 12px; border: 1px solid #cbd5e0;
                        border-radius: 6px; font-size: 14px; }
        .search input:focus { outline: 2px solid #3182ce; outline-offset: -1px; }
        .search button { padding: 10px 18px; border: none; border-radius: 6px;
                         background: #2b6cb0; color: #fff; font-size: 14px; cursor: pointer; }
        .search button:disabled { opacity: 0.6; cursor: default; }

        .card { background: #fff; border: 1px solid #e2e8f0; border-radius: 8px;
                padding: 16px; margin-bottom: 16px; }

        .chips { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 10px; }
        .chip { background: #edf2f7; border: 1px solid #e2e8f0; border-radius: 999px;
                padding: 3px 10px; font-size: 12px; }
        .chip-kind { color: #718096; font-weight: 600; margin-right: 4px; }

        .revenue { display: flex; flex-wrap: wrap; gap: 16px; margin-bottom: 16px; }
        .rev-card { flex: 1 1 220px; margin-bottom: 0; }
        .rev-card dl { display: flex; gap: 24px; margin: 0; }
        .rev-card dt { font-size: 11px; text-transform: uppercase; letter-spacing: 0.04em;
                       color: #718096; margin-bottom: 2px; }
        .rev-card dd { margin: 0; font-size: 16px; }
        .neg { color: #c53030; }

        .pins .pin { display: flex; gap: 12px; padding: 6px 0; align-items: baseline; }
        .pins .pin + .pin { border-top: 1px solid #edf2f7; }
        .pin-label { flex: 0 0 130px; font-weight: 600; font-size: 12px;
                     text-transform: uppercase; letter-spacing: 0.04em; color: #4a5568; }

        .timeline { list-style: none; margin: 0; padding: 0; }
        .row { display: flex; gap: 10px; align-items: baseline; padding: 7px 0;
               border-top: 1px solid #edf2f7; }
        .row:first-child { border-top: none; }
        .row-time { flex: 0 0 165px; font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
                    font-size: 12px; color: #718096; white-space: nowrap; }
        .row-summary { flex: 1; min-width: 0; overflow-wrap: anywhere; }
        .row-raw { flex: 0 0 auto; font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
                   font-size: 11px; color: #a0aec0; }

        .badge { display: inline-block; border-radius: 4px; padding: 1px 7px;
                 font-size: 11px; font-weight: 600; text-transform: uppercase;
                 letter-spacing: 0.03em; margin-right: 4px; }
        .badge-touch  { background: #ebf8ff; color: #2b6cb0; border: 1px solid #bee3f8; }
        .badge-event  { background: #f7fafc; color: #4a5568; border: 1px solid #e2e8f0; }
        .badge-txn    { background: #f0fff4; color: #276749; border: 1px solid #c6f6d5; }
        .badge-refund { background: #fff5f5; color: #c53030; border: 1px solid #feb2b2; }
        .badge-test   { background: #fffff0; color: #975a16; border: 1px solid #faf089; margin-left: 6px; }
      `}</style>
    </main>
  );
}
