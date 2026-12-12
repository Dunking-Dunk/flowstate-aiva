import { NextResponse } from "next/server";
import { z } from "zod";
import { authorize } from "@/core/adminAccess";
import { failure, readBody } from "@/core/adminGuard";
import { phraseDefaults, phrasesProblem } from "@/core/agentDefaults";
import { AgentSettingsSchema, checkSections } from "@/core/agentPrompt";
import { shopPacks } from "@/core/shopCatalog";
import { saveDraft } from "@/core/publish";
import { saveSettings } from "@/core/shops";
import { getPool } from "@/modules/postgres/pool";

export const dynamic = "force-dynamic";

/** `draft`: keep it as the shop's draft, to try and publish later. */
const Body = z.strictObject({ agent: AgentSettingsSchema, draft: z.boolean().optional() });

/**
 * PATCH { agent: { sections?, phrases? } }: saves how this shop's assistant is worded. Platform admin only. Beyond the schema, each reworded line is held to the
 * line it replaces for the packs this shop runs (it may drop a {placeholder}, never add one). An empty section or line means "use the standard one".
 */
export async function PATCH(req: Request) {
  const access = await authorize(req, "shop.agent");
  if (!access.ok) return access.response;
  if (!getPool() || access.shop === "demo") return NextResponse.json({ error: "demo_uses_platform_settings" }, { status: 409 });
  const read = await readBody(req);
  if ("response" in read) return read.response;
  const parsed = Body.safeParse(read.body);
  if (!parsed.success) return NextResponse.json({ error: "invalid", message: z.prettifyError(parsed.error) }, { status: 400 });
  try {
    const why = phrasesProblem(parsed.data.agent.phrases, phraseDefaults(await shopPacks(access.shop)));
    if (why) return NextResponse.json({ error: "invalid", message: why }, { status: 400 });
    if (parsed.data.draft) await saveDraft({ shopId: access.shop }, { agent: parsed.data.agent }, [], "platform_admin");
    else await saveSettings({ shopId: access.shop }, { agent: parsed.data.agent }, "platform_admin", access.who);
    return NextResponse.json({ ok: true, appliesFrom: "the next customer", warnings: checkSections(parsed.data.agent.sections).warnings.map((w) => w.message) });
  } catch (err) {
    return failure(err);
  }
}
