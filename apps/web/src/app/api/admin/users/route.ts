import { NextResponse } from "next/server";
import { z } from "zod";
import { addUser } from "@/core/accounts";
import { authorize } from "@/core/adminAccess";
import { failure, readBody } from "@/core/adminGuard";
import { listUsers } from "@/modules/postgres/data.mjs";
import { mirrorAudit } from "@/modules/postgres/mirror";
import { getPool } from "@/modules/postgres/pool";

export const dynamic = "force-dynamic";

/** GET: the people of this shop (a manager sees their own shop's; the platform admin sees the shop they opened, or everyone with ?all=1). Never the password hashes. */
export async function GET(req: Request) {
  const access = await authorize(req, "users.manage");
  if (!access.ok) return access.response;
  const pool = getPool();
  if (!pool) return NextResponse.json({ error: "no_database" }, { status: 503 });
  const all = new URL(req.url).searchParams.get("all") === "1" && access.actor.role === "platform_admin";
  return NextResponse.json({ users: await listUsers(pool, all ? undefined : access.shop) });
}

const NewUser = z.strictObject({
  email: z.string().min(3).max(200),
  password: z.string().min(1).max(200),
  role: z.enum(["shop_manager", "staff", "platform_admin"]).default("shop_manager"),
  shopId: z.string().min(1).max(60).optional(),
});

/** POST: add a person. A manager may add managers and counter staff to their own shop; only the platform admin may add a platform admin or a manager of another shop. */
export async function POST(req: Request) {
  const read = await readBody(req);
  if ("response" in read) return read.response;
  const parsed = NewUser.safeParse(read.body);
  if (!parsed.success) return NextResponse.json({ error: "invalid", message: z.prettifyError(parsed.error) }, { status: 400 });
  const access = await authorize(req, parsed.data.role === "platform_admin" ? "users.platform" : "users.manage", parsed.data.shopId);
  if (!access.ok) return access.response;
  try {
    const user = await addUser({ email: parsed.data.email, password: parsed.data.password, role: parsed.data.role, shopId: parsed.data.role === "platform_admin" ? null : access.shop });
    mirrorAudit("config", "user.created", null, { email: user.email, role: user.role }, user.shopId ?? undefined, access.who);
    return NextResponse.json({ ok: true, user }, { status: 201 });
  } catch (err) {
    return failure(err);
  }
}
