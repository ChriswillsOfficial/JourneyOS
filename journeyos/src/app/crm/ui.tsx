"use client";

import { useEffect, useState, type CSSProperties, type ReactNode } from "react";
import { shellColors as C } from "@/components/Shell";

// Client half of /crm. Dark Hyros-style CRM: Sales / Leads tables plus a
// slide-over lead-details drawer backed by /api/timeline?q=<person uuid>.

// ---------------------------------------------------------------- types

interface SaleRow {
  id: number | string;
  kind: string;
  occurred_at: string;
  amount_minor: number | string;
  currency: string;
  line_items: unknown;
  stripe_charge_id: string | null;
  person_id: string | null;
  email: string | null;
  origin_channel: string | null;
  origin_campaign: string | null;
}

interface SalesResp {
  rows: SaleRow[];
  counts: { n: number | string; sales: number | string; refunds: number | string; installments: number | string };
  page: number;
  page_size: number;
  total: number;
}

interface LeadRow {
  id: string;
  email: string | null;
  phone: string | null;
  created_at: string;
  first_channel: string | null;
  first_campaign: string | null;
  last_channel: string | null;
  last_campaign: string | null;
  last_touch_at: string | null;
  currency: string | null;
  net_minor: number | string | null;
}

interface LeadsResp {
  rows: LeadRow[];
  page: number;
  page_size: number;
  total: number;
}

interface TouchPin {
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
  click_ids?: Record<string, string> | null;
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
  adset_name?: string | null;
  ad_name?: string | null;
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
  line_items?: unknown;
}

interface TimelineResp {
  person: {
    id: string;
    primary_email: string | null;
    primary_phone: string | null;
    created_at: string;
    identities: Array<{ kind: string; value: string; link_rule?: string | null }>;
  };
  revenue: Array<{ currency: string; gross_minor: number; refunded_minor: number; net_minor: number }>;
  first_touch: TouchPin | null;
  first_paid_touch: TouchPin | null;
  timeline: TimelineItem[];
}

// ---------------------------------------------------------------- helpers

function money(minor: number | string | null | undefined, currency: string | null | undefined): string {
  const n = Number(minor ?? 0);
  const cur = (currency ?? "USD").toUpperCase();
  try {
    return new Intl.NumberFormat("en", {
      style: "currency",
      currency: cur,
      currencyDisplay: "narrowSymbol",
    }).format(n / 100);
  } catch {
    return `${(n / 100).toFixed(2)} ${cur}`;
  }
}

/** Deterministic UTC timestamp (safe pre/post hydration). */
function ts(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (isNaN(d.getTime())) return String(iso);
  return d.toISOString().slice(0, 16).replace("T", " ");
}

function dateOnly(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (isNaN(d.getTime())) return String(iso);
  return d.toISOString().slice(0, 10);
}

const KIND_LABELS: Record<string, string> = {
  purchase: "Purchase",
  installment: "Installment",
  refund: "Refund",
};

function productLabel(lineItems: unknown, kind: string): string {
  let items: unknown = lineItems;
  if (typeof items === "string") {
    try {
      items = JSON.parse(items);
    } catch {
      items = null;
    }
  }
  if (Array.isArray(items)) {
    const fams = items
      .map((x) => (x && typeof x === "object" ? (x as Record<string, unknown>).product_family : null))
      .filter((v): v is string => typeof v === "string" && v.length > 0);
    if (fams.length > 0) return fams.join(", ");
  }
  return KIND_LABELS[kind] ?? kind;
}

function originLabel(channel: string | null, campaign: string | null): string {
  const parts = [channel, campaign].filter(Boolean);
  return parts.length ? parts.join(" · ") : "—";
}

function initials(email: string | null, phone: string | null): string {
  const src = email ? email.split("@")[0] : phone ?? "?";
  const bits = src.split(/[._\-+\s]+/).filter(Boolean);
  if (bits.length >= 2) return (bits[0][0] + bits[1][0]).toUpperCase();
  return src.slice(0, 2).toUpperCase() || "?";
}

function nameish(email: string | null, phone: string | null, id: string): string {
  if (email) {
    const local = email.split("@")[0];
    return local
      .split(/[._\-+]+/)
      .filter(Boolean)
      .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
      .join(" ");
  }
  return phone ?? id.slice(0, 8);
}

