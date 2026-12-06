import { NextResponse } from "next/server";
import { authorize } from "@/core/adminAccess";
import { failure, readBody } from "@/core/adminGuard";
import { checklist, setFlag } from "@/core/onboarding";
import { DEFAULT_SHOP } from "@/core/shops";

export const dynamic = "force-dynamic";

const demo = () => NextResponse.json({ error: "invalid", message: "The demo shop has no checklist." }, { status: 400 });

/** GET  what this shop still has to do before it serves customers. */
export async function GET(req: Request) {
  const access = await authorize(req, "shop.settings");
  if (!access.ok) return access.response;
  if (access.shop === DEFAULT_SHOP) return demo();
  try {
    return NextResponse.json(await checklist(access.shop));
  } catch (err) {
    return failure(err);
  }
}

/** POST { flag: "menuReviewed", value }  ticks (or unticks) a step only a person can say is done. */
export async function POST(req: Request) {
  const access = await authorize(req, "shop.settings");
  if (!access.ok) return access.response;
  if (access.shop === DEFAULT_SHOP) return demo();
  const read = await readBody(req);
  if ("response" in read) return read.response;
  const { flag, value } = (read.body ?? {}) as { flag?: unknown; value?: unknown };
  if (typeof flag !== "string" || typeof value !== "boolean") return NextResponse.json({ error: "invalid", message: "Send { flag, value }." }, { status: 400 });
  try {
    await setFlag(access.shop, flag, value);
    return NextResponse.json(await checklist(access.shop));
  } catch (err) {
    return failure(err);
  }
}
