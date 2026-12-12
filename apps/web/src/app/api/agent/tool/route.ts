import { NextResponse } from "next/server";
import { z } from "zod";
import { agentAuthorized } from "@/core/agentLink";
import { currentConfig } from "@/core/configStore";
import { liveTools } from "@/core/customTools";
import { configFor, identityFor } from "@/core/shops";
import { runCustomTool } from "@/core/toolRunner";
import { mirrorAudit } from "@/modules/postgres/mirror";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const Body = z.strictObject({
  shopId: z.string().max(60).optional(),
  kioskId: z.string().max(60).optional(),
  name: z.string().max(60),
  args: z.record(z.string(), z.unknown()).default({}),
  preview: z.boolean().optional(),
});

/**
 * POST { shopId, kioskId, name, args }: the voice agent asks for one of the shop's own tools to be run. The tool is looked up in the shop's settings NOW (so a
 * switch turned off in the admin stops it at once), run by core/toolRunner, and only the fields the admin chose come back. The address and the secret
 * never leave this server. A failure is told to the agent in one plain word; the reason goes to the audit log for the admin.
 */
export async function POST(req: Request) {
  if (!agentAuthorized(req)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "invalid" }, { status: 400 });
  const who = await identityFor(parsed.data.shopId, parsed.data.kioskId);
  if (!who.ok) return NextResponse.json({ error: who.error }, { status: who.status });
  if (parsed.data.preview) who.identity.preview = true; // the draft's tools, while an admin tries them
  const shopId = who.identity.shopId;
  let tool;
  try {
    tool = liveTools(configFor(who.identity, () => currentConfig().config).tools).find((t) => t.name === parsed.data.name);
  } catch (err) {
    console.error(err);
    return NextResponse.json({ ok: false, reason: "unavailable" });
  }
  if (!tool) return NextResponse.json({ ok: false, reason: "unavailable" });
  const run = await runCustomTool(tool, parsed.data.args, shopId ?? "demo");
  mirrorAudit("config", "tool.called", null, { tool: tool.name, ok: run.ok, ms: run.ms, ...(run.ok ? {} : { reason: run.reason, detail: run.detail }) }, shopId, "agent");
  return NextResponse.json(run.ok ? { ok: true, facts: run.facts } : { ok: false, reason: "unavailable" });
}
