import { NextResponse } from "next/server";
import { z } from "zod";
import { authorize } from "@/core/adminAccess";
import { readBody } from "@/core/adminGuard";
import { TestToolSchema } from "@/core/customTools";
import { FAILURE_TEXT, testCustomTool } from "@/core/toolRunner";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const Body = z.strictObject({ tool: TestToolSchema, args: z.record(z.string(), z.unknown()).default({}) });

/**
 * POST { tool, args }: makes the request a tool describes (saved or not) and returns the whole answer with every value in it, so the admin can choose which
 * fields the assistant may use. It runs through the same code, the same approved-host list and the same limits as a live call.
 */
export async function POST(req: Request) {
  const access = await authorize(req, "shop.agent");
  if (!access.ok) return access.response;
  const read = await readBody(req);
  if ("response" in read) return read.response;
  const parsed = Body.safeParse(read.body);
  if (!parsed.success) return NextResponse.json({ error: "invalid", message: z.prettifyError(parsed.error) }, { status: 400 });
  const r = await testCustomTool(parsed.data.tool, parsed.data.args, `test:${access.shop}`);
  return NextResponse.json(r.ok ? r : { ...r, message: FAILURE_TEXT[r.reason], detail: r.detail });
}
