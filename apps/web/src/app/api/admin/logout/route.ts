import { NextResponse } from "next/server";
import { ADMIN_COOKIE, overHttps } from "@/core/adminAuth";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const res = NextResponse.json({ ok: true });
  res.cookies.set(ADMIN_COOKIE, "", { httpOnly: true, sameSite: "strict", secure: overHttps(req), path: "/", maxAge: 0 });
  return res;
}
