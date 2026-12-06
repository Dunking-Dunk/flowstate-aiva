import { NextResponse } from "next/server";
import { authorize } from "@/core/adminAccess";
import { usageOf } from "@/core/usage";

export const dynamic = "force-dynamic";

/** GET ?days=30  this shop's conversations, orders and estimated cost over the last days. */
export async function GET(req: Request) {
  const access = await authorize(req, "usage.read");
  if (!access.ok) return access.response;
  const days = Math.min(365, Math.max(1, Number(new URL(req.url).searchParams.get("days")) || 30));
  const usage = await usageOf(access.shop, Date.now() - days * 86_400_000);
  if (!usage) return NextResponse.json({ error: "no_database" }, { status: 503 });
  return NextResponse.json({ days, usage });
}
