import { NextResponse } from "next/server";
import { checkConfig } from "@/core/platform";

export const dynamic = "force-dynamic";

/** Public part of the configuration for the kiosk: which pack, which languages, timer settings. */
export async function GET() {
  try {
    const { tenant, activePack, languages, turnMode, handsFree, thresholds } = checkConfig();
    return NextResponse.json({ tenant, activePack, languages, turnMode, handsFree, thresholds });
  } catch (err) {
    console.error(err);
    return NextResponse.json({ error: "config_invalid" }, { status: 500 });
  }
}
