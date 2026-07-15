import { createHmac, timingSafeEqual } from "crypto";

// Journey token: base64url(anonymous_id + "." + session_id + "." + hmac)
// Spec §5.1 — signed so it can't be forged into someone else's journey.

const SECRET = () => {
  const s = process.env.JOURNEY_TOKEN_SECRET;
  if (!s) throw new Error("JOURNEY_TOKEN_SECRET not set");
  return s;
};

function hmac(payload: string): string {
  return createHmac("sha256", SECRET()).update(payload).digest("base64url");
}

export function signJourneyToken(anonymousId: string, sessionId: string): string {
  const payload = `${anonymousId}.${sessionId}`;
  return Buffer.from(`${payload}.${hmac(payload)}`).toString("base64url");
}

export function verifyJourneyToken(
  token: string
): { anonymousId: string; sessionId: string } | null {
  try {
    const decoded = Buffer.from(token, "base64url").toString("utf8");
    const parts = decoded.split(".");
    if (parts.length !== 3) return null;
    const [anonymousId, sessionId, sig] = parts;
    const expected = hmac(`${anonymousId}.${sessionId}`);
    const a = Buffer.from(sig);
    const b = Buffer.from(expected);
    if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
    return { anonymousId, sessionId };
  } catch {
    return null;
  }
}
