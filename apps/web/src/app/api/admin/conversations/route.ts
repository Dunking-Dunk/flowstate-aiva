import { NextResponse } from "next/server";
import { authorize } from "@/core/adminAccess";
import { clearConversations } from "@/modules/analytics/conversations";
import { deleteContactsOfShop, deleteTurnsOfShop } from "@/modules/postgres/data.mjs";
import { mirrorAudit } from "@/modules/postgres/mirror";
import { getPool } from "@/modules/postgres/pool";

export const dynamic = "force-dynamic";

/** DELETE: remove this shop's saved conversations and the names and numbers customers typed (privacy), from the files and from the database. Another shop's are never touched. */
export async function DELETE(req: Request) {
  const access = await authorize(req, "conversations.clear");
  if (!access.ok) return access.response;
  try {
    const removed = clearConversations(undefined, access.shop);
    const pool = getPool();
    if (pool) await deleteTurnsOfShop(pool, access.shop);
    const contacts = pool ? await deleteContactsOfShop(pool, access.shop) : 0; // names and numbers customers typed go with them
    mirrorAudit("config", "conversations.cleared", null, { removed, contacts }, access.shop, access.who);
    return NextResponse.json({ ok: true, removed });
  } catch (err) {
    console.error(err);
    return NextResponse.json({ error: "delete_failed" }, { status: 500 });
  }
}
