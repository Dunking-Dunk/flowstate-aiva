import { NextResponse } from "next/server";
import { z } from "zod";
import { guard, failure, readBody } from "@/core/adminGuard";
import { forgetShop, saveSettings } from "@/core/shops";
import { getShop, setShopStatus } from "@/modules/postgres/data.mjs";
import { getPool } from "@/modules/postgres/pool";
import { mirrorAudit } from "@/modules/postgres/mirror";

export const dynamic = "force-dynamic";

const Change = z.strictObject({ status: z.enum(["active", "suspended"]).optional(), settings: z.record(z.string(), z.unknown()).optional() });

/** PATCH { status?, settings? }: suspend or reopen a shop, and/or change its settings (the platform admin may set any key a shop may, and the speech and module keys). */
export async function PATCH(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const denied = guard(req);
  if (denied) return denied;
  const { id } = await ctx.params;
  const read = await readBody(req);
  if ("response" in read) return read.response;
  const parsed = Change.safeParse(read.body);
  if (!parsed.success) return NextResponse.json({ error: "invalid", message: z.prettifyError(parsed.error) }, { status: 400 });
  const pool = getPool();
  if (!pool) return NextResponse.json({ error: "no_database" }, { status: 503 });
  try {
    if (!(await getShop(pool, id))) return NextResponse.json({ error: "not_found" }, { status: 404 });
    if (parsed.data.settings) await saveSettings({ shopId: id }, parsed.data.settings, "platform_admin");
    if (parsed.data.status) {
      await setShopStatus(pool, id, parsed.data.status);
      forgetShop(id);
      mirrorAudit("config", `shop.${parsed.data.status}`, null, {}, id);
    }
    return NextResponse.json({ ok: true, shop: await getShop(pool, id) });
  } catch (err) {
    return failure(err);
  }
}
