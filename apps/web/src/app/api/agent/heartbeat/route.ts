import { NextResponse } from "next/server";
import { agentAuthorized, recordHeartbeat } from "@/core/agentLink";

export const dynamic = "force-dynamic";

/** POST { rooms, version } from the agent every few seconds. Not for browsers: it needs the LiveKit secret. */
export async function POST(req: Request) {
  if (!agentAuthorized(req)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const body = await req.json().catch(() => ({}));
  return NextResponse.json({ ok: true, at: recordHeartbeat(body).at });
}
