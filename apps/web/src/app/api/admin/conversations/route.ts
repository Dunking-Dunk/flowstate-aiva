import { NextResponse } from "next/server";
import { guard } from "@/core/adminGuard";
import { clearConversations } from "@/modules/analytics/conversations";

export const dynamic = "force-dynamic";

/** DELETE: remove every saved conversation (privacy). */
export async function DELETE(req: Request) {
  const denied = guard(req);
  if (denied) return denied;
  try {
    return NextResponse.json({ ok: true, removed: clearConversations() });
  } catch (err) {
    console.error(err);
    return NextResponse.json({ error: "delete_failed" }, { status: 500 });
  }
}
