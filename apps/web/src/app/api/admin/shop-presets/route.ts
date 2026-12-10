import { NextResponse } from "next/server";
import { z } from "zod";
import { authorize } from "@/core/adminAccess";
import { failure, readBody } from "@/core/adminGuard";
import { takePresetUpdate } from "@/core/presetUpdates";
import { forgetShop } from "@/core/shops";
import { mirrorAudit } from "@/modules/postgres/mirror";
import { getPool } from "@/modules/postgres/pool";

export const dynamic = "force-dynamic";

const Body = z.strictObject({ preset: z.string().min(1).max(60) });

/** POST { preset }: this shop takes the newer version of a preset it uses. */
export async function POST(req: Request) {
  const access = await authorize(req, "shop.settings");
  if (!access.ok) return access.response;
  const pool = getPool();
  if (!pool || access.shop === "demo") return NextResponse.json({ error: "needs_a_shop" }, { status: 409 });
  const read = await readBody(req);
  if ("response" in read) return read.response;
  const parsed = Body.safeParse(read.body);
  if (!parsed.success) return NextResponse.json({ error: "invalid", message: z.prettifyError(parsed.error) }, { status: 400 });
  try {
    if (!(await takePresetUpdate(pool, access.shop, parsed.data.preset))) return NextResponse.json({ error: "no_update", message: "There is nothing newer to take." }, { status: 409 });
    forgetShop(access.shop);
    mirrorAudit("config", "preset.updated", null, { preset: parsed.data.preset }, access.shop, access.who);
    return NextResponse.json({ ok: true });
  } catch (err) {
    return failure(err);
  }
}