const LINKED_SYSTEM_LABELS: Record<string, string> = {
  ghl_contact_id: "GHL",
  stripe_customer_id: "Stripe",
};

function linkedSystems(identities: Array<{ kind: string }>): string[] {
  const out: string[] = [];
  for (const i of identities) {
    const label = LINKED_SYSTEM_LABELS[i.kind];
    if (label && !out.includes(label)) out.push(label);
  }
  return out;
}

// ---------------------------------------------------------------- style atoms

const cardStyle: CSSProperties = {
  background: C.card,
  border: `1px solid ${C.border}`,
  borderRadius: 8,
};

const thStyle: CSSProperties = {
  textAlign: "left",
  padding: "10px 12px",
  fontSize: 11,
  fontWeight: 600,
  textTransform: "uppercase",
  letterSpacing: "0.05em",
  color: C.muted,
  borderBottom: `1px solid ${C.border}`,
  whiteSpace: "nowrap",
};

const tdStyle: CSSProperties = {
  padding: "9px 12px",
  fontSize: 12,
  color: C.text,
  borderBottom: `1px solid ${C.border}`,
  verticalAlign: "middle",
};

const ellipsis: CSSProperties = {
  maxWidth: 220,
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
};

function chipStyle(active: boolean): CSSProperties {
  return {
    padding: "5px 12px",
    borderRadius: 999,
    fontSize: 12,
    cursor: "pointer",
    border: `1px solid ${active ? C.purple : C.border}`,
    background: active ? C.cardAlt : "transparent",
    color: active ? C.text : C.muted,
  };
}

function rangeBtnStyle(active: boolean): CSSProperties {
  return {
    padding: "5px 10px",
    fontSize: 12,
    cursor: "pointer",
    border: `1px solid ${active ? C.purple : C.border}`,
    background: active ? C.cardAlt : "transparent",
    color: active ? C.text : C.muted,
    borderRadius: 6,
  };
}

const inputStyle: CSSProperties = {
  background: C.bg,
  border: `1px solid ${C.border}`,
  borderRadius: 6,
  color: C.text,
  fontSize: 12,
  padding: "7px 10px",
  width: 240,
  outline: "none",
};

const pageBtnStyle = (disabled: boolean): CSSProperties => ({
  padding: "5px 12px",
  fontSize: 12,
  borderRadius: 6,
  border: `1px solid ${C.border}`,
  background: "transparent",
  color: disabled ? C.faint : C.text,
  cursor: disabled ? "default" : "pointer",
});

// ---------------------------------------------------------------- small components

function Pagination({
  page,
  pageSize,
  total,
  shown,
  onPage,
}: {
  page: number;
  pageSize: number;
  total: number;
  shown: number;
  onPage: (p: number) => void;
}) {
  const start = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const end = total === 0 ? 0 : (page - 1) * pageSize + shown;
  const lastPage = Math.max(1, Math.ceil(total / pageSize));
  return (
    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "10px 12px" }}>
      <span style={{ fontSize: 12, color: C.muted }}>
        Showing {new Intl.NumberFormat("en").format(start)}–{new Intl.NumberFormat("en").format(end)} of{" "}
        {new Intl.NumberFormat("en").format(total)}
      </span>
      <div style={{ display: "flex", gap: 8 }}>
        <button style={pageBtnStyle(page <= 1)} disabled={page <= 1} onClick={() => onPage(page - 1)}>
          ‹ Prev
        </button>
        <button style={pageBtnStyle(page >= lastPage)} disabled={page >= lastPage} onClick={() => onPage(page + 1)}>
          Next ›
        </button>
      </div>
    </div>
  );
}

function StatusRow({ colSpan, children }: { colSpan: number; children: ReactNode }) {
  return (
    <tr>
      <td style={{ ...tdStyle, color: C.muted, textAlign: "center", padding: "28px 12px" }} colSpan={colSpan}>
        {children}
      </td>
    </tr>
  );
}

// ---------------------------------------------------------------- drawer

