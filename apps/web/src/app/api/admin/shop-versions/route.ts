import { NextResponse } from "next/server";
import type { SettingsActor } from "@/core/shopSettings";
import { z } from "zod";
import { authorize } from "@/core/adminAccess";
import { failure, readBody } from "@/core/adminGuard";
import { restoreVersion } from "@/core/publish";

export const dynamic = "force-dynamic";

const Body = z.strictObject({ restore: z.number().int().positive() });

/** POST { restore }: puts an earlier version of this shop's own settings back, as a new version. */
export async function POST(req: Request) {
  const access = await authorize(req, "shop.settings");
  if (!access.ok) return access.response;
  if (access.shop === "demo") return NextResponse.json({ error: "demo_uses_platform_settings" }, { status: 409 });
  const read = await readBody(req);
  if ("response" in read) return read.response;
  const parsed = Body.safeParse(read.body);
  if (!parsed.success) return NextResponse.json({ error: "invalid", message: z.prettifyError(parsed.error) }, { status: 400 });
  try {
    await restoreVersion({ shopId: access.shop }, parsed.data.restore, access.actor.role as SettingsActor, access.who);
    return NextResponse.json({ ok: true });
  } catch (err) {
    return failure(err);
  }
}
