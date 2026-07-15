"use client";

import { useEffect, useMemo, useState, type CSSProperties } from "react";
import { shellColors as c } from "@/components/Shell";

// Client half of /webinar: per-session comparison table fed by
// GET /api/reports/webinar?from=&to= (see src/lib/queries.ts webinarReport()).
// Attendance metrics (show-up rate etc.) are v0.2 — listed as pending, never faked.

interface SessionRow {
  session_label: string;
  registrations: number | string; // pg COUNT() arrives as string
  buyers: number | string;
  net_minor: number | string;
}

interface ApiResponse {
  sessions: SessionRow[];
  attendance_available: boolean;
}

interface Col {
  label: string;
  registrations: number;
  buyers: number;
  netMinor: number;
  rate: number | null; // buyers / registrations, null when no registrations
  isTotal: boolean;
}

const RANGES = [
  { key: "7d", label: "7d", days: 7 },
  { key: "30d", label: "30d", days: 30 },
  { key: "90d", label: "90d", days: 90 },
] as const;

type RangeKey = (typeof RANGES)[number]["key"];

const numberFmt = new Intl.NumberFormat("en", { maximumFractionDigits: 0 });

function formatMoney(minor: number): string {
  // Mixed currencies: format the major-unit sum without a currency symbol.
  return numberFmt.format(Math.round(minor / 100));
}

const cellBase: CSSProperties = {
  padding: "9px 14px",
  borderBottom: `1px solid ${c.border}`,
  fontSize: 12,
  textAlign: "right",
  whiteSpace: "nowrap",
};

const headCell: CSSProperties = {
  ...cellBase,
  color: c.muted,
  fontWeight: 600,
  textTransform: "uppercase",
  letterSpacing: "0.05em",
  fontSize: 11,
  background: c.cardAlt,
};

const rowLabelCell: CSSProperties = {
  ...cellBase,
  textAlign: "left",
  color: c.muted,
  fontWeight: 500,
};

