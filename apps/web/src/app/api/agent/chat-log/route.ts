import { NextResponse } from "next/server";
import { z } from "zod";
import { agentAuthorized } from "@/core/agentLink";
import { LangSchema } from "@/core/config";
import { checkConfig, getPlatform } from "@/core/platform";
import { appendTurn } from "@/modules/analytics/conversations";
import { maskText } from "@/modules/analytics/records";

export const dynamic = "force-dynamic";

const BodySchema = z.object({
  sessionId: z.string().regex(/^[A-Za-z0-9_-]{4,64}$/),
  lang: LangSchema,
  said: z.string().max(500),
  reply: z.string().max(500),
  confidence: z.number().min(0).max(1).optional(),
});

/**
 * POST a turn the conversation model answered by itself (small talk, a question about the place), so the admin's Conversations
 * page shows the whole chat and not only what went through the brain. Hidden numbers and emails as everywhere else.
 * Not for browsers: it needs the LiveKit secret.
 */
export async function POST(req: Request) {
  if (!agentAuthorized(req)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const body = BodySchema.safeParse(await req.json().catch(() => null));
  if (!body.success) return NextResponse.json({ error: "invalid_input" }, { status: 400 });
  const { sessionId, lang, said, reply, confidence } = body.data;
  try {
    if (checkConfig().saveConversations) {
      const session = await getPlatform().sessions.get(sessionId);
      appendTurn({
        ts: Date.now(), sessionId, pack: session?.pack ?? checkConfig().activePack, lang, kind: "voice",
        said: maskText(said), ...(confidence ? { confidence } : {}), reply: maskText(reply),
        state: session?.state ?? "IDLE", chips: [], cards: [], options: [], cart: [], total: 0, events: ["agent.chat"],
      });
    }
    return NextResponse.json({ ok: true });
  } catch (err) {
    console.error(err);
    return NextResponse.json({ error: "log_failed" }, { status: 500 });
  }
}
