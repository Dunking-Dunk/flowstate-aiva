import { NextResponse } from "next/server";
import { failure, guard, readBody } from "@/core/adminGuard";
import { deletePlace, isPack, readPlaces, resetPlaces, savePlace } from "@/core/packData";

export const dynamic = "force-dynamic";

const badPack = () => NextResponse.json({ error: "invalid", message: "Choose ticketing or tv-retail." }, { status: 400 });

/** GET ?pack=  the lists. POST { pack, slot, place }  add or change one. DELETE { pack, slot, id }. POST { pack, reset: true }. */
export async function GET(req: Request) {
  const denied = guard(req);
  if (denied) return denied;
  const pack = new URL(req.url).searchParams.get("pack");
  if (!isPack(pack)) return badPack();
  try {
    return NextResponse.json(readPlaces(pack));
  } catch (err) {
    return failure(err);
  }
}

export async function POST(req: Request) {
  const denied = guard(req);
  if (denied) return denied;
  const read = await readBody(req);
  if ("response" in read) return read.response;
  const { pack, slot, place, reset } = (read.body ?? {}) as { pack?: unknown; slot?: unknown; place?: unknown; reset?: unknown };
  if (!isPack(pack)) return badPack();
  try {
    if (reset === true) resetPlaces(pack);
    else savePlace(pack, String(slot ?? ""), place);
    return NextResponse.json({ ok: true, ...readPlaces(pack) });
  } catch (err) {
    return failure(err);
  }
}

export async function DELETE(req: Request) {
  const denied = guard(req);
  if (denied) return denied;
  const read = await readBody(req);
  if ("response" in read) return read.response;
  const { pack, slot, id } = (read.body ?? {}) as { pack?: unknown; slot?: unknown; id?: unknown };
  if (!isPack(pack)) return badPack();
  try {
    deletePlace(pack, String(slot ?? ""), String(id ?? ""));
    return NextResponse.json({ ok: true, ...readPlaces(pack) });
  } catch (err) {
    return failure(err);
  }
}
