import { NextResponse } from "next/server";
import { z } from "zod";
import { authorize } from "@/core/adminAccess";
import { readBody } from "@/core/adminGuard";
import { claimCall, markCounterPaid, markHandedOver, resolveCall, staffBoard } from "@/modules/postgres/data.mjs";
import { mirrorAudit } from "@/modules/postgres/mirror";
import { getPool } from "@/modules/postgres/pool";

export const dynamic = "force-dynamic";

/** GET: what this shop's staff have to do now. A manager and staff see their own shop only; the platform admin the shop they opened. */
export async function GET(req: Request) {
  const access = await authorize(req, "staff.work");
  if (!access.ok) return access.response;
  const pool = getPool();
  if (!pool) return NextResponse.json({ error: "no_database" }, { status: 503 });
  return NextResponse.json(await staffBoard(pool, access.shop));
}

const Action = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("coming"), call: z.number().int().positive() }),
  z.strictObject({ action: z.literal("done"), call: z.number().int().positive() }),
  z.strictObject({ action: z.literal("paid"), order: z.string().min(1).max(60) }),
  z.strictObject({ action: z.literal("handed"), order: z.string().min(1).max(60) }),
]);

/** POST: answer a call, take the money for a counter order, or hand an order over. 409 when someone else got there first. */
export async function POST(req: Request) {
  const access = await authorize(req, "staff.work");
  if (!access.ok) return access.response;
  const read = await readBody(req);
  if ("response" in read) return read.response;
  const parsed = Action.safeParse(read.body);
  if (!parsed.success) return NextResponse.json({ error: "invalid", message: z.prettifyError(parsed.error) }, { status: 400 });
  const pool = getPool();
  if (!pool) return NextResponse.json({ error: "no_database" }, { status: 503 });
  const a = parsed.data;
  const done =
    a.action === "coming" ? await claimCall(pool, access.shop, a.call, access.who)
    : a.action === "done" ? await resolveCall(pool, access.shop, a.call)
    : a.action === "paid" ? await markCounterPaid(pool, access.shop, a.order, access.who)
    : await markHandedOver(pool, access.shop, a.order, access.who);
  if (!done) return NextResponse.json({ error: "conflict", message: "Someone else has already done that." }, { status: 409 });
  if (a.action === "paid") mirrorAudit("config", "order.paid", null, { order: a.order }, access.shop, access.who);
  return NextResponse.json({ ok: true });
}
