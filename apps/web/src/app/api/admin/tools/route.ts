import { NextResponse } from "next/server";
import { z } from "zod";
import { authorize } from "@/core/adminAccess";
import { failure, readBody } from "@/core/adminGuard";
import { ToolsSettingsSchema } from "@/core/customTools";
import { allowedHostsFrom } from "@/core/safeFetch";
import { saveDraft } from "@/core/publish";
import { saveSettings } from "@/core/shops";
import { getShop } from "@/modules/postgres/data.mjs";
import { getPool } from "@/modules/postgres/pool";

export const dynamic = "force-dynamic";

const Body = z.strictObject({ tools: ToolsSettingsSchema, draft: z.boolean().optional() });

/**
 * GET: this shop's tools, the hosts the platform approved, and for each secret a tool names, whether the server has it (never its value).
 * PATCH { tools }: saves them. Platform admin only: a shop manager never reaches this (see PERMISSIONS "shop.agent").
 */
export async function GET(req: Request) {
  const access = await authorize(req, "shop.agent");
  if (!access.ok) return access.response;
  const pool = getPool();
  if (!pool || access.shop === "demo") return NextResponse.json({ error: "demo_uses_platform_settings" }, { status: 409 });
  const shop = await getShop(pool, access.shop);
  if (!shop) return NextResponse.json({ error: "not_found" }, { status: 404 });
  const tools = ToolsSettingsSchema.safeParse(shop.settings.tools ?? {});
  const names = new Set((tools.success ? (tools.data.list ?? []) : []).flatMap((t) => t.headers.map((h) => h.secret)));
  return NextResponse.json({
    shop: { id: shop.id, name: shop.name },
    tools: tools.success ? tools.data : {},
    allowedHosts: allowedHostsFrom(),
    secrets: Object.fromEntries([...names].map((n) => [n, !!process.env[n]])),
  });
}

export async function PATCH(req: Request) {
  const access = await authorize(req, "shop.agent");
  if (!access.ok) return access.response;
  if (access.shop === "demo") return NextResponse.json({ error: "demo_uses_platform_settings" }, { status: 409 });
  const read = await readBody(req);
  if ("response" in read) return read.response;
  const parsed = Body.safeParse(read.body);
  if (!parsed.success) return NextResponse.json({ error: "invalid", message: z.prettifyError(parsed.error) }, { status: 400 });
  try {
    if (parsed.data.draft) await saveDraft({ shopId: access.shop }, { tools: parsed.data.tools }, [], "platform_admin");
    else await saveSettings({ shopId: access.shop }, { tools: parsed.data.tools }, "platform_admin", access.who);
    return NextResponse.json({ ok: true, appliesFrom: "the next customer" });
  } catch (err) {
    return failure(err);
  }
}
