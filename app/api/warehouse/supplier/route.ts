import { NextRequest, NextResponse } from "next/server";
import { getSupplierProducts } from "@/lib/reports";
import { getCurrentUser } from "@/lib/session";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(req: NextRequest) {
  if (!(await getCurrentUser())) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const id = req.nextUrl.searchParams.get("id");
  // MoySklad ids are UUIDs; anything else is rejected before it reaches the API.
  if (!id || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) {
    return NextResponse.json({ error: "invalid id" }, { status: 400 });
  }

  try {
    const data = await getSupplierProducts(id);
    return NextResponse.json(data);
  } catch (err) {
    console.error("[warehouse/supplier]", err);
    return NextResponse.json({ error: "internal error" }, { status: 500 });
  }
}
