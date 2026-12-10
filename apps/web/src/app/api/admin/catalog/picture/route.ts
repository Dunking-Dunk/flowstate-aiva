import { NextResponse } from "next/server";
import { authorize } from "@/core/adminAccess";
import { failure } from "@/core/adminGuard";
import { MAX_PICTURE_BYTES, savePicture } from "@/core/pictures";

export const dynamic = "force-dynamic";

/** POST the picture's bytes -> { url }. The url goes into the item's `picture`, which is saved with the item like any other change. */
export async function POST(req: Request) {
  const access = await authorize(req, "catalog.edit");
  if (!access.ok) return access.response;
  if (Number(req.headers.get("content-length") ?? 0) > MAX_PICTURE_BYTES) {
    return NextResponse.json({ error: "invalid", message: "The picture is larger than 1 MB. Make it smaller and try again." }, { status: 400 });
  }
  try {
    return NextResponse.json({ ok: true, url: await savePicture(access.shop, Buffer.from(await req.arrayBuffer())) });
  } catch (err) {
    return failure(err);
  }
}
