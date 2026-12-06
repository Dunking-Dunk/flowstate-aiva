import { NextResponse } from "next/server";
import { authorize } from "@/core/adminAccess";
import { failure, readBody } from "@/core/adminGuard";
import { deletePlace, isPack, readPlaces, resetPlaces, savePlace } from "@/core/packData";

export const dynamic = "force-dynamic";

const badPack = () => NextResponse.json({ error: "invalid", message: "That is not a pack." }, { status: 400 });

/**
 * The lists of names (stations, sizes) are shared by every shop of a vertical, so a manager may read them and only the platform admin may change them.
 * GET ?pack=  the lists. POST { pack, slot, place }  add or change one. DELETE { pack, slot, id }. POST { pack, reset: true }.
 */
export async function GET(req: Request) {
  const access = await authorize(req, "lists.read");
  if (!access.ok) return access.response;
  const pack = new URL(req.url).searchParams.get("pack");
  if (!isPack(pack)) return badPack();
  try {
    return NextResponse.json(readPlaces(pack));
  } catch (err) {
    return failure(err);
  }
}

export async function POST(req: Request) {
  const access = await authorize(req, "lists.edit");
  if (!access.ok) return access.response;
  const read = await readBody(req);
  if ("response" in read) return read.response;
  const { pack, slot, place, reset } = (read.body ?? {}) as { pack?: unknown; slot?: unknown; place?: unknown; reset?: unknown };
  if (!isPack(pack)) return badPack();
  try {
    if (reset === true) resetPlaces(pack, access.who);
    else savePlace(pack, String(slot ?? ""), place, access.who);
    return NextResponse.json({ ok: true, ...readPlaces(pack) });
  } catch (err) {
    return failure(err);
  }
}

export async function DELETE(req: Request) {
  const access = await authorize(req, "lists.edit");
  if (!access.ok) return access.response;
  const read = await readBody(req);
  if ("response" in read) return read.response;
  const { pack, slot, id } = (read.body ?? {}) as { pack?: unknown; slot?: unknown; id?: unknown };
  if (!isPack(pack)) return badPack();
  try {
    deletePlace(pack, String(slot ?? ""), String(id ?? ""), access.who);
    return NextResponse.json({ ok: true, ...readPlaces(pack) });
  } catch (err) {
    return failure(err);
  }
}
