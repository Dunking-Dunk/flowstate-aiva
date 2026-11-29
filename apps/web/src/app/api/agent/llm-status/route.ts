import { NextResponse } from "next/server";
import { agentAuthorized, recordLlmLimit } from "@/core/agentLink";

export const dynamic = "force-dynamic";

/** POST { status: 429 } from the agent when the language model refuses for lack of quota. Not for browsers: it needs the LiveKit secret. */
export async function POST(req: Request) {
  if (!agentAuthorized(req)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const body = (await req.json().catch(() => ({}))) as { status?: unknown };
  if (body.status === 429) recordLlmLimit();
  return NextResponse.json({ ok: true });
}