export default function WebinarClient() {
  const [range, setRange] = useState<RangeKey>("30d");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [data, setData] = useState<ApiResponse | null>(null);

  useEffect(() => {
    const days = RANGES.find((r) => r.key === range)?.days ?? 30;
    const to = new Date();
    const from = new Date(to.getTime() - days * 24 * 3600 * 1000);
    const ac = new AbortController();
    setLoading(true);
    setError(null);
    fetch(
      `/api/reports/webinar?from=${encodeURIComponent(from.toISOString())}&to=${encodeURIComponent(to.toISOString())}`,
      { signal: ac.signal }
    )
      .then(async (res) => {
        if (!res.ok) throw new Error(`Report failed (${res.status}).`);
        setData((await res.json()) as ApiResponse);
      })
      .catch((e: unknown) => {
        if (ac.signal.aborted) return;
        setData(null);
        setError(e instanceof Error ? e.message : "Network error — is the API reachable?");
      })
      .finally(() => {
        if (!ac.signal.aborted) setLoading(false);
      });
    return () => ac.abort();
  }, [range]);

  const cols: Col[] = useMemo(() => {
    if (!data) return [];
    const sessions: Col[] = data.sessions.map((s) => {
      const registrations = Number(s.registrations) || 0;
      const buyers = Number(s.buyers) || 0;
      return {
        label: s.session_label,
        registrations,
        buyers,
        netMinor: Number(s.net_minor) || 0,
        rate: registrations > 0 ? buyers / registrations : null,
        isTotal: false,
      };
    });
    const totalRegs = sessions.reduce((a, s) => a + s.registrations, 0);
    const totalBuyers = sessions.reduce((a, s) => a + s.buyers, 0);
    const totalNet = sessions.reduce((a, s) => a + s.netMinor, 0);
    return [
      ...sessions,
      {
        label: "All",
        registrations: totalRegs,
        buyers: totalBuyers,
        netMinor: totalNet,
        rate: totalRegs > 0 ? totalBuyers / totalRegs : null,
        isTotal: true,
      },
    ];
  }, [data]);

  // All-sessions average conversion rate (pooled: total buyers / total registrations).
  const avgRate = cols.length > 0 ? cols[cols.length - 1].rate : null;

  function rateColor(col: Col): string {
    if (col.isTotal || col.rate == null || avgRate == null || avgRate === 0) return c.text;
    if (col.rate > avgRate) return c.green;
    if (col.rate < avgRate * 0.8) return c.red; // below average by >20% relative
    return c.text;
  }

  const isEmpty = !loading && !error && data != null && data.sessions.length === 0;

  return (
    <div style={{ maxWidth: 1100 }}>
      {/* Toolbar */}
      <div style={{ display: "flex", alignItems: "center", gap: 12, marginBottom: 18, flexWrap: "wrap" }}>
        <h1 style={{ fontSize: 17, fontWeight: 600, margin: 0, marginRight: "auto", color: c.text }}>
          Webinar funnel
        </h1>
        <div
          style={{
            display: "inline-flex",
            border: `1px solid ${c.border}`,
            borderRadius: 6,
            overflow: "hidden",
            background: c.card,
          }}
        >
          {RANGES.map((r) => (
            <button
              key={r.key}
              type="button"
              onClick={() => setRange(r.key)}
              style={{
                padding: "6px 14px",
                fontSize: 12,
                border: "none",
                borderLeft: r.key === "7d" ? "none" : `1px solid ${c.border}`,
                cursor: "pointer",
                background: range === r.key ? c.cardAlt : "transparent",
                color: range === r.key ? c.text : c.muted,
                fontWeight: range === r.key ? 600 : 400,
              }}
            >
              {r.label}
            </button>
          ))}
        </div>
        <select
          disabled
          title="Conversion-date view in v0.2"
          value="cohort"
          style={{
            padding: "6px 10px",
            fontSize: 12,
            borderRadius: 6,
            border: `1px solid ${c.border}`,
            background: c.card,
            color: c.faint,
            cursor: "not-allowed",
          }}
        >
          <option value="cohort">Date basis: cohort</option>
        </select>
      </div>

      {/* States */}
      {loading && (
        <div style={{ background: c.card, border: `1px solid ${c.border}`, borderRadius: 8, padding: 24, fontSize: 12, color: c.muted }}>
          Loading webinar report…
        </div>
      )}
      {!loading && error && (
        <div style={{ background: c.card, border: `1px solid ${c.border}`, borderLeft: `3px solid ${c.red}`, borderRadius: 8, padding: 24, fontSize: 12, color: c.red }}>
          {error}
        </div>
      )}
      {isEmpty && (
        <div style={{ background: c.card, border: `1px solid ${c.border}`, borderRadius: 8, padding: 24, fontSize: 12, color: c.muted }}>
          No registrations in this period
        </div>
      )}

      {/* Comparison table */}
      {!loading && !error && data != null && data.sessions.length > 0 && (
        <>
          <div
            style={{
              background: c.card,
              border: `1px solid ${c.border}`,
              borderRadius: 8,
              overflowX: "auto",
            }}
          >
            <table style={{ borderCollapse: "collapse", width: "100%", minWidth: 480 }}>
              <thead>
                <tr>
                  <th style={{ ...headCell, textAlign: "left" }}>Metric</th>
                  {cols.map((col) => (
                    <th
                      key={col.label}
                      style={{
                        ...headCell,
                        color: col.isTotal ? c.text : c.muted,
                        borderLeft: col.isTotal ? `1px solid ${c.border}` : undefined,
                      }}
                    >
                      {col.label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td style={rowLabelCell}>Registrations</td>
                  {cols.map((col) => (
                    <td key={col.label} style={{ ...cellBase, color: c.text, borderLeft: col.isTotal ? `1px solid ${c.border}` : undefined, fontWeight: col.isTotal ? 600 : 400 }}>
                      {numberFmt.format(Math.round(col.registrations))}
                    </td>
                  ))}
                </tr>
                <tr>
                  <td style={rowLabelCell}>Buyers</td>
                  {cols.map((col) => (
                    <td key={col.label} style={{ ...cellBase, color: c.text, borderLeft: col.isTotal ? `1px solid ${c.border}` : undefined, fontWeight: col.isTotal ? 600 : 400 }}>
                      {numberFmt.format(Math.round(col.buyers))}
                    </td>
                  ))}
                </tr>
                <tr>
                  <td style={rowLabelCell}>Reg → buyer rate (%)</td>
                  {cols.map((col) => (
                    <td
                      key={col.label}
                      style={{
                        ...cellBase,
                        color: rateColor(col),
                        borderLeft: col.isTotal ? `1px solid ${c.border}` : undefined,
                        fontWeight: col.isTotal ? 600 : 500,
                      }}
                    >
                      {col.rate == null ? "—" : `${(col.rate * 100).toFixed(1)}%`}
                    </td>
                  ))}
                </tr>
                <tr>
                  <td style={{ ...rowLabelCell, borderBottom: "none" }}>Net revenue*</td>
                  {cols.map((col) => (
                    <td
                      key={col.label}
                      style={{
                        ...cellBase,
                        borderBottom: "none",
                        color: c.text,
                        borderLeft: col.isTotal ? `1px solid ${c.border}` : undefined,
                        fontWeight: col.isTotal ? 600 : 400,
                      }}
                    >
                      {formatMoney(col.netMinor)}
                    </td>
                  ))}
                </tr>
              </tbody>
            </table>
          </div>
          <p style={{ fontSize: 11, color: c.faint, margin: "8px 2px 0" }}>
            * mixed currencies summed; per-currency split lands with FX support
          </p>
        </>
      )}

      {/* Pending attendance metrics — never faked */}
      {!loading && !error && data != null && !data.attendance_available && (
        <section
          style={{
            marginTop: 20,
            background: c.card,
            border: `1px dashed ${c.border}`,
            borderRadius: 8,
            padding: "14px 16px",
          }}
        >
          <div
            style={{
              fontSize: 11,
              fontWeight: 600,
              textTransform: "uppercase",
              letterSpacing: "0.05em",
              color: c.faint,
              marginBottom: 6,
            }}
          >
            Attendance metrics — pending
          </div>
          <p style={{ fontSize: 12, color: c.muted, margin: 0 }}>
            Show-up rate, 10-minute viewers, CTA observed — awaiting webinar platform integration (v0.2)
          </p>
        </section>
      )}
    </div>
  );
}
