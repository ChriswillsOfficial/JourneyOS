import { NextRequest, NextResponse } from "next/server";
import { webinarReport, parseRange } from "@/lib/queries";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const data = await webinarReport(parseRange(req.nextUrl.searchParams));
    return NextResponse.json(data);
  } catch {
    return NextResponse.json({ error: "query failed" }, { status: 500 });
  }
}
