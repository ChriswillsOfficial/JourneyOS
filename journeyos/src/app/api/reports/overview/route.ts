import { NextRequest, NextResponse } from "next/server";
import { overview, parseRange } from "@/lib/queries";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const data = await overview(parseRange(req.nextUrl.searchParams));
    return NextResponse.json(data);
  } catch (e) {
    return NextResponse.json({ error: "query failed" }, { status: 500 });
  }
}
