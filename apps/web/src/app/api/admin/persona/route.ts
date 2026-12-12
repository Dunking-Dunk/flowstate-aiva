import { NextResponse } from "next/server";
import { z } from "zod";
import { authorize } from "@/core/adminAccess";
import { failure, readBody } from "@/core/adminGuard";
import { BrandSchema } from "@/core/brand";
import { FACES, PersonaSchema, type Face } from "@/core/persona";
import { saveDraft } from "@/core/publish";
import { saveSettings } from "@/core/shops";
import { getPool } from "@/modules/postgres/pool";

export const dynamic = "force-dynamic";

const Body = z.strictObject({ persona: PersonaSchema.optional(), face: z.enum(FACES).optional(), brand: BrandSchema.optional(), draft: z.boolean().optional() });

/** The face is chosen with the two module switches that already decide it (resolveModes): photoreal video wins when on, else the 3D character, else the drawn face. */
const FACE_MODULES: Record<Face, Record<string, { enabled: boolean }>> = {
  character: { "avatar.video": { enabled: false }, "avatar.character": { enabled: true } },
  photoreal: { "avatar.video": { enabled: true }, "avatar.character": { enabled: true } },
  drawn: { "avatar.video": { enabled: false }, "avatar.character": { enabled: false } },
};

/** PATCH { persona?, face?, brand? }: who the assistant is for this shop, and the shop's colour and logo. Platform admin only (a shop manager never reaches it). Reaches the next customer. */
export async function PATCH(req: Request) {
  const access = await authorize(req, "shop.agent");
  if (!access.ok) return access.response;
  if (!getPool() || access.shop === "demo") return NextResponse.json({ error: "demo_uses_platform_settings" }, { status: 409 });
  const read = await readBody(req);
  if ("response" in read) return read.response;
  const parsed = Body.safeParse(read.body);
  if (!parsed.success) return NextResponse.json({ error: "invalid", message: z.prettifyError(parsed.error) }, { status: 400 });
  const { persona, face, brand } = parsed.data;
  try {
    const patch = { ...(persona ? { persona } : {}), ...(face ? { modules: FACE_MODULES[face] } : {}), ...(brand ? { brand } : {}) };
    if (parsed.data.draft) await saveDraft({ shopId: access.shop }, patch, [], "platform_admin");
    else await saveSettings({ shopId: access.shop }, patch, "platform_admin", access.who);
    return NextResponse.json({ ok: true, appliesFrom: "the next customer" });
  } catch (err) {
    return failure(err);
  }
}
