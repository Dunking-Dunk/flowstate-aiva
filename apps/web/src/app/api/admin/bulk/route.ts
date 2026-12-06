import { NextResponse } from "next/server";
import { authorize } from "@/core/adminAccess";
import { failure, readBody } from "@/core/adminGuard";
import { applyBulk, bulkHistory, planBulk } from "@/core/bulk";

export const dynamic = "force-dynamic";

/** GET  the latest changes made to several shops, with what happened to each. Platform admin only. */
export async function GET(req: Request) {
  const access = await authorize(req, "bulk.apply");
  if (!access.ok) return access.response;
  try {
    return NextResponse.json({ batches: await bulkHistory() });
  } catch (err) {
    return failure(err);
  }
}

/**
 * POST { selector, change }  what the change would do to each shop (writes nothing).
 * POST { selector, change, apply: true }  does it, shop by shop; one shop's refusal does not stop the others. Answers with the batch id, to put a shop back.
 * selector: { shops?: ids, vertical?, tag? }. change: { type: "settings", patch } | { type: "item", pack, item } | { type: "stock", pack, id, inStock } | { type: "price", pack, id, price }.
 */
export async function POST(req: Request) {
  const access = await authorize(req, "bulk.apply");
  if (!access.ok) return access.response;
  const read = await readBody(req);
  if ("response" in read) return read.response;
  const { selector, change, apply } = (read.body ?? {}) as { selector?: unknown; change?: unknown; apply?: unknown };
  try {
    if (apply === true) return NextResponse.json({ applied: true, ...(await applyBulk(selector, change, access.who)) });
    return NextResponse.json({ applied: false, rows: await planBulk(selector, change) });
  } catch (err) {
    return failure(err);
  }
}
