import { NextResponse } from "next/server";
import { SESSION_COOKIE } from "@/core/accounts";
import { VIEW_SHOP_COOKIE } from "@/core/adminAccess";
import { ADMIN_COOKIE, overHttps } from "@/core/adminAuth";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const res = NextResponse.json({ ok: true });
  for (const name of [ADMIN_COOKIE, SESSION_COOKIE, VIEW_SHOP_COOKIE]) {
    res.cookies.set(name, "", { httpOnly: true, sameSite: "strict", secure: overHttps(req), path: "/", maxAge: 0 });
  }
  return res;
}
