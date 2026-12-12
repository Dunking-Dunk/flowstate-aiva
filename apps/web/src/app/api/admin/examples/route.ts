import { NextResponse } from "next/server";
import { z } from "zod";
import { authorize } from "@/core/adminAccess";
import { failure, readBody } from "@/core/adminGuard";
import { ExamplesSchema } from "@/core/examples";
import { examplesOf, runExample } from "@/core/exampleRun";
import { shopPacks } from "@/core/shopCatalog";
import { getShop, saveExampleResult, saveExamples } from "@/modules/postgres/data.mjs";
import { mirrorAudit } from "@/modules/postgres/mirror";
import { getPool } from "@/modules/postgres/pool";

export const dynamic = "force-dynamic";

const Body = z.union([z.strictObject({ examples: ExamplesSchema.nullable() }), z.strictObject({ run: z.string().max(40) })]);

/**
 * POST { examples }: the shop's example conversations (null goes back to the starters). { run: id }: says that one to the assistant on the draft and answers
 * with what held. Our team only, like the pages whose draft it tries.
 */
export async function POST(req: Request) {
  const access = await authorize(req, "shop.agent");
  if (!access.ok) return access.response;
  if (access.shop === "demo") return NextResponse.json({ error: "demo_uses_platform_settings" }, { status: 409 });
  const read = await readBody(req);
  if ("response" in read) return read.response;
  const parsed = Body.safeParse(read.body);
  if (!parsed.success) return NextResponse.json({ error: "invalid", message: parsed.error.issues[0]?.message ?? z.prettifyError(parsed.error) }, { status: 400 });
  const pool = getPool();
  const shop = pool ? await getShop(pool, access.shop) : null;
  if (!pool || !shop) return NextResponse.json({ error: "not_found", message: "That shop could not be read." }, { status: 404 });
  try {
    const packs = await shopPacks(shop.id);
    if ("examples" in parsed.data) {
      const { examples } = parsed.data;
      const stranger = examples?.find((e) => !packs.includes(e.pack));
      if (stranger) return NextResponse.json({ error: "invalid", message: `This shop has no ${stranger.pack} counter.` }, { status: 400 });
      await saveExamples(pool, shop.id, examples);
      mirrorAudit("config", "shop.examples.saved", null, { count: examples?.length ?? 0 }, shop.id, access.who);
      return NextResponse.json({ ok: true });
    }
    const id = parsed.data.run;
    const example = (await examplesOf(shop, packs)).examples.find((e) => e.id === id);
    if (!example) return NextResponse.json({ error: "not_found", message: "That example is not saved." }, { status: 404 });
    const result = await runExample(shop, example);
    await saveExampleResult(pool, shop.id, example.id, result);
    return NextResponse.json({ ok: true, result });
  } catch (err) {
    return failure(err);
  }
}
