import { NextRequest, NextResponse } from "next/server";
import { crmSales, parseRange } from "@/lib/queries";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const sp = req.nextUrl.searchParams;
    const page = Math.max(1, parseInt(sp.get("page") ?? "1", 10) || 1);
    const data = await crmSales(parseRange(sp), page, sp.get("kind"), sp.get("q"));
    return NextResponse.json(data);
  } catch {
    return NextResponse.json({ error: "query failed" }, { status: 500 });
  }
}
