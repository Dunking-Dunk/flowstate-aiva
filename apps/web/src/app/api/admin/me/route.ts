import { NextResponse } from "next/server";
import { PERMISSIONS, authorize, mayDo, type Permission } from "@/core/adminAccess";

export const dynamic = "force-dynamic";

/** GET: who is signed in, which shop they are looking at, and what they may do (so the screens can hide what would be refused). */
export async function GET(req: Request) {
  const access = await authorize(req, "catalog.read");
  if (!access.ok) return access.response;
  const can = Object.fromEntries((Object.keys(PERMISSIONS) as Permission[]).map((p) => [p, mayDo(access.actor.role, p)]));
  return NextResponse.json({ role: access.actor.role, email: access.actor.email, via: access.actor.via, shop: access.shop, can });
}
