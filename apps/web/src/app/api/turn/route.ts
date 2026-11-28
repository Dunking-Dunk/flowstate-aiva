import { NextResponse } from "next/server";
import { z } from "zod";
import { LangSchema } from "@/core/config";
import { checkConfig, recordTurn } from "@/core/platform";
import { handleTurn } from "@/engine";

export const dynamic = "force-dynamic";

const TurnInputSchema = z.object({
  sessionId: z.string().min(1).max(100),
  lang: LangSchema,
  source: z.enum(["voice", "typed", "tap"]),
  text: z.string().max(500).optional(),
  sttConfidence: z.number().optional(),
  tap: z.object({ kind: z.enum(["option", "chip", "button"]), value: z.string().max(100) }).optional(),
  partial: z.boolean().optional(),
  system: z.enum(["idle_8s", "idle_30s"]).optional(),
});

/** POST /api/turn  body: TurnInput  ->  TurnResult. Platform wiring (Part 3). */
export async function POST(req: Request) {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "invalid_json" }, { status: 400 });
  }
  const input = TurnInputSchema.safeParse(body);
  if (!input.success) {
    const fields = input.error.issues.map((i) => i.path.join("."));
    return NextResponse.json({ error: "invalid_input", fields }, { status: 400 });
  }

  try {
    const config = checkConfig();
    const result = await handleTurn(input.data);
    recordTurn(input.data, result, config);
    return NextResponse.json(result);
  } catch (err) {
    // The message may name server paths, so it is logged and not sent to the screen.
    console.error("Turn failed:", err);
    return NextResponse.json({ error: "turn_failed" }, { status: 500 });
  }
}
