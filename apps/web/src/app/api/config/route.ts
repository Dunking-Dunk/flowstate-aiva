import { NextResponse } from "next/server";
import { checkConfig } from "@/core/platform";
import { faceStill } from "@/core/faceStill";
import { resolveModes } from "@/core/modes";
import { liveRuntime } from "@/core/runtime";

export const dynamic = "force-dynamic";

/** Public part of the configuration for the kiosk: which pack, which languages, timer settings. */
export async function GET() {
  try {
    const config = checkConfig();
    const { tenant, activePack, languages, turnMode, handsFree, thresholds } = config;
    // The talking face is on and the store has put a still of it in data/avatar: show that instead of the drawn face until the video arrives.
    const modes = resolveModes(process.env, config, liveRuntime());
    const faceStillOn = modes.avatarVideo && faceStill() !== null;
    // Which face the kiosk shows: the photoreal one (GPU), else the 3D assistant (the default), else the plain drawn face.
    const avatar = modes.avatarVideo ? "photoreal" : modes.avatarCharacter ? "character" : "drawn";
    return NextResponse.json({ tenant, activePack, languages, turnMode, handsFree, thresholds, faceStill: faceStillOn, avatar });
  } catch (err) {
    console.error(err);
    return NextResponse.json({ error: "config_invalid" }, { status: 500 });
  }
}
