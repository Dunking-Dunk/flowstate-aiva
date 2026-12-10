import { NextResponse } from "next/server";
import { authorize } from "@/core/adminAccess";
import { markCounterPaid } from "@/modules/postgres/data.mjs";
import { getPool } from "@/modules/postgres/pool";

export const dynamic = "force-dynamic";

/** POST: staff took the money for a counter order. A manager only their own shop's; the platform admin the shop they opened. */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const access = await authorize(req, "kiosks.manage");
  if (!access.ok) return access.response;
  const { id } = await ctx.params;
  const pool = getPool();
  if (!pool) return NextResponse.json({ error: "no_database" }, { status: 503 });
  const done = await markCounterPaid(pool, access.shop, id, access.who);
  return done ? NextResponse.json({ ok: true }) : NextResponse.json({ error: "not_found" }, { status: 404 });
}
