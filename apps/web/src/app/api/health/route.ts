import { NextResponse } from "next/server";
import { hasAll, resolveModes } from "@/core/modes";
import { checkReady } from "@/core/platform";
import { liveRuntime } from "@/core/runtime";
import { dbEnabled, pingDb } from "@/modules/postgres/pool";

export const dynamic = "force-dynamic";

/**
 * Used by the Docker healthcheck, and by the screens to show which mode is active (PLAN 4.7).
 * Never returns key values.
 */
export async function GET() {
  try {
    const config = checkReady();
    const { tier, setup, capabilities, notices } = resolveModes(process.env, config, liveRuntime());
    const keys = {
      sarvam: hasAll(process.env, "sarvam"),
      llm: hasAll(process.env, "llm"),
      // The kiosk reads this as "live face available", so it is true only when it can run.
      livekit: capabilities.agent.status === "ok",
    };
    // The database is optional: it is reported, but a database that is down never turns the health check red (the files and memory still answer).
    const db = dbEnabled() ? await pingDb() : undefined;
    return NextResponse.json({ ok: true, activePack: config.activePack, tier, setup, capabilities, notices, keys, ...(db ? { db } : {}) });
  } catch (err) {
    console.error(err);
    const keys = { sarvam: false, llm: false, livekit: false };
    return NextResponse.json({ ok: false, error: "config_invalid", keys }, { status: 500 });
  }
}
