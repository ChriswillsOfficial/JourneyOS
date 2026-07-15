// Normalization utilities (spec §3 conventions, doc 03 §2)

export function normalizeEmail(email: unknown): string | null {
  if (typeof email !== "string") return null;
  const e = email.trim().toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e) ? e : null;
}

/** Best-effort E.164. Returns null rather than guessing a country code. */
export function normalizePhone(phone: unknown, defaultCountryPrefix?: string): string | null {
  if (typeof phone !== "string") return null;
  let p = phone.replace(/[\s\-().]/g, "");
  if (p.startsWith("00")) p = "+" + p.slice(2);
  if (!p.startsWith("+") && defaultCountryPrefix && /^\d{7,15}$/.test(p)) {
    p = defaultCountryPrefix + p.replace(/^0+/, "");
  }
  return /^\+\d{7,15}$/.test(p) ? p : null;
}

export interface Utm {
  source?: string;
  medium?: string;
  campaign?: string;
  term?: string;
  content?: string;
  raw_query?: string;
}
export interface ClickIds {
  fbclid?: string;
  fbc?: string;
  fbp?: string;
  gclid?: string;
  gbraid?: string;
  wbraid?: string;
}

export function parseAcquisition(url: string): { utm: Utm; clickIds: ClickIds } {
  const utm: Utm = {};
  const clickIds: ClickIds = {};
  try {
    const u = new URL(url);
    const q = u.searchParams;
    utm.raw_query = u.search || undefined;
    for (const k of ["source", "medium", "campaign", "term", "content"] as const) {
      const v = q.get(`utm_${k}`);
      if (v) utm[k] = v;
    }
    for (const k of ["fbclid", "gclid", "gbraid", "wbraid"] as const) {
      const v = q.get(k);
      if (v) clickIds[k] = v;
    }
  } catch {
    /* invalid URL — return empty */
  }
  return { utm, clickIds };
}

/** Classify a session's acquisition into a touch, or null if not touch-worthy (spec §5.2, doc 04 §4). */
export function classifyTouch(
  utm: Utm,
  clickIds: ClickIds,
  referrer: string | null
): { touch_type: string; channel: string } | null {
  if (clickIds.fbclid || clickIds.fbc) return { touch_type: "paid_click", channel: "meta" };
  if (clickIds.gclid || clickIds.gbraid || clickIds.wbraid)
    return { touch_type: "paid_click", channel: "google" };
  const medium = (utm.medium ?? "").toLowerCase();
  const source = (utm.source ?? "").toLowerCase();
  if (["cpc", "ppc", "paid", "paid_social"].includes(medium))
    return { touch_type: "paid_click", channel: source || "paid" };
  if (medium === "email") return { touch_type: "email_click", channel: "email" };
  if (medium === "sms") return { touch_type: "sms_click", channel: "sms" };
  if (source || medium) return { touch_type: "organic_click", channel: source || medium };
  if (referrer) {
    try {
      const host = new URL(referrer).hostname;
      const own = (process.env.OWN_DOMAINS ?? "").split(",").map((d) => d.trim());
      if (own.some((d) => d && host.endsWith(d))) return null; // internal navigation
      return { touch_type: "referral", channel: host };
    } catch {
      return null;
    }
  }
  // Pure direct: visible as a session but NOT an acquisition touch —
  // direct never overwrites a known source (doc 04 §6).
  return { touch_type: "direct", channel: "direct" };
}
