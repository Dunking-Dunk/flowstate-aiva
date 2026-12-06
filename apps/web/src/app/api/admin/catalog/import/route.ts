import { NextResponse } from "next/server";
import { authorize } from "@/core/adminAccess";
import { failure, readBody } from "@/core/adminGuard";
import { isPack } from "@/core/packData";
import { importShopItems, readShopCatalog } from "@/core/shopCatalog";
import { itemsFromCsv } from "@/modules/catalog/csv";
import { CatalogItemSchema } from "@/modules/catalog/schema";
import { z } from "zod";

export const dynamic = "force-dynamic";

const Body = z.strictObject({
  pack: z.string(),
  mode: z.enum(["merge", "replace"]).default("merge"),
  /** The spreadsheet's text, or rows already read (a draft from a menu photo). */
  csv: z.string().max(2_000_000).optional(),
  items: z.array(CatalogItemSchema).max(1000).optional(),
  /** false (the default): only say what would change. true: do it. */
  confirm: z.boolean().default(false),
});

/**
 * POST { pack, csv | items, mode: "merge" | "replace", confirm }  brings a spreadsheet (or a reviewed draft) into the catalog. Without confirm it answers with what would be
 * added, changed and removed and anything wrong with the file, and saves nothing; send the same again with confirm: true to save it.
 */
export async function POST(req: Request) {
  const access = await authorize(req, "catalog.edit");
  if (!access.ok) return access.response;
  const read = await readBody(req);
  if ("response" in read) return read.response;
  const parsed = Body.safeParse(read.body);
  if (!parsed.success) return NextResponse.json({ error: "invalid", message: z.prettifyError(parsed.error) }, { status: 400 });
  const { pack, mode, csv, items, confirm } = parsed.data;
  if (!isPack(pack)) return NextResponse.json({ error: "invalid", message: "That is not a pack this shop runs." }, { status: 400 });
  if ((csv === undefined) === (items === undefined)) return NextResponse.json({ error: "invalid", message: "Send either the spreadsheet or the items." }, { status: 400 });
  try {
    let incoming = items ?? [];
    if (csv !== undefined) {
      const known = (await readShopCatalog(access.shop, pack)).file.items;
      const read = itemsFromCsv(csv, known);
      if (read.problems.length) return NextResponse.json({ saved: false, problems: read.problems, plan: null });
      const checked = read.items.map((i) => CatalogItemSchema.safeParse(i));
      const bad = checked.flatMap((c, n) => (c.success ? [] : [`row ${n + 2} (${read.items[n].label}): ${c.error.issues.map((x) => (x.path[0] === "id" ? `the id "${read.items[n].id}" is not allowed, use lowercase words joined by - or _` : x.message)).join("; ")}`]));
      if (bad.length) return NextResponse.json({ saved: false, problems: bad, plan: null });
      incoming = checked.flatMap((c) => (c.success ? [c.data] : []));
    }
    const { plan, saved } = await importShopItems(access.shop, pack, incoming, mode, access.who, confirm);
    return NextResponse.json({ saved, problems: plan.problems, plan });
  } catch (err) {
    return failure(err);
  }
}
