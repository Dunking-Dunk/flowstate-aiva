import { NextResponse } from "next/server";
import { handleTurn } from "@/engine";
import { bus } from "@/core/events";
import type { TurnInput } from "@/core/types";

export const dynamic = "force-dynamic";

/** POST /api/turn  body: TurnInput  ->  TurnResult. Platform wiring (Part 3). */
export async function POST(req: Request) {
  let input: TurnInput;
  try {
    input = (await req.json()) as TurnInput;
  } catch {
    return NextResponse.json({ error: "invalid_json" }, { status: 400 });
  }
  if (!input?.sessionId || !input?.lang) {
    return NextResponse.json({ error: "sessionId_and_lang_required" }, { status: 400 });
  }

  const result = await handleTurn(input);
  for (const event of result.events) {
    bus.emit(event, { sessionId: result.sessionId, pack: "ticketing", lang: input.lang });
  }
  return NextResponse.json(result);
}
