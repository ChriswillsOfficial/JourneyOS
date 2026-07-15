import { NextRequest, NextResponse } from "next/server";
import { signJourneyToken } from "@/lib/token";

export const runtime = "nodejs";

// spec §5.1 / §6 — the tracker fetches a server-signed journey token here once
// per session and stores it in the aj_tok cookie for hidden-field decoration.
// Signing stays server-side so tokens can't be forged into someone else's journey.

// Same origin allowlist logic as /api/collect: env ALLOWED_ORIGINS is a
// comma-separated list of registrable domains; unset = allow all (dev mode).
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
    "Access-Control-Allow-Methods": "GET, OPTIONS",
    "Access-Control-Allow-Headers": "content-type",
  };
}

// Matches the collect schema's id constraints (8-64 chars); dots are excluded
// because the token payload is dot-delimited (see @/lib/token).
const ID_RE = /^[A-Za-z0-9_-]{8,64}$/;

export async function OPTIONS(req: NextRequest) {
  return new NextResponse(null, { status: 204, headers: corsHeaders(req) });
}

export async function GET(req: NextRequest) {
  const headers = corsHeaders(req);
  try {
    if (!allowedOrigin(req)) {
      return NextResponse.json({ ok: false }, { status: 403, headers });
    }
    const anon = req.nextUrl.searchParams.get("anon") ?? "";
    const session = req.nextUrl.searchParams.get("session") ?? "";
    if (!ID_RE.test(anon) || !ID_RE.test(session)) {
      return NextResponse.json({ ok: false }, { status: 400, headers });
    }
    const token = signJourneyToken(anon, session);
    return NextResponse.json({ token }, { headers });
  } catch {
    // e.g. JOURNEY_TOKEN_SECRET unset — fail without leaking details
    return NextResponse.json({ ok: false }, { status: 500, headers });
  }
}
