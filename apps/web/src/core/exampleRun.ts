import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { loadConfig } from "./config";
import { createRegistry } from "./builtins";
import { ExamplesSchema, MAX_EXAMPLES, judge, screenWords, type Example, type ExampleResult } from "./examples";
import { PACKS_DIR } from "./paths";
import { getPlatform, runTurn } from "./platform";
import { composeConfig, composeForPack, ensureShopCatalog, shippedCatalog, type Identity } from "./shops";
import type { TurnResult } from "./types";
import { getExamples, listKiosks, type KioskRow, type ShopRow } from "@/modules/postgres/data.mjs";
import { shopCatalogItems } from "@/modules/postgres/catalog";
import { getPool } from "@/modules/postgres/pool";

/** The examples a kind of counter starts with (packs/vertical/<id>/examples.json). */
export function starterExamples(pack: string): Example[] {
  const file = path.join(PACKS_DIR, "vertical", pack, "examples.json");
  if (!fs.existsSync(file)) return [];
  const list = JSON.parse(fs.readFileSync(file, "utf8")) as Omit<Example, "pack" | "lang">[];
  // Ids are the type's own, so that two types' "staff" examples do not share a result.
  return ExamplesSchema.parse(list.map((e) => ({ lang: "en", pack, ...e, id: `${pack}-${e.id}` })));
}

/** The starters of several counter types, one from each in turn, so that the limit does not leave a type with none. */
export function startersFor(packs: string[]): Example[] {
  const lists = packs.map(starterExamples);
  const longest = Math.max(0, ...lists.map((l) => l.length));
  return Array.from({ length: longest }, (_, i) => lists.flatMap((l) => (l[i] ? [l[i]] : []))).flat().slice(0, MAX_EXAMPLES);
}

/** A shop's own examples, or the starters of the counter types it runs when it has never saved any. */
export async function examplesOf(shop: ShopRow, packs: string[]): Promise<{ examples: Example[]; own: boolean; results: Record<string, ExampleResult> }> {
  const pool = getPool();
  const row = pool ? await getExamples(pool, shop.id) : null;
  if (row?.examples) return { examples: ExamplesSchema.parse(row.examples), own: true, results: row.results as Record<string, ExampleResult> };
  return { examples: startersFor(packs), own: false, results: (row?.results ?? {}) as Record<string, ExampleResult> };
}

/** The settings an example runs on: the draft where there is one, on the first counter of its type (its settings apply) or on the type alone. */
function working(shop: ShopRow, kiosks: KioskRow[], pack: string) {
  const at = { ...shop, settings: shop.draft ?? shop.settings };
  const found = kiosks.find((k) => k.pack === pack);
  const kiosk = found && { ...found, settings: found.draft ?? found.settings };
  const platform = loadConfig(undefined, undefined, (c) => void createRegistry().resolve(c));
  return { found, config: kiosk ? composeConfig(platform, at, kiosk) : composeForPack(platform, at, pack) };
}

const stamp = (example: Example, config: unknown) => crypto.createHash("sha256").update(JSON.stringify([example, config])).digest("hex").slice(0, 16);

export const stampFor = (shop: ShopRow, kiosks: KioskRow[], example: Example): string => stamp(example, working(shop, kiosks, example.pack).config);

/** How the examples go on the settings in force, or on the draft when there is one. A run on other settings counts as not run. */
export async function exampleStatus(shop: ShopRow, kiosks: KioskRow[], packs: string[]): Promise<{ total: number; passed: number; failed: number; unrun: number }> {
  const { examples, results } = await examplesOf(shop, packs);
  const current = examples.map((e) => (results[e.id]?.stamp === stampFor(shop, kiosks, e) ? results[e.id] : undefined));
  const passed = current.filter((r) => r?.ok).length;
  const failed = current.filter((r) => r && !r.ok).length;
  return { total: examples.length, passed, failed, unrun: examples.length - passed - failed };
}

/**
 * Says an example's lines to the assistant, as a customer typing at a counter would, in a preview: nothing is recorded, no seat is taken, no money moves and
 * no message is sent. A failed example is tried once more, because the model does not read every line the same way twice.
 */
export async function runExample(shop: ShopRow, example: Example): Promise<ExampleResult> {
  const pool = getPool();
  const kiosks = pool ? await listKiosks(pool, shop.id) : [];
  const { found, config } = working(shop, kiosks, example.pack);
  await ensureShopCatalog(shop.id, example.pack);
  // Every price the shop's catalogue holds: the item's own and any priced choice of it (a size, a milk).
  const items = (await shopCatalogItems(example.pack, shop.id)) ?? shippedCatalog(example.pack).items;
  const menu = items.flatMap((i) => [i.price, ...Object.entries(i.attrs ?? {}).flatMap(([key, value]) => (/price|fare/i.test(key) && typeof value === "number" ? [value] : []))]);
  // A type the shop has no counter for is asked for by name; `alsoSells` lets the turn take it.
  const identity: Identity = {
    preview: true,
    shopId: shop.id,
    kioskId: found?.id,
    shop: found ? shop : { ...shop, vertical: example.pack },
    kiosk: found,
  };
  const model = config.modules["nlu.llm"]?.enabled !== false && process.env.LLM_API_KEY ? (process.env.LLM_MODEL ?? "model") : "rules";

  const once = async () => {
    const sessionId = `example-${crypto.randomBytes(8).toString("hex")}`;
    const results: TurnResult[] = [];
    try {
      for (const text of example.says) results.push(await runTurn({ sessionId, lang: example.lang, source: "typed", text, pack: example.pack }, identity));
    } finally {
      await getPlatform().sessions.delete(sessionId);
    }
    return {
      checks: judge(example.expect, results, example.says, menu),
      turns: results.map((r, i) => ({ said: example.says[i], answer: r.reply.text, screen: screenWords(r) })),
    };
  };

  let run = await once();
  let retried = false;
  if (model !== "rules" && run.checks.some((c) => !c.ok)) {
    run = await once();
    retried = true;
  }
  return { ok: run.checks.every((c) => c.ok), at: Date.now(), model, ...(retried ? { retried } : {}), ...run, stamp: stamp(example, config) };
}
