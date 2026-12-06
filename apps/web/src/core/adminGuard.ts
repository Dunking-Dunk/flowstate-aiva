import { NextResponse } from "next/server";
import { ConfigError } from "./config";

export async function readBody(req: Request): Promise<{ body: unknown } | { response: NextResponse }> {
  try {
    return { body: await req.json() };
  } catch {
    return { response: NextResponse.json({ error: "invalid_json" }, { status: 400 }) };
  }
}

/** A refused edit comes back as 400 with the reason; anything else is a server problem. */
export function failure(err: unknown): NextResponse {
  if (err instanceof ConfigError) {
    const conflict = err.name === "Conflict"; // the thing changed under the request: not a bad request, but not what the caller expected
    return NextResponse.json({ error: conflict ? "conflict" : "invalid", message: err.message }, { status: conflict ? 409 : 400 });
  }
  console.error(err);
  return NextResponse.json({ error: "save_failed" }, { status: 500 });
}
