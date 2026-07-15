import { NextRequest, NextResponse } from "next/server";

// Basic-auth guard for the admin timeline (spec §5.5: admin-only, basic auth
// acceptable for v0.1 — noted as debt). Applies to /timeline and /api/timeline.
//
// Behaviour:
//   - ADMIN_USER + ADMIN_PASS set  -> require matching Basic credentials.
//   - unset in non-production      -> skip (local dev convenience).
//   - unset in production          -> fail closed (503), never open.

/** Constant-time string comparison (edge runtime has no node:crypto.timingSafeEqual). */
function timingSafeEqualStr(a: string, b: string): boolean {
  const enc = new TextEncoder();
  const ab = enc.encode(a);
  const bb = enc.encode(b);
  let diff = ab.length ^ bb.length;
  const len = Math.max(ab.length, bb.length);
  for (let i = 0; i < len; i++) {
    diff |= (ab[i] ?? 0) ^ (bb[i] ?? 0);
  }
  return diff === 0;
}

function unauthorized(): NextResponse {
  return new NextResponse("Authentication required", {
    status: 401,
    headers: { "WWW-Authenticate": 'Basic realm="JourneyOS admin", charset="UTF-8"' },
  });
}

export function middleware(req: NextRequest): NextResponse {
  const user = process.env.ADMIN_USER;
  const pass = process.env.ADMIN_PASS;

  if (!user || !pass) {
    if (process.env.NODE_ENV === "production") {
      // Never expose the admin surface unauthenticated in production.
      return new NextResponse("Admin auth not configured", { status: 503 });
    }
    return NextResponse.next(); // local dev without creds
  }

  const header = req.headers.get("authorization") ?? "";
  if (!header.startsWith("Basic ")) return unauthorized();

  let decoded = "";
  try {
    decoded = atob(header.slice(6));
  } catch {
    return unauthorized();
  }
  const sep = decoded.indexOf(":");
  if (sep < 0) return unauthorized();
  const gotUser = decoded.slice(0, sep);
  const gotPass = decoded.slice(sep + 1);

  // Evaluate both comparisons unconditionally (no short-circuit on username).
  const userOk = timingSafeEqualStr(gotUser, user);
  const passOk = timingSafeEqualStr(gotPass, pass);
  if (!(userOk && passOk)) return unauthorized();

  return NextResponse.next();
}

export const config = {
  matcher: [
    "/timeline", "/timeline/:path*", "/api/timeline", "/api/timeline/:path*",
    "/dashboard", "/dashboard/:path*",
    "/webinar", "/webinar/:path*",
    "/crm", "/crm/:path*",
    "/api/reports/:path*", "/api/crm/:path*",
  ],
};
