import { NextResponse } from "next/server";
import { failure, guard, readBody } from "@/core/adminGuard";
import { deleteCatalogItem, isPack, readCatalog, resetCatalog, saveCatalogItem } from "@/core/packData";

export const dynamic = "force-dynamic";

const badPack = () => NextResponse.json({ error: "invalid", message: "Choose ticketing or tv-retail." }, { status: 400 });

/** GET ?pack=  the items. POST { pack, item }  add or change one. DELETE { pack, id }  remove one. POST { pack, reset: true }  back to the shipped file. */
export async function GET(req: Request) {
  const denied = guard(req);
  if (denied) return denied;
  const pack = new URL(req.url).searchParams.get("pack");
  if (!isPack(pack)) return badPack();
  try {
    return NextResponse.json(readCatalog(pack));
  } catch (err) {
    return failure(err);
  }
}

export async function POST(req: Request) {
  const denied = guard(req);
  if (denied) return denied;
  const read = await readBody(req);
  if ("response" in read) return read.response;
  const { pack, item, reset } = (read.body ?? {}) as { pack?: unknown; item?: unknown; reset?: unknown };
  if (!isPack(pack)) return badPack();
  try {
    return NextResponse.json({ ok: true, file: reset === true ? resetCatalog(pack) : saveCatalogItem(pack, item) });
  } catch (err) {
    return failure(err);
  }
}

export async function DELETE(req: Request) {
  const denied = guard(req);
  if (denied) return denied;
  const read = await readBody(req);
  if ("response" in read) return read.response;
  const { pack, id } = (read.body ?? {}) as { pack?: unknown; id?: unknown };
  if (!isPack(pack)) return badPack();
  try {
    return NextResponse.json({ ok: true, file: deleteCatalogItem(pack, String(id ?? "")) });
  } catch (err) {
    return failure(err);
  }
}
