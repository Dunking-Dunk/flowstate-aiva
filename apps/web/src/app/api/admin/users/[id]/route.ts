import { NextResponse } from "next/server";
import { z } from "zod";
import { resetPassword } from "@/core/accounts";
import { authorize } from "@/core/adminAccess";
import { failure, readBody } from "@/core/adminGuard";
import { getUser, setUserDisabled } from "@/modules/postgres/data.mjs";
import { forgetPeople } from "@/core/accounts";
import { mirrorAudit } from "@/modules/postgres/mirror";
import { getPool } from "@/modules/postgres/pool";

export const dynamic = "force-dynamic";

const Change = z.strictObject({ disabled: z.boolean().optional(), password: z.string().min(1).max(200).optional() });

/**
 * PATCH { disabled?, password? }: switch a person off or on, or set a new password (there is no email service yet, so the platform admin or a shop's manager does it).
 * A manager reaches only the managers and staff of their own shop, and not themselves for switching off. Someone out of reach is "not found".
 */
export async function PATCH(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const access = await authorize(req, "users.manage");
  if (!access.ok) return access.response;
  const { id } = await ctx.params;
  const read = await readBody(req);
  if ("response" in read) return read.response;
  const parsed = Change.safeParse(read.body);
  if (!parsed.success) return NextResponse.json({ error: "invalid", message: z.prettifyError(parsed.error) }, { status: 400 });
  const pool = getPool();
  if (!pool) return NextResponse.json({ error: "no_database" }, { status: 503 });
  const target = await getUser(pool, id);
  const reachable = target && (access.actor.role === "platform_admin" || (target.role !== "platform_admin" && target.shopId === access.shop));
  if (!target || !reachable) return NextResponse.json({ error: "not_found" }, { status: 404 });
  if (parsed.data.disabled === true && target.id === access.actor.userId) return NextResponse.json({ error: "invalid", message: "You cannot switch yourself off." }, { status: 400 });
  try {
    if (parsed.data.password) await resetPassword(id, parsed.data.password);
    if (parsed.data.disabled !== undefined) await setUserDisabled(pool, id, parsed.data.disabled);
    forgetPeople();
    mirrorAudit("config", "user.changed", null, { email: target.email, ...(parsed.data.password ? { password: "reset" } : {}), ...(parsed.data.disabled !== undefined ? { disabled: parsed.data.disabled } : {}) }, target.shopId ?? undefined, access.who);
    return NextResponse.json({ ok: true, user: await getUser(pool, id) });
  } catch (err) {
    return failure(err);
  }
}
