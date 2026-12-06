import { NextResponse } from "next/server";
import { authorize } from "@/core/adminAccess";
import { failure, readBody } from "@/core/adminGuard";
import { isPack } from "@/core/packData";
import { draftFromPhoto } from "@/core/menuPhoto";
import { clientId, RateLimiter } from "@/core/rateLimit";
import { readShopCatalog } from "@/core/shopCatalog";
import { planImport } from "@/modules/catalog/csv";

export const dynamic = "force-dynamic";

const holder = globalThis as unknown as { __aivaPhotoLimiter?: RateLimiter };
const limiter = (holder.__aivaPhotoLimiter ??= new RateLimiter(10, 10 * 60_000)); // each photo costs a model call

/**
 * POST { pack, image }  image is a PNG, JPEG or WebP data URL of a menu. Answers with a DRAFT: the items read from it (and how each would land in the catalog),
 * nothing saved. The manager corrects the draft and sends it to /api/admin/catalog/import with confirm.
 */
export async function POST(req: Request) {
  const access = await authorize(req, "catalog.edit");
  if (!access.ok) return access.response;
  const key = `${access.who}:${clientId(req)}`;
  if (!limiter.allow(key)) return NextResponse.json({ error: "too_many_tries" }, { status: 429, headers: { "Retry-After": String(limiter.retryAfterSec(key)) } });
  const read = await readBody(req);
  if ("response" in read) return read.response;
  const { pack, image } = (read.body ?? {}) as { pack?: unknown; image?: unknown };
  if (!isPack(pack)) return NextResponse.json({ error: "invalid", message: "That is not a pack this shop runs." }, { status: 400 });
  try {
    const { file } = await readShopCatalog(access.shop, pack);
    const draft = await draftFromPhoto(image, file.items);
    return NextResponse.json({ draft: true, items: draft.items, skipped: draft.skipped, plan: planImport(file, draft.items, "merge") });
  } catch (err) {
    return failure(err);
  }
}
