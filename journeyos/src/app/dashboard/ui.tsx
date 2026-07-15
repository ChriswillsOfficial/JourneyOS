"use client";

import { useCallback, useEffect, useState } from "react";
import { shellColors } from "@/components/Shell";

// Client half of the /dashboard page. Fetches GET /api/reports/overview
// with from/to ISO params and renders KPI cards, a daily net-revenue bar
// chart (primary currency only), revenue by source, and the funnel.

interface MoneyRow {
  currency: string;
  gross_minor: number | string;
  refunded_minor: number | string;
  net_minor: number | string;
  charge_count: number | string;
}

interface DailyRow {
  day: string;
  currency: string;
  net_minor: number | string;
}

interface SourceRow {
  channel: string;
  currency: string;
  net_minor: number | string;
}

interface Overview {
  money: MoneyRow[];
  registrations: number;
  visitors: number;
  buyers: number;
  daily: DailyRow[];
  by_source: SourceRow[];
  funnel: {
    visitors: number | string;
    registrations: number | string;
    buyers: number | string;
  };
}

const RANGES = [
  { key: "7d", label: "7d", days: 7 },
  { key: "30d", label: "30d", days: 30 },
  { key: "90d", label: "90d", days: 90 },
] as const;

type RangeKey = (typeof RANGES)[number]["key"];

const CHART_PURPLE = "#534ab7";

const SOURCE_COLORS: Record<string, string> = {
  meta: "#378add",
  google: "#1d9e75",
};
const SOURCE_OTHER = "#888780";

function sourceColor(channel: string): string {
  return SOURCE_COLORS[channel.toLowerCase()] ?? SOURCE_OTHER;
}

function money(minor: number | string, currency: string): string {
  const n = Number(minor) / 100;
  try {
    return new Intl.NumberFormat("en-US", {
      style: "currency",
      currency: currency.toUpperCase(),
      maximumFractionDigits: 0,
    }).format(n);
  } catch {
    return `${currency.toUpperCase()} ${new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 }).format(n)}`;
  }
}

function int(n: number | string): string {
  return new Intl.NumberFormat("en-US").format(Math.round(Number(n)));
}

function pct(num: number, den: number): string {
  if (!den) return "—";
  return `${((num / den) * 100).toFixed(1)}%`;
}

const cardStyle: React.CSSProperties = {
  background: shellColors.card,
  border: `1px solid ${shellColors.border}`,
  borderRadius: 8,
  padding: "14px 16px",
};

const labelStyle: React.CSSProperties = {
  fontSize: 11,
  color: shellColors.muted,
  textTransform: "uppercase",
  letterSpacing: 0.5,
  marginBottom: 6,
};

const valueStyle: React.CSSProperties = {
  fontSize: 19,
  fontWeight: 600,
  color: shellColors.text,
};

const subStyle: React.CSSProperties = {
  fontSize: 11,
  color: shellColors.faint,
  marginTop: 4,
};

function Kpi({
  label,
  value,
  sub,
  subColor,
}: {
  label: string;
  value: string;
  sub?: string;
  subColor?: string;
}) {
  return (
    <div style={{ ...cardStyle, flex: 1, minWidth: 0 }}>
      <div style={labelStyle}>{label}</div>
      <div style={valueStyle}>{value}</div>
      {sub ? <div style={{ ...subStyle, color: subColor ?? shellColors.faint }}>{sub}</div> : null}
    </div>
  );
}

