import { NextResponse } from "next/server";
import { authorize } from "@/core/adminAccess";
import { previewCookie } from "@/core/shops";
import { getKiosk } from "@/modules/postgres/data.mjs";
import { getPool } from "@/modules/postgres/pool";

export const dynamic = "force-dynamic";

/** POST: this browser shows this counter's kiosk screen for half an hour, without pairing. A manager only their own shop's counters. */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const access = await authorize(req, "kiosks.manage");
  if (!access.ok) return access.response;
  const { id } = await ctx.params;
  const pool = getPool();
  if (!pool) return NextResponse.json({ error: "no_database" }, { status: 503 });
  const kiosk = await getKiosk(pool, id);
  if (!kiosk || (access.actor.role === "shop_manager" && kiosk.shopId !== access.shop)) return NextResponse.json({ error: "not_found" }, { status: 404 });
  return NextResponse.json({ ok: true }, { headers: { "Set-Cookie": previewCookie(id, req) } });
}
