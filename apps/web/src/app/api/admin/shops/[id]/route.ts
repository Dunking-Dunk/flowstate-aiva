import { NextResponse } from "next/server";
import { z } from "zod";
import { authorize } from "@/core/adminAccess";
import { failure, readBody } from "@/core/adminGuard";
import { forgetShop, saveSettings } from "@/core/shops";
import { getShop, setShopStatus, setShopTags } from "@/modules/postgres/data.mjs";
import { getPool } from "@/modules/postgres/pool";
import { mirrorAudit } from "@/modules/postgres/mirror";

export const dynamic = "force-dynamic";

const Change = z.strictObject({
  status: z.enum(["active", "suspended"]).optional(),
  settings: z.record(z.string(), z.unknown()).optional(),
  tags: z.array(z.string().min(1).max(30)).max(10).optional(),
});

/** PATCH { status?, settings?, tags? }: suspend or reopen a shop, change its settings (the platform admin may set any key a shop may, and the speech and module keys), or label it. Platform admin only. */
export async function PATCH(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const access = await authorize(req, "shops.manage");
  if (!access.ok) return access.response;
  const { id } = await ctx.params;
  const read = await readBody(req);
  if ("response" in read) return read.response;
  const parsed = Change.safeParse(read.body);
  if (!parsed.success) return NextResponse.json({ error: "invalid", message: z.prettifyError(parsed.error) }, { status: 400 });
  const pool = getPool();
  if (!pool) return NextResponse.json({ error: "no_database" }, { status: 503 });
  try {
    if (!(await getShop(pool, id))) return NextResponse.json({ error: "not_found" }, { status: 404 });
    if (parsed.data.settings) await saveSettings({ shopId: id }, parsed.data.settings, "platform_admin", access.who);
    if (parsed.data.tags) await setShopTags(pool, id, parsed.data.tags);
    if (parsed.data.status) {
      await setShopStatus(pool, id, parsed.data.status);
      forgetShop(id);
      mirrorAudit("config", `shop.${parsed.data.status}`, null, {}, id, access.who);
    }
    return NextResponse.json({ ok: true, shop: await getShop(pool, id) });
  } catch (err) {
    return failure(err);
  }
}