export default function DashboardClient() {
  const [range, setRange] = useState<RangeKey>("30d");
  const [data, setData] = useState<Overview | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (r: RangeKey) => {
    setLoading(true);
    setError(null);
    const days = RANGES.find((x) => x.key === r)!.days;
    const to = new Date();
    const from = new Date(to.getTime() - days * 24 * 3600 * 1000);
    try {
      const res = await fetch(
        `/api/reports/overview?from=${encodeURIComponent(from.toISOString())}&to=${encodeURIComponent(to.toISOString())}`,
        { cache: "no-store" }
      );
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      setData((await res.json()) as Overview);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load");
      setData(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load(range);
  }, [range, load]);

  // Money grouped by currency, sorted by net desc; primary = largest net.
  const moneyRows = (data?.money ?? [])
    .slice()
    .sort((a, b) => Number(b.net_minor) - Number(a.net_minor));
  const primary = moneyRows[0] ?? null;
  const primaryCcy = primary?.currency ?? null;
  const extraCurrencies = moneyRows.length - 1;

  const hasAnyData =
    !!data &&
    (moneyRows.length > 0 || data.visitors > 0 || data.registrations > 0 || data.buyers > 0);

  const dailyPrimary = (data?.daily ?? []).filter((d) => d.currency === primaryCcy);
  const maxDaily = Math.max(1, ...dailyPrimary.map((d) => Math.max(0, Number(d.net_minor))));

  const sourcesPrimary = (data?.by_source ?? [])
    .filter((s) => s.currency === primaryCcy)
    .sort((a, b) => Number(b.net_minor) - Number(a.net_minor));
  const maxSource = Math.max(1, ...sourcesPrimary.map((s) => Math.max(0, Number(s.net_minor))));

  const fVisitors = Number(data?.funnel?.visitors ?? 0);
  const fRegs = Number(data?.funnel?.registrations ?? 0);
  const fBuyers = Number(data?.funnel?.buyers ?? 0);

  const fmtDay = (iso: string) => {
    const d = new Date(iso);
    return d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
  };

  return (
    <div>
      {/* Toolbar */}
      <div style={{ display: "flex", alignItems: "center", gap: 12, marginBottom: 18, flexWrap: "wrap" }}>
        <h1 style={{ fontSize: 17, fontWeight: 600, margin: 0, marginRight: "auto" }}>Overview</h1>

        <select
          disabled
          title="More models in v0.2"
          style={{
            background: shellColors.cardAlt,
            color: shellColors.muted,
            border: `1px solid ${shellColors.border}`,
            borderRadius: 6,
            fontSize: 12,
            padding: "5px 8px",
          }}
        >
          <option>Last non-direct</option>
        </select>

        {primaryCcy ? (
          <span
            style={{
              fontSize: 11,
              fontWeight: 600,
              color: shellColors.purple,
              background: shellColors.cardAlt,
              border: `1px solid ${shellColors.border}`,
              borderRadius: 6,
              padding: "5px 8px",
              letterSpacing: 0.5,
            }}
          >
            {primaryCcy.toUpperCase()}
          </span>
        ) : null}

        <div style={{ display: "flex", border: `1px solid ${shellColors.border}`, borderRadius: 6, overflow: "hidden" }}>
          {RANGES.map((r) => (
            <button
              key={r.key}
              onClick={() => setRange(r.key)}
              style={{
                background: range === r.key ? shellColors.cardAlt : "transparent",
                color: range === r.key ? shellColors.text : shellColors.muted,
                border: "none",
                fontSize: 12,
                padding: "6px 12px",
                cursor: "pointer",
              }}
            >
              {r.label}
            </button>
          ))}
        </div>
      </div>

      {loading ? (
        <div style={{ ...cardStyle, color: shellColors.muted, fontSize: 13 }}>Loading…</div>
      ) : error ? (
        <div style={{ ...cardStyle, color: shellColors.red, fontSize: 13 }}>
          Failed to load overview ({error}).{" "}
          <button
            onClick={() => void load(range)}
            style={{
              background: "transparent",
              border: `1px solid ${shellColors.border}`,
              borderRadius: 6,
              color: shellColors.text,
              fontSize: 12,
              padding: "3px 10px",
              cursor: "pointer",
              marginLeft: 8,
            }}
          >
            Retry
          </button>
        </div>
      ) : !hasAnyData ? (
        <div style={{ ...cardStyle, color: shellColors.muted, fontSize: 13, textAlign: "center", padding: "40px 16px" }}>
          No data yet — install the tracker to start collecting
        </div>
      ) : (
        <>
          {/* KPI row */}
          <div style={{ display: "flex", gap: 12, marginBottom: 12, flexWrap: "wrap" }}>
            <Kpi
              label="Gross revenue"
              value={primary ? money(primary.gross_minor, primary.currency) : "—"}
              sub={extraCurrencies > 0 ? `+${extraCurrencies} more ${extraCurrencies === 1 ? "currency" : "currencies"}` : undefined}
            />
            <Kpi
              label="Net collected"
              value={primary ? money(primary.net_minor, primary.currency) : "—"}
              sub={
                primary && Number(primary.refunded_minor) > 0
                  ? `−${money(primary.refunded_minor, primary.currency)} refunded`
                  : "No refunds"
              }
              subColor={primary && Number(primary.refunded_minor) > 0 ? shellColors.red : undefined}
            />
            <Kpi
              label="Registrations"
              value={int(data!.registrations)}
              sub={`${pct(data!.registrations, data!.visitors)} of visitors`}
            />
            <Kpi
              label="Buyers"
              value={int(data!.buyers)}
              sub={`${int(moneyRows.reduce((n, m) => n + Number(m.charge_count), 0))} charges`}
            />
          </div>

          {/* Per-currency breakdown when multiple currencies exist */}
          {extraCurrencies > 0 ? (
            <div style={{ ...cardStyle, marginBottom: 12, padding: "10px 16px" }}>
              <div style={labelStyle}>All currencies (net)</div>
              <div style={{ display: "flex", gap: 18, flexWrap: "wrap" }}>
                {moneyRows.map((m) => (
                  <span key={m.currency} style={{ fontSize: 12, color: shellColors.muted }}>
                    <span style={{ color: shellColors.text, fontWeight: 600 }}>{money(m.net_minor, m.currency)}</span>{" "}
                    {m.currency.toUpperCase()} · {int(m.charge_count)} charges
                  </span>
                ))}
              </div>
            </div>
          ) : null}

          {/* Daily net revenue chart (primary currency only) */}
          <div style={{ ...cardStyle, marginBottom: 12 }}>
            <div style={labelStyle}>
              Daily net revenue{primaryCcy ? ` (${primaryCcy.toUpperCase()})` : ""}
            </div>
            {dailyPrimary.length === 0 ? (
              <div style={{ fontSize: 12, color: shellColors.faint, padding: "24px 0" }}>
                No transactions in this period
              </div>
            ) : (
              <>
                <div style={{ display: "flex", alignItems: "flex-end", gap: 3, height: 120 }}>
                  {dailyPrimary.map((d) => {
                    const v = Math.max(0, Number(d.net_minor));
                    const h = Math.max(v > 0 ? 3 : 1, Math.round((v / maxDaily) * 120));
                    return (
                      <div
                        key={d.day}
                        title={`${fmtDay(d.day)}: ${money(d.net_minor, d.currency)}`}
                        style={{
                          flex: 1,
                          height: h,
                          background: v > 0 ? CHART_PURPLE : shellColors.border,
                          borderRadius: "3px 3px 0 0",
                          minWidth: 2,
                        }}
                      />
                    );
                  })}
                </div>
                <div style={{ display: "flex", justifyContent: "space-between", marginTop: 6, fontSize: 11, color: shellColors.faint }}>
                  <span>{fmtDay(dailyPrimary[0].day)}</span>
                  <span>{fmtDay(dailyPrimary[dailyPrimary.length - 1].day)}</span>
                </div>
              </>
            )}
          </div>

          {/* Two-column row */}
          <div style={{ display: "flex", gap: 12, flexWrap: "wrap" }}>
            {/* Revenue by source */}
            <div style={{ ...cardStyle, flex: 1, minWidth: 280 }}>
              <div style={labelStyle}>
                Revenue by source{primaryCcy ? ` (${primaryCcy.toUpperCase()})` : ""}
              </div>
              {sourcesPrimary.length === 0 ? (
                <div style={{ fontSize: 12, color: shellColors.faint, padding: "16px 0" }}>
                  No attributed revenue in this period
                </div>
              ) : (
                sourcesPrimary.map((s) => {
                  const v = Math.max(0, Number(s.net_minor));
                  return (
                    <div key={s.channel} style={{ marginBottom: 12 }}>
                      <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12, marginBottom: 4 }}>
                        <span style={{ color: shellColors.text }}>{s.channel}</span>
                        <span style={{ color: shellColors.muted }}>{money(s.net_minor, s.currency)}</span>
                      </div>
                      <div style={{ height: 6, background: shellColors.cardAlt, borderRadius: 3, overflow: "hidden" }}>
                        <div
                          style={{
                            width: `${Math.max(v > 0 ? 2 : 0, Math.round((v / maxSource) * 100))}%`,
                            height: "100%",
                            background: sourceColor(s.channel),
                            borderRadius: 3,
                          }}
                        />
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            {/* Funnel */}
            <div style={{ ...cardStyle, flex: 1, minWidth: 280 }}>
              <div style={labelStyle}>Funnel this period</div>
              {[
                { label: "Visitors", value: fVisitors, rate: null as string | null },
                { label: "Registrations", value: fRegs, rate: pct(fRegs, fVisitors) },
                { label: "Buyers", value: fBuyers, rate: pct(fBuyers, fRegs) },
              ].map((step, i) => (
                <div
                  key={step.label}
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "baseline",
                    padding: "9px 0",
                    borderTop: i > 0 ? `1px solid ${shellColors.border}` : "none",
                  }}
                >
                  <span style={{ fontSize: 12, color: shellColors.muted }}>
                    {i > 0 ? <span style={{ color: shellColors.faint, marginRight: 6 }}>→</span> : null}
                    {step.label}
                  </span>
                  <span>
                    <span style={{ fontSize: 15, fontWeight: 600, color: shellColors.text }}>{int(step.value)}</span>
                    {step.rate ? (
                      <span style={{ fontSize: 11, color: shellColors.green, marginLeft: 8 }}>{step.rate}</span>
                    ) : null}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </>
      )}
    </div>
  );
}
