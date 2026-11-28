import { NextResponse } from "next/server";
import { checkConfig } from "@/core/platform";

export const dynamic = "force-dynamic";

/** Used by the Docker healthcheck and by the kiosk to show which keys are set. Never returns key values. */
export async function GET() {
  const set = (name: string) => Boolean(process.env[name]?.trim());
  const keys = {
    sarvam: set("SARVAM_API_KEY"),
    llm: set("LLM_API_KEY"),
    livekit: set("LIVEKIT_URL") && set("LIVEKIT_API_KEY") && set("LIVEKIT_API_SECRET"),
  };
  try {
    return NextResponse.json({ ok: true, activePack: checkConfig().activePack, keys });
  } catch (err) {
    console.error(err);
    return NextResponse.json({ ok: false, error: "config_invalid", keys }, { status: 500 });
  }
}