const JOURNEY_ICON: Record<string, { bg: string; fg: string; glyph: string }> = {
  transaction: { bg: "#04342c", fg: C.green, glyph: "$" },
  refund: { bg: "#3a1518", fg: C.red, glyph: "$" },
  touch: { bg: "#042c53", fg: C.blue, glyph: "→" },
  event: { bg: "#26215c", fg: "#afa9ec", glyph: "◆" },
};

function journeySummary(item: TimelineItem): ReactNode {
  if (item.type === "touch") {
    return (
      <>
        <strong>{item.touch_type ?? "touch"}</strong>
        {item.channel && <> via {item.channel}</>}
        {item.campaign_name && <> · {item.campaign_name}</>}
        {item.ad_name && <span style={{ color: C.muted }}> · {item.ad_name}</span>}
        {item.landing_url && <span style={{ color: C.muted }}> · {item.landing_url}</span>}
      </>
    );
  }
  if (item.type === "event") {
    return (
      <>
        <strong>{item.event_name}</strong>
        {item.source_system && <span style={{ color: C.muted }}> · {item.source_system}</span>}
        {item.page_url && <span style={{ color: C.muted }}> · {item.page_url}</span>}
      </>
    );
  }
  const isRefund = item.kind === "refund" || (item.amount_minor ?? 0) < 0;
  return (
    <>
      <strong style={{ color: isRefund ? C.red : C.green }}>
        {money(item.amount_minor ?? 0, item.currency)}
      </strong>{" "}
      {KIND_LABELS[item.kind ?? ""] ?? item.kind}
      {item.original_txn_id != null && (
        <span style={{ color: C.muted }}> · refund of txn #{item.original_txn_id}</span>
      )}
      {item.stripe_payment_intent_id && (
        <span style={{ color: C.muted }}> · {item.stripe_payment_intent_id}</span>
      )}
    </>
  );
}

type DrawerTab = "journey" | "purchases" | "clicks" | "identities";
const DRAWER_TABS: Array<{ id: DrawerTab; label: string }> = [
  { id: "journey", label: "Journey" },
  { id: "purchases", label: "Purchases" },
  { id: "clicks", label: "Clicks" },
  { id: "identities", label: "Identities" },
];

function JourneyRow({ item, isFirstPaid }: { item: TimelineItem; isFirstPaid: boolean }) {
  const iconKey = item.type === "transaction" && (item.kind === "refund" || (item.amount_minor ?? 0) < 0) ? "refund" : item.type;
  const icon = JOURNEY_ICON[iconKey] ?? JOURNEY_ICON.event;
  return (
    <div style={{ display: "flex", gap: 10, padding: "9px 0", borderBottom: `1px solid ${C.border}`, alignItems: "flex-start" }}>
      <span
        style={{
          width: 26,
          height: 26,
          flexShrink: 0,
          borderRadius: 6,
          background: icon.bg,
          color: icon.fg,
          display: "inline-flex",
          alignItems: "center",
          justifyContent: "center",
          fontSize: 13,
          fontWeight: 700,
        }}
        aria-hidden
      >
        {icon.glyph}
      </span>
      <div style={{ minWidth: 0, flex: 1 }}>
        <div style={{ fontSize: 11, color: C.faint, fontFamily: "ui-monospace, Menlo, monospace", marginBottom: 2 }}>
          {ts(item.occurred_at)}
          {isFirstPaid && (
            <span
              style={{
                marginLeft: 8,
                fontSize: 10,
                fontFamily: "ui-sans-serif, system-ui, sans-serif",
                color: C.green,
                border: `1px solid ${C.green}`,
                borderRadius: 999,
                padding: "1px 7px",
              }}
            >
              first paid touch
            </span>
          )}
          {item.is_test && (
            <span style={{ marginLeft: 8, fontSize: 10, color: C.faint, border: `1px solid ${C.border}`, borderRadius: 999, padding: "1px 7px" }}>
              test
            </span>
          )}
        </div>
        <div style={{ fontSize: 12, color: C.text, overflowWrap: "anywhere" }}>{journeySummary(item)}</div>
      </div>
      {item.raw_event_ref != null && (
        <span
          style={{
            flexShrink: 0,
            fontSize: 10,
            fontFamily: "ui-monospace, Menlo, monospace",
            color: C.muted,
            background: C.cardAlt,
            border: `1px solid ${C.border}`,
            borderRadius: 4,
            padding: "2px 6px",
          }}
        >
          raw #{item.raw_event_ref}
        </span>
      )}
    </div>
  );
}

