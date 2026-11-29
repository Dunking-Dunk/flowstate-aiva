import { NextResponse } from "next/server";
import { ADMIN_COOKIE, adminAllowed, cookieFromHeader } from "./adminAuth";
import { ConfigError } from "./config";

/** For admin API routes: null when the caller may continue, else the response to send back. */
export function guard(req: Request): NextResponse | null {
  return adminAllowed(cookieFromHeader(req.headers.get("cookie"), ADMIN_COOKIE))
    ? null
    : NextResponse.json({ error: "login_required" }, { status: 401 });
}

export async function readBody(req: Request): Promise<{ body: unknown } | { response: NextResponse }> {
  try {
    return { body: await req.json() };
  } catch {
    return { response: NextResponse.json({ error: "invalid_json" }, { status: 400 }) };
  }
}

/** A refused edit comes back as 400 with the reason; anything else is a server problem. */
export function failure(err: unknown): NextResponse {
  if (err instanceof ConfigError) return NextResponse.json({ error: "invalid", message: err.message }, { status: 400 });
  console.error(err);
  return NextResponse.json({ error: "save_failed" }, { status: 500 });
}
