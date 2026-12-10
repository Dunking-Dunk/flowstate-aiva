import { NextResponse } from "next/server";
import { readPicture } from "@/core/pictures";

export const dynamic = "force-dynamic";

/** A product picture. Public, like the shelf it stands for: the name is a hash of the bytes, so it is kept by the browser for good. */
export async function GET(_req: Request, { params }: { params: Promise<{ name: string }> }) {
  const found = await readPicture((await params).name).catch(() => null);
  if (!found) return NextResponse.json({ error: "not_found" }, { status: 404 });
  return new NextResponse(new Uint8Array(found.bytes), { headers: { "Content-Type": found.type, "Cache-Control": "public, max-age=31536000, immutable", "X-Content-Type-Options": "nosniff" } });
}
