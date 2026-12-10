import { NextResponse } from "next/server";
import { previewCookie } from "@/core/shops";

export const dynamic = "force-dynamic";

/** DELETE: stop previewing a counter in this browser. It only clears this browser's own cookie. */
export async function DELETE(req: Request) {
  return NextResponse.json({ ok: true }, { headers: { "Set-Cookie": previewCookie("", req) } });
}
