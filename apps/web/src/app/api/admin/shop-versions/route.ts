import { NextResponse } from "next/server";
import type { SettingsActor } from "@/core/shopSettings";
import { z } from "zod";
import { authorize } from "@/core/adminAccess";
import { failure, readBody } from "@/core/adminGuard";
import { discardDraft, publishDraft, restoreVersion } from "@/core/publish";
import { purgeShop } from "@/core/retention";

export const dynamic = "force-dynamic";

const Body = z.union([z.strictObject({ restore: z.number().int().positive() }), z.strictObject({ publish: z.literal(true) }), z.strictObject({ discard: z.literal(true) })]);

/**
 * POST { restore }: puts an earlier version of this shop's own settings back, as a new version. { publish } or { discard }: the draft made on the Agent, Tools,
 * Persona and Data pages goes live, or is dropped. Those two are the platform admin's alone.
 */
export async function POST(req: Request) {
  const access = await authorize(req, "shop.settings");
  if (!access.ok) return access.response;
  if (access.shop === "demo") return NextResponse.json({ error: "demo_uses_platform_settings" }, { status: 409 });
  const read = await readBody(req);
  if ("response" in read) return read.response;
  const parsed = Body.safeParse(read.body);
  if (!parsed.success) return NextResponse.json({ error: "invalid", message: z.prettifyError(parsed.error) }, { status: 400 });
  try {
    if ("restore" in parsed.data) await restoreVersion({ shopId: access.shop }, parsed.data.restore, access.actor.role as SettingsActor, access.who);
    else {
      const platform = await authorize(req, "shop.agent");
      if (!platform.ok) return platform.response;
      if ("publish" in parsed.data) {
        const days = await publishDraft({ shopId: platform.shop }, platform.who);
        if (days) await purgeShop(platform.shop, days, platform.who); // a shorter retention applies at once, as it does on a plain save
      }
      else await discardDraft({ shopId: platform.shop });
    }
    return NextResponse.json({ ok: true });
  } catch (err) {
    return failure(err);
  }
}