function Drawer({ personId, onClose }: { personId: string; onClose: () => void }) {
  const [data, setData] = useState<TimelineResp | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<DrawerTab>("journey");

  useEffect(() => {
    setTab("journey");
    setData(null);
    setError(null);
    setLoading(true);
    const ctrl = new AbortController();
    fetch(`/api/timeline?q=${encodeURIComponent(personId)}`, { signal: ctrl.signal })
      .then((r) => {
        if (r.status === 404) throw new Error("No person found for this lead.");
        if (!r.ok) throw new Error(`Lookup failed (${r.status}).`);
        return r.json();
      })
      .then((d: TimelineResp) => {
        if (!ctrl.signal.aborted) {
          setData(d);
          setLoading(false);
        }
      })
      .catch((e: Error) => {
        if (!ctrl.signal.aborted) {
          setError(e.message || "Network error.");
          setLoading(false);
        }
      });
    return () => ctrl.abort();
  }, [personId]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = prevOverflow;
    };
  }, [onClose]);

  const newestFirst = data ? [...data.timeline].sort((a, b) => b.occurred_at.localeCompare(a.occurred_at)) : [];
  const purchases = newestFirst.filter((i) => i.type === "transaction");
  const clicks = newestFirst.filter((i) => i.type === "touch");
  const firstPaidAt = data?.first_paid_touch?.occurred_at ?? null;
  const linked = data ? linkedSystems(data.person.identities) : [];

  return (
    <div
      onClick={onClose}
      role="presentation"
      style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,.5)", zIndex: 50 }}
    >
      <aside
        role="dialog"
        aria-modal="true"
        aria-label="Lead details"
        onClick={(e) => e.stopPropagation()}
        style={{
          position: "fixed",
          top: 0,
          right: 0,
          bottom: 0,
          width: "min(560px, 92vw)",
          background: C.card,
          borderLeft: `1px solid ${C.border}`,
          boxShadow: "-12px 0 40px rgba(0,0,0,.45)",
          display: "flex",
          flexDirection: "column",
          color: C.text,
          fontFamily: "ui-sans-serif, system-ui, -apple-system, sans-serif",
        }}
      >
        {/* header */}
        <div style={{ padding: "16px 20px", borderBottom: `1px solid ${C.border}`, display: "flex", gap: 12, alignItems: "flex-start" }}>
          <span
            style={{
              width: 40,
              height: 40,
              flexShrink: 0,
              borderRadius: "50%",
              background: "#3c3489",
              color: "#cecbf6",
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
              fontSize: 14,
              fontWeight: 700,
            }}
          >
            {data ? initials(data.person.primary_email, data.person.primary_phone) : "…"}
          </span>
          <div style={{ minWidth: 0, flex: 1 }}>
            <div style={{ fontSize: 15, fontWeight: 600, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
              {data ? nameish(data.person.primary_email, data.person.primary_phone, data.person.id) : "Loading…"}
            </div>
            <div style={{ fontSize: 12, color: C.muted, marginTop: 2, overflowWrap: "anywhere" }}>
              {data
                ? [data.person.primary_email, data.person.primary_phone, linked.length ? `Linked: ${linked.join(", ")}` : null]
                    .filter(Boolean)
                    .join(" · ") || "No contact details"
                : ""}
            </div>
          </div>
          <div style={{ textAlign: "right", flexShrink: 0 }}>
            {data &&
              (data.revenue.length > 0 ? (
                data.revenue.map((r) => (
                  <div key={r.currency} style={{ fontSize: 14, fontWeight: 600, color: C.green }}>
                    {money(r.net_minor, r.currency)}
                  </div>
                ))
              ) : (
                <div style={{ fontSize: 12, color: C.faint }}>no revenue</div>
              ))}
            <div style={{ fontSize: 10, color: C.faint, marginTop: 2 }}>{data ? "lifetime net" : ""}</div>
          </div>
          <button
            onClick={onClose}
            aria-label="Close"
            style={{ background: "transparent", border: "none", color: C.muted, fontSize: 18, cursor: "pointer", padding: "0 0 0 6px", lineHeight: 1 }}
          >
            ✕
          </button>
        </div>

        {/* drawer tabs */}
        <div style={{ display: "flex", gap: 4, padding: "0 20px", borderBottom: `1px solid ${C.border}` }}>
          {DRAWER_TABS.map((t) => (
            <button
              key={t.id}
              onClick={() => setTab(t.id)}
              style={{
                background: "transparent",
                border: "none",
                borderBottom: `2px solid ${tab === t.id ? C.purple : "transparent"}`,
                color: tab === t.id ? C.text : C.muted,
                fontSize: 12,
                padding: "10px 10px",
                cursor: "pointer",
              }}
            >
              {t.label}
            </button>
          ))}
        </div>

        {/* body */}
        <div style={{ flex: 1, overflowY: "auto", padding: "12px 20px 24px" }}>
          {loading && <p style={{ color: C.muted, fontSize: 12, padding: "24px 0", textAlign: "center" }}>Loading journey…</p>}
          {error && (
            <p
              style={{
                color: C.red,
                fontSize: 12,
                background: "#3a1518",
                border: `1px solid ${C.red}`,
                borderRadius: 6,
                padding: "10px 12px",
                marginTop: 12,
              }}
            >
              {error}
            </p>
          )}

          {data && tab === "journey" && (
            <>
              {newestFirst.length === 0 ? (
                <p style={{ color: C.muted, fontSize: 12 }}>Nothing recorded yet.</p>
              ) : (
                newestFirst.map((item, idx) => (
                  <JourneyRow
                    key={idx}
                    item={item}
                    isFirstPaid={item.type === "touch" && firstPaidAt != null && item.occurred_at === firstPaidAt}
                  />
                ))
              )}
            </>
          )}

          {data && tab === "purchases" && (
            <>
              {purchases.length === 0 ? (
                <p style={{ color: C.muted, fontSize: 12 }}>No transactions recorded.</p>
              ) : (
                purchases.map((item, idx) => (
                  <JourneyRow key={idx} item={item} isFirstPaid={false} />
                ))
              )}
            </>
          )}

          {data && tab === "clicks" && (
            <>
              {clicks.length === 0 ? (
                <p style={{ color: C.muted, fontSize: 12 }}>No touches recorded.</p>
              ) : (
                clicks.map((item, idx) => (
                  <JourneyRow
                    key={idx}
                    item={item}
                    isFirstPaid={firstPaidAt != null && item.occurred_at === firstPaidAt}
                  />
                ))
              )}
            </>
          )}

          {data && tab === "identities" && (
            <table style={{ width: "100%", borderCollapse: "collapse" }}>
              <thead>
                <tr>
                  <th style={thStyle}>Kind</th>
                  <th style={thStyle}>Value</th>
                  {data.person.identities.some((i) => i.link_rule != null) && <th style={thStyle}>Link rule</th>}
                </tr>
              </thead>
              <tbody>
                {data.person.identities.length === 0 && <StatusRow colSpan={3}>No identities.</StatusRow>}
                {data.person.identities.map((i, idx) => (
                  <tr key={idx}>
                    <td style={{ ...tdStyle, color: C.muted, whiteSpace: "nowrap" }}>{i.kind}</td>
                    <td style={{ ...tdStyle, fontFamily: "ui-monospace, Menlo, monospace", overflowWrap: "anywhere" }}>{i.value}</td>
                    {data.person.identities.some((x) => x.link_rule != null) && (
                      <td style={{ ...tdStyle, color: C.muted }}>{i.link_rule ?? "—"}</td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </aside>
    </div>
  );
}

// ---------------------------------------------------------------- main client

type TopTab = "sales" | "leads";
type KindFilter = null | "sale" | "refund" | "installment";

export default function CrmClient() {
  const [tab, setTab] = useState<TopTab>("sales");
  const [drawerPerson, setDrawerPerson] = useState<string | null>(null);

  // ---- sales state
  const [kind, setKind] = useState<KindFilter>(null);
  const [rangeDays, setRangeDays] = useState<7 | 30 | 90>(30);
  const [salesPage, setSalesPage] = useState(1);
  const [salesSearchInput, setSalesSearchInput] = useState("");
  const [salesQ, setSalesQ] = useState("");
  const [sales, setSales] = useState<SalesResp | null>(null);
  const [salesLoading, setSalesLoading] = useState(false);
  const [salesError, setSalesError] = useState<string | null>(null);

  // ---- leads state
  const [leadsPage, setLeadsPage] = useState(1);
  const [leadsSearchInput, setLeadsSearchInput] = useState("");
  const [leadsQ, setLeadsQ] = useState("");
  const [leads, setLeads] = useState<LeadsResp | null>(null);
  const [leadsLoading, setLeadsLoading] = useState(false);
  const [leadsError, setLeadsError] = useState<string | null>(null);

  // debounce search boxes
  useEffect(() => {
    const t = setTimeout(() => {
      setSalesQ(salesSearchInput.trim());
      setSalesPage(1);
    }, 350);
    return () => clearTimeout(t);
  }, [salesSearchInput]);

  useEffect(() => {
    const t = setTimeout(() => {
      setLeadsQ(leadsSearchInput.trim());
      setLeadsPage(1);
    }, 350);
    return () => clearTimeout(t);
  }, [leadsSearchInput]);

  // fetch sales
  useEffect(() => {
    if (tab !== "sales") return;
    const ctrl = new AbortController();
    setSalesLoading(true);
    setSalesError(null);
    const to = new Date();
    const from = new Date(to.getTime() - rangeDays * 24 * 3600 * 1000);
    const p = new URLSearchParams({
      from: from.toISOString(),
      to: to.toISOString(),
      page: String(salesPage),
    });
    if (kind) p.set("kind", kind);
    if (salesQ) p.set("q", salesQ);
    fetch(`/api/crm/sales?${p.toString()}`, { signal: ctrl.signal })
      .then((r) => {
        if (!r.ok) throw new Error(String(r.status));
        return r.json();
      })
      .then((d: SalesResp) => {
        if (!ctrl.signal.aborted) {
          setSales(d);
          setSalesLoading(false);
        }
      })
      .catch(() => {
        if (!ctrl.signal.aborted) {
          setSalesError("Failed to load sales.");
          setSalesLoading(false);
        }
      });
    return () => ctrl.abort();
  }, [tab, kind, rangeDays, salesPage, salesQ]);

  // fetch leads
  useEffect(() => {
    if (tab !== "leads") return;
    const ctrl = new AbortController();
    setLeadsLoading(true);
    setLeadsError(null);
    const p = new URLSearchParams({ page: String(leadsPage) });
    if (leadsQ) p.set("q", leadsQ);
    fetch(`/api/crm/leads?${p.toString()}`, { signal: ctrl.signal })
      .then((r) => {
        if (!r.ok) throw new Error(String(r.status));
        return r.json();
      })
      .then((d: LeadsResp) => {
        if (!ctrl.signal.aborted) {
          setLeads(d);
          setLeadsLoading(false);
        }
      })
      .catch(() => {
        if (!ctrl.signal.aborted) {
          setLeadsError("Failed to load leads.");
          setLeadsLoading(false);
        }
      });
    return () => ctrl.abort();
  }, [tab, leadsPage, leadsQ]);

  const num = (v: number | string | null | undefined) => Number(v ?? 0);

  const chips: Array<{ label: string; value: KindFilter; count: number }> = sales
    ? [
        { label: "All", value: null, count: sales.total },
        { label: "Sales", value: "sale", count: num(sales.counts.sales) },
        { label: "Refunds", value: "refund", count: num(sales.counts.refunds) },
        { label: "Installments", value: "installment", count: num(sales.counts.installments) },
      ]
    : [
        { label: "All", value: null, count: 0 },
        { label: "Sales", value: "sale", count: 0 },
        { label: "Refunds", value: "refund", count: 0 },
        { label: "Installments", value: "installment", count: 0 },
      ];

  const nf = new Intl.NumberFormat("en");

  return (
    <div style={{ maxWidth: 1100 }}>
      <style>{`
        .crm-row:hover { background: #1f232c; }
        .crm-row { cursor: pointer; }
        .crm-input::placeholder { color: ${C.faint}; }
        .crm-input:focus { border-color: ${C.purple}; }
      `}</style>

      <h1 style={{ fontSize: 18, fontWeight: 600, margin: "0 0 14px", color: C.text }}>CRM</h1>

      {/* top-level tab bar */}
      <div style={{ display: "flex", gap: 2, borderBottom: `1px solid ${C.border}`, marginBottom: 14 }}>
        {(
          [
            { id: "sales" as const, label: "Sales" },
            { id: "leads" as const, label: "Leads" },
          ]
        ).map((t) => (
          <button
            key={t.id}
            onClick={() => setTab(t.id)}
            style={{
              background: "transparent",
              border: "none",
              borderBottom: `2px solid ${tab === t.id ? C.purple : "transparent"}`,
              color: tab === t.id ? C.text : C.muted,
              fontSize: 13,
              padding: "9px 14px",
              cursor: "pointer",
            }}
          >
            {t.label}
          </button>
        ))}
        <span
          aria-disabled="true"
          style={{
            borderBottom: "2px solid transparent",
            color: C.faint,
            fontSize: 13,
            padding: "9px 14px",
            cursor: "not-allowed",
            userSelect: "none",
          }}
        >
          Calls <span style={{ fontSize: 10, border: `1px solid ${C.border}`, borderRadius: 999, padding: "1px 6px", marginLeft: 4 }}>v0.2</span>
        </span>
      </div>

      {/* ------------------------------------------------ SALES tab */}
      {tab === "sales" && (
        <>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center", marginBottom: 12 }}>
            {chips.map((c) => (
              <button
                key={c.label}
                style={chipStyle(kind === c.value)}
                onClick={() => {
                  setKind(c.value);
                  setSalesPage(1);
                }}
              >
                {c.label} <span style={{ color: C.faint }}>{nf.format(c.count)}</span>
              </button>
            ))}
            <span style={{ flex: 1 }} />
            <div style={{ display: "flex", gap: 4 }}>
              {([7, 30, 90] as const).map((d) => (
                <button
                  key={d}
                  style={rangeBtnStyle(rangeDays === d)}
                  onClick={() => {
                    setRangeDays(d);
                    setSalesPage(1);
                  }}
                >
                  {d}d
                </button>
              ))}
            </div>
            <input
              className="crm-input"
              style={inputStyle}
              type="text"
              placeholder="Search by email…"
              value={salesSearchInput}
              onChange={(e) => setSalesSearchInput(e.target.value)}
              aria-label="Search sales by email"
            />
          </div>

          <div style={cardStyle}>
            <table style={{ width: "100%", borderCollapse: "collapse" }}>
              <thead>
                <tr>
                  <th style={thStyle}>Date</th>
                  <th style={thStyle}>Product</th>
                  <th style={thStyle}>Origin source</th>
                  <th style={thStyle}>Lead</th>
                  <th style={{ ...thStyle, textAlign: "right" }}>Price</th>
                  <th style={{ ...thStyle, textAlign: "right" }}>Refund</th>
                </tr>
              </thead>
              <tbody>
                {salesLoading && <StatusRow colSpan={6}>Loading sales…</StatusRow>}
                {salesError && !salesLoading && (
                  <StatusRow colSpan={6}>
                    <span style={{ color: C.red }}>{salesError}</span>
                  </StatusRow>
                )}
                {!salesLoading && !salesError && sales && sales.rows.length === 0 && (
                  <StatusRow colSpan={6}>No transactions in this range.</StatusRow>
                )}
                {!salesLoading &&
                  !salesError &&
                  sales?.rows.map((r) => {
                    const isRefund = r.kind === "refund";
                    return (
                      <tr
                        key={String(r.id)}
                        className="crm-row"
                        onClick={() => r.person_id && setDrawerPerson(r.person_id)}
                        title={r.person_id ? "Open lead details" : "No linked person"}
                      >
                        <td style={{ ...tdStyle, whiteSpace: "nowrap", color: C.muted }}>{ts(r.occurred_at)}</td>
                        <td style={{ ...tdStyle, ...ellipsis }}>{productLabel(r.line_items, r.kind)}</td>
                        <td style={{ ...tdStyle, ...ellipsis, color: C.muted }}>
                          {originLabel(r.origin_channel, r.origin_campaign)}
                        </td>
                        <td style={{ ...tdStyle, ...ellipsis }}>
                          <span style={{ color: C.blue }}>{r.email ?? "—"}</span>
                        </td>
                        <td style={{ ...tdStyle, textAlign: "right", whiteSpace: "nowrap", color: isRefund ? C.muted : C.green }}>
                          {isRefund ? "—" : money(r.amount_minor, r.currency)}
                        </td>
                        <td style={{ ...tdStyle, textAlign: "right", whiteSpace: "nowrap", color: isRefund ? C.red : C.faint }}>
                          {isRefund ? money(-Math.abs(num(r.amount_minor)), r.currency) : "—"}
                        </td>
                      </tr>
                    );
                  })}
              </tbody>
            </table>
            {sales && (
              <Pagination
                page={sales.page}
                pageSize={sales.page_size}
                total={sales.total}
                shown={sales.rows.length}
                onPage={setSalesPage}
              />
            )}
          </div>
        </>
      )}

      {/* ------------------------------------------------ LEADS tab */}
      {tab === "leads" && (
        <>
          <div style={{ display: "flex", gap: 8, alignItems: "center", marginBottom: 12 }}>
            <span style={{ flex: 1 }} />
            <input
              className="crm-input"
              style={inputStyle}
              type="text"
              placeholder="Search by email or phone…"
              value={leadsSearchInput}
              onChange={(e) => setLeadsSearchInput(e.target.value)}
              aria-label="Search leads"
            />
          </div>

          <div style={cardStyle}>
            <table style={{ width: "100%", borderCollapse: "collapse" }}>
              <thead>
                <tr>
                  <th style={thStyle}>Joined</th>
                  <th style={thStyle}>Lead</th>
                  <th style={thStyle}>Phone</th>
                  <th style={thStyle}>First source</th>
                  <th style={thStyle}>Last source</th>
                  <th style={thStyle}>Last touch</th>
                  <th style={{ ...thStyle, textAlign: "right" }}>Income</th>
                </tr>
              </thead>
              <tbody>
                {leadsLoading && <StatusRow colSpan={7}>Loading leads…</StatusRow>}
                {leadsError && !leadsLoading && (
                  <StatusRow colSpan={7}>
                    <span style={{ color: C.red }}>{leadsError}</span>
                  </StatusRow>
                )}
                {!leadsLoading && !leadsError && leads && leads.rows.length === 0 && (
                  <StatusRow colSpan={7}>No leads found.</StatusRow>
                )}
                {!leadsLoading &&
                  !leadsError &&
                  leads?.rows.map((r) => {
                    const net = r.net_minor == null ? null : num(r.net_minor);
                    return (
                      <tr key={r.id} className="crm-row" onClick={() => setDrawerPerson(r.id)} title="Open lead details">
                        <td style={{ ...tdStyle, whiteSpace: "nowrap", color: C.muted }}>{dateOnly(r.created_at)}</td>
                        <td style={{ ...tdStyle, ...ellipsis }}>
                          <span style={{ color: C.blue }}>{r.email ?? "—"}</span>
                        </td>
                        <td style={{ ...tdStyle, whiteSpace: "nowrap", color: C.muted }}>{r.phone ?? "—"}</td>
                        <td style={{ ...tdStyle, ...ellipsis, color: C.muted }}>
                          {originLabel(r.first_channel, r.first_campaign)}
                        </td>
                        <td style={{ ...tdStyle, ...ellipsis, color: C.muted }}>
                          {originLabel(r.last_channel, r.last_campaign)}
                        </td>
                        <td style={{ ...tdStyle, whiteSpace: "nowrap", color: C.muted }}>{ts(r.last_touch_at)}</td>
                        <td
                          style={{
                            ...tdStyle,
                            textAlign: "right",
                            whiteSpace: "nowrap",
                            color: net != null && net > 0 ? C.green : C.faint,
                          }}
                        >
                          {net != null ? money(net, r.currency) : "—"}
                        </td>
                      </tr>
                    );
                  })}
              </tbody>
            </table>
            {leads && (
              <Pagination
                page={leads.page}
                pageSize={leads.page_size}
                total={leads.total}
                shown={leads.rows.length}
                onPage={setLeadsPage}
              />
            )}
          </div>
        </>
      )}

      {drawerPerson && <Drawer personId={drawerPerson} onClose={() => setDrawerPerson(null)} />}
    </div>
  );
}
