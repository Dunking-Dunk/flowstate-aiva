import { NextResponse } from "next/server";
import { z } from "zod";
import { authorize } from "@/core/adminAccess";
import { failure, readBody } from "@/core/adminGuard";
import { DataSettingsSchema } from "@/core/dataPolicy";
import { purgeShop } from "@/core/retention";
import { allowedHostsFrom } from "@/core/safeFetch";
import { emailConfig, whatsappConfig } from "@/modules/notify/providers";
import { saveDraft } from "@/core/publish";
import { saveSettings } from "@/core/shops";
import { getShop } from "@/modules/postgres/data.mjs";
import { getPool } from "@/modules/postgres/pool";

export const dynamic = "force-dynamic";

const Body = z.strictObject({ data: DataSettingsSchema, draft: z.boolean().optional() });

/** GET: this shop's data settings, the approved hosts, and whether the webhook's secret is set (never its value). */
export async function GET(req: Request) {
  const access = await authorize(req, "shop.agent");
  if (!access.ok) return access.response;
  const pool = getPool();
  if (!pool || access.shop === "demo") return NextResponse.json({ error: "demo_uses_platform_settings" }, { status: 409 });
  const shop = await getShop(pool, access.shop);
  if (!shop) return NextResponse.json({ error: "not_found" }, { status: 404 });
  const data = DataSettingsSchema.safeParse(shop.settings.data ?? {});
  return NextResponse.json({ data: data.success ? data.data : {}, allowedHosts: allowedHostsFrom(), secretSet: !!(data.success && data.data.webhook?.secret && process.env[data.data.webhook.secret]) });
}

/**
 * PATCH { data }: what is kept, for how long, the consent line and where orders go. Platform admin only. When a retention is set, older conversations are deleted
 * now (not only at the next hourly check), and the answer says how many.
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
    // A draft changes nothing yet, so nothing is deleted and nothing is warned about until it is published (the draft bar shows the check).
    if (parsed.data.draft) {
      await saveDraft({ shopId: access.shop }, { data: parsed.data.data }, [], "platform_admin");
      return NextResponse.json({ ok: true, appliesFrom: "when published", removed: 0, warnings: [] });
    }
    const effective = await saveSettings({ shopId: access.shop }, { data: parsed.data.data }, "platform_admin", access.who);
    const data = effective.data ?? {}; // the whole of it: a save carries only what was changed
    const removed = await purgeShop(access.shop, data.retentionDays, access.who);
    let host = "";
    try {
      host = new URL(data.webhook?.url ?? "").hostname.toLowerCase();
    } catch {
      /* no address */
    }
    const warnings = host && !allowedHostsFrom().includes(host) ? [`${host} is not an approved host yet, so orders cannot be sent there. Ask for it to be added to TOOL_ALLOWED_HOSTS on the server.`] : [];
    if (data.webhook?.whatsapp && !whatsappConfig()) warnings.push("WhatsApp is not set up on the server yet (WHATSAPP_TOKEN, WHATSAPP_PHONE_NUMBER_ID, WHATSAPP_TEMPLATE), so no WhatsApp message will go out.");
    if (data.webhook?.email && !emailConfig()) warnings.push("Email is not set up on the server yet (RESEND_API_KEY, EMAIL_FROM), so no email will go out.");
    return NextResponse.json({ ok: true, appliesFrom: "the next customer", removed, warnings });
  } catch (err) {
    return failure(err);
  }
}
