import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

/** Used by the Docker healthcheck and by the kiosk to show which keys are set. Never returns key values. */
export async function GET() {
  return NextResponse.json({
    ok: true,
    keys: {
      sarvam: Boolean(process.env.SARVAM_API_KEY),
      llm: Boolean(process.env.LLM_API_KEY),
      livekit: Boolean(process.env.LIVEKIT_API_KEY && process.env.LIVEKIT_URL),
    },
  });
}
