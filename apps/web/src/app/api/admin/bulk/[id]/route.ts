import { NextResponse } from "next/server";
import { authorize } from "@/core/adminAccess";
import { failure, readBody } from "@/core/adminGuard";
import { rollbackBulk } from "@/core/bulk";

export const dynamic = "force-dynamic";

/** POST { shopId }  puts ONE shop of this change back as it was. Refused (409) when that shop has been changed since. Platform admin only. */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const access = await authorize(req, "bulk.apply");
  if (!access.ok) return access.response;
  const { id } = await ctx.params;
  const read = await readBody(req);
  if ("response" in read) return read.response;
  const { shopId } = (read.body ?? {}) as { shopId?: unknown };
  if (typeof shopId !== "string" || !shopId) return NextResponse.json({ error: "invalid", message: "Say which shop to put back." }, { status: 400 });
  try {
    await rollbackBulk(id, shopId, access.who);
    return NextResponse.json({ ok: true });
  } catch (err) {
    return failure(err);
  }
}
