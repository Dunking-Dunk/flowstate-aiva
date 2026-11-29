import { NextResponse } from "next/server";
import { z } from "zod";
import { agentAuthorized } from "@/core/agentLink";
import { LangSchema } from "@/core/config";
import { isPack } from "@/core/packData";
import { loadPack } from "@/engine";
import { understand } from "@/nlu";

export const dynamic = "force-dynamic";

const BodySchema = z.object({ text: z.string().min(1).max(500), lang: LangSchema, pack: z.string() });

/**
 * POST { text, lang, pack } -> { understood }. Did the rules find anything in this sentence: a detail (station, count, size) or an
 * intent (yes, no, staff, hello...)? Changes nothing and never counts as a miss. The live agent asks this first, so the brain
 * answers everything it understands and the conversation model is only used for the rest. Needs the LiveKit secret.
 */
export async function POST(req: Request) {
  if (!agentAuthorized(req)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const body = BodySchema.safeParse(await req.json().catch(() => null));
  if (!body.success || !isPack(body.data.pack)) return NextResponse.json({ error: "invalid_input" }, { status: 400 });
  try {
    const u = understand(body.data.text, { lang: body.data.lang, slots: loadPack(body.data.pack).slots });
    return NextResponse.json({ understood: u.updates.length > 0 || u.intents.intents.length > 0 });
  } catch (err) {
    console.error(err);
    return NextResponse.json({ error: "understand_failed" }, { status: 500 });
  }
}
