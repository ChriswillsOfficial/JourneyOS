import type { ReactNode } from "react";

// Shared dark app shell (Hyros-like). Pure CSS, no UI libraries.
// Pages render inside <Shell active="...">.

const NAV = [
  { href: "/dashboard", label: "Overview", icon: "▦" },
  { href: "/webinar", label: "Webinar funnel", icon: "▶" },
  { href: "/crm", label: "CRM", icon: "☰" },
  { href: "/timeline", label: "Journeys", icon: "→" },
];

export const shellColors = {
  bg: "#14161c",
  sidebar: "#101218",
  card: "#1b1e26",
  cardAlt: "#232733",
  border: "#2a2d36",
  text: "#e8e6e1",
  muted: "#9a9da8",
  faint: "#565964",
  purple: "#7f77dd",
  green: "#5dcaa5",
  red: "#f09595",
  blue: "#85b7eb",
};

export default function Shell({ active, children }: { active: string; children: ReactNode }) {
  return (
    <div style={{ display: "flex", minHeight: "100vh", background: shellColors.bg, color: shellColors.text, fontFamily: "ui-sans-serif, system-ui, -apple-system, sans-serif" }}>
      <aside style={{ width: 180, flexShrink: 0, background: shellColors.sidebar, borderRight: `1px solid ${shellColors.border}`, padding: "16px 10px" }}>
        <div style={{ fontWeight: 600, fontSize: 15, padding: "0 10px 18px", color: shellColors.text }}>
          <span style={{ color: shellColors.purple, marginRight: 6 }}>◆</span>JourneyOS
        </div>
        <nav>
          {NAV.map((n) => (
            <a
              key={n.href}
              href={n.href}
              style={{
                display: "block",
                padding: "8px 10px",
                marginBottom: 2,
                borderRadius: 6,
                fontSize: 13,
                textDecoration: "none",
                color: active === n.href ? shellColors.text : shellColors.muted,
                background: active === n.href ? shellColors.cardAlt : "transparent",
              }}
            >
              <span style={{ marginRight: 8, color: active === n.href ? shellColors.purple : shellColors.faint }}>{n.icon}</span>
              {n.label}
            </a>
          ))}
        </nav>
        <div style={{ position: "absolute" as const, bottom: 16, fontSize: 11, color: shellColors.faint, padding: "0 10px" }}>v0.1</div>
      </aside>
      <main style={{ flex: 1, padding: "20px 24px", minWidth: 0 }}>{children}</main>
    </div>
  );
}
