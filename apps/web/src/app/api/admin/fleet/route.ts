import { NextResponse } from "next/server";
import { authorize } from "@/core/adminAccess";
import { failure } from "@/core/adminGuard";
import { fleet } from "@/core/fleet";

export const dynamic = "force-dynamic";

/** GET  every shop with its counters online, recent conversations, estimated cost and whether a newer template waits. Platform admin only. */
export async function GET(req: Request) {
  const access = await authorize(req, "fleet.read");
  if (!access.ok) return access.response;
  try {
    return NextResponse.json(await fleet());
  } catch (err) {
    return failure(err);
  }
}
