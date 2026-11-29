import fs from "node:fs";
import { faceStill } from "@/core/faceStill";

export const dynamic = "force-dynamic";

/** The still picture of the talking face (data/avatar/poster.*), or 404 when the store has none. */
export async function GET() {
  const still = faceStill();
  if (!still) return new Response(null, { status: 404 });
  return new Response(fs.readFileSync(still.file), {
    headers: { "Content-Type": still.type, "Cache-Control": "no-cache" },
  });
}
