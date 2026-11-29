import { NextResponse } from "next/server";
import { ADMIN_COOKIE, adminAllowed, cookieFromHeader } from "@/core/adminAuth";
import { ConfigError } from "@/core/config";
import { currentConfig, resetConfig, saveConfigPatch } from "@/core/configStore";

export const dynamic = "force-dynamic";

const denied = () => NextResponse.json({ error: "login_required" }, { status: 401 });
const allowed = (req: Request) => adminAllowed(cookieFromHeader(req.headers.get("cookie"), ADMIN_COOKIE));

/** GET: the settings now. POST { ...changes }: check and save them. DELETE: back to the committed defaults. */
export async function GET(req: Request) {
  if (!allowed(req)) return denied();
  try {
    return NextResponse.json(currentConfig());
  } catch (err) {
    console.error(err);
    return NextResponse.json({ error: "config_invalid" }, { status: 500 });
  }
}

export async function POST(req: Request) {
  if (!allowed(req)) return denied();
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "invalid_json" }, { status: 400 });
  }
  try {
    const config = saveConfigPatch(body);
    return NextResponse.json({ ok: true, config, appliesFrom: "the next customer" });
  } catch (err) {
    if (err instanceof ConfigError) return NextResponse.json({ error: "invalid_config", message: err.message }, { status: 400 });
    console.error(err);
    return NextResponse.json({ error: "save_failed" }, { status: 500 });
  }
}

export async function DELETE(req: Request) {
  if (!allowed(req)) return denied();
  try {
    return NextResponse.json({ ok: true, config: resetConfig() });
  } catch (err) {
    console.error(err);
    return NextResponse.json({ error: "reset_failed" }, { status: 500 });
  }
}
