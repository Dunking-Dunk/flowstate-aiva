import { NextResponse } from "next/server";
import { authorize } from "@/core/adminAccess";
import { failure } from "@/core/adminGuard";
import { applyTemplateUpdate, planTemplateUpdate } from "@/core/templateUpdate";
import { DEFAULT_SHOP } from "@/core/shops";

export const dynamic = "force-dynamic";

const demo = () => NextResponse.json({ error: "invalid", message: "The demo shop is the platform's own install and has no template to update." }, { status: 400 });

/** GET  what updating this shop to its template's newest version would add and change, and what it would leave because the shop changed it. Writes nothing. */
export async function GET(req: Request) {
  const access = await authorize(req, "catalog.read");
  if (!access.ok) return access.response;
  if (access.shop === DEFAULT_SHOP) return demo();
  try {
    return NextResponse.json({ plan: await planTemplateUpdate(access.shop) });
  } catch (err) {
    return failure(err);
  }
}

/** POST  does it. The shop's manager may accept the update for their own shop. */
export async function POST(req: Request) {
  const access = await authorize(req, "catalog.edit");
  if (!access.ok) return access.response;
  if (access.shop === DEFAULT_SHOP) return demo();
  try {
    return NextResponse.json({ ok: true, plan: await applyTemplateUpdate(access.shop, access.who) });
  } catch (err) {
    return failure(err);
  }
}
