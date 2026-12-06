import { NextResponse } from "next/server";
import { authorize } from "@/core/adminAccess";
import { ConfigError } from "@/core/config";
import { currentConfig, resetConfig, saveConfigPatch } from "@/core/configStore";

export const dynamic = "force-dynamic";

/**
 * The PLATFORM's settings (speech, model, modules, timings for the single-shop install). Platform admin only: a shop manager changes their own shop through
 * /api/admin/shop-settings, inside a safe list.
 * GET: the settings now. POST { ...changes }: check and save them. DELETE: back to the committed defaults.
 */
export async function GET(req: Request) {
  const access = await authorize(req, "platform.settings");
  if (!access.ok) return access.response;
  try {
    return NextResponse.json(currentConfig());
  } catch (err) {
    console.error(err);
    return NextResponse.json({ error: "config_invalid" }, { status: 500 });
  }
}

export async function POST(req: Request) {
  const access = await authorize(req, "platform.settings");
  if (!access.ok) return access.response;
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "invalid_json" }, { status: 400 });
  }
  try {
    const config = saveConfigPatch(body, access.who);
    return NextResponse.json({ ok: true, config, appliesFrom: "the next customer" });
  } catch (err) {
    if (err instanceof ConfigError) return NextResponse.json({ error: "invalid_config", message: err.message }, { status: 400 });
    console.error(err);
    return NextResponse.json({ error: "save_failed" }, { status: 500 });
  }
}

export async function DELETE(req: Request) {
  const access = await authorize(req, "platform.settings");
  if (!access.ok) return access.response;
  try {
    return NextResponse.json({ ok: true, config: resetConfig(access.who) });
  } catch (err) {
    console.error(err);
    return NextResponse.json({ error: "reset_failed" }, { status: 500 });
  }
}
