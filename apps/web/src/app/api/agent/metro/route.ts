import { NextResponse } from "next/server";
import { agentAuthorized } from "@/core/agentLink";
import { loadMetro } from "@/core/metroData";

export const dynamic = "force-dynamic";

/** GET the Chennai Metro dataset for the voice agent's guide (stations, official fares, places). Not for browsers: it needs the LiveKit secret. */
export async function GET(req: Request) {
  if (!agentAuthorized(req)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  try {
    return NextResponse.json(loadMetro());
  } catch (err) {
    console.error(err);
    return NextResponse.json({ error: "metro_data_missing" }, { status: 500 });
  }
}
