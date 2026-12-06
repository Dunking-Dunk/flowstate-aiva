import { ConfigError } from "./config";
import { freshId, type Item } from "@/modules/catalog/csv";

/**
 * A photo of a menu board becomes a DRAFT catalog (docs/PLATFORM-PLAN.md, workstream G). A vision model reads the names and prices; this module turns what it said
 * into rows and nothing more. It never saves: the manager sees the rows, fixes what the model got wrong and confirms, through the same preview-and-confirm import as a
 * spreadsheet. A price a model misread must never reach a customer unreviewed, and nothing here can make that happen.
 *
 * The call goes through OpenRouter, like the rest of the language-model use (OPENROUTER_API_KEY), asking only for providers that keep no data unless the install
 * says otherwise. Server-side only.
 */
export type FetchLike = (url: string, init: { method: string; headers: Record<string, string>; body: string; signal?: AbortSignal }) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

export const MAX_IMAGE_BYTES = 4 * 1024 * 1024;
const MIME = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/;
const MAX_ROWS = 150;

export interface Draft {
  items: Item[];
  /** What was read but not used, with the reason: a line with no price, a price that is not rupees. */
  skipped: string[];
}

/** Checks that `image` is a PNG, JPEG or WebP data URL of a sensible size. */
export function checkImage(image: unknown): string {
  if (typeof image !== "string") throw new ConfigError("Send the photo as an image.");
  const m = MIME.exec(image);
  if (!m) throw new ConfigError("The photo must be a PNG, JPEG or WebP image.");
  if (Math.floor((m[2].length * 3) / 4) > MAX_IMAGE_BYTES) throw new ConfigError("The photo is too big (the limit is 4 MB). Take it closer or at a lower quality.");
  return image;
}

const PROMPT =
  'This is a photo of a menu board or printed menu from a shop in India. Read it and answer with JSON only, in this form: {"items":[{"name":"Masala Chai","price":40,"category":"tea"}]}. ' +
  "Rules: one entry for each item that has a price printed next to it; price is the number in rupees (if there are sizes, the smallest price); " +
  "category is a short lowercase word from the heading it is under, or leave it out; copy names as printed; never invent an item or a price; skip anything you cannot read.";

/** Pulls the first JSON object out of a model's reply, which may have text or code fences around it. */
function jsonOf(text: string): unknown {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) throw new ConfigError("The model did not return a menu. Try a clearer photo.");
  try {
    return JSON.parse(text.slice(start, end + 1));
  } catch {
    throw new ConfigError("The model's answer could not be read. Try again, or a clearer photo.");
  }
}

/** Pure: the rows a model's answer makes, with ids that do not clash with `existing` or each other. */
export function draftFromAnswer(answer: unknown, existing: Item[] = []): Draft {
  const list = (answer as { items?: unknown })?.items;
  if (!Array.isArray(list)) throw new ConfigError("The model did not return a menu. Try a clearer photo.");
  const taken = new Set(existing.map((i) => i.id));
  const byLabel = new Map(existing.map((i) => [i.label.trim().toLowerCase(), i.id]));
  const items: Item[] = [];
  const skipped: string[] = [];
  const named = new Set<string>();
  for (const raw of list.slice(0, MAX_ROWS)) {
    const r = raw as { name?: unknown; price?: unknown; category?: unknown };
    const name = typeof r?.name === "string" ? r.name.trim().replace(/\s+/g, " ").slice(0, 80) : "";
    const price = typeof r?.price === "number" ? r.price : typeof r?.price === "string" ? Number(r.price.replace(/[₹,\s]|rs\.?/gi, "")) : NaN;
    if (!name) {
      skipped.push("A line with no name.");
      continue;
    }
    if (!Number.isFinite(price) || price <= 0 || price > 100_000) {
      skipped.push(`${name}: no usable price.`);
      continue;
    }
    if (named.has(name.toLowerCase())) {
      skipped.push(`${name}: listed twice.`);
      continue;
    }
    named.add(name.toLowerCase());
    // A name that is already in the catalog updates that item, instead of adding a second one.
    const known = byLabel.get(name.toLowerCase());
    const id = known ?? freshId(name, new Set([...taken, ...items.map((i) => i.id)]));
    const category = typeof r.category === "string" ? r.category.trim().toLowerCase().replace(/[^a-z0-9 -]/g, "").slice(0, 30) : "";
    items.push({ id, label: name, price: Math.round(price), attrs: { kind: "item", ...(category ? { category } : {}) } });
  }
  if (list.length > MAX_ROWS) skipped.push(`Only the first ${MAX_ROWS} items were read.`);
  if (items.length === 0) throw new ConfigError("No items with prices could be read from that photo. Try a clearer, closer one.");
  return { items, skipped };
}

/** Reads a menu photo (a data URL) into a draft. `fetchImpl` is for tests. */
export async function draftFromPhoto(image: unknown, existing: Item[], fetchImpl: FetchLike = fetch as unknown as FetchLike, env: NodeJS.ProcessEnv = process.env): Promise<Draft> {
  const url = checkImage(image);
  const key = env.OPENROUTER_API_KEY?.trim();
  if (!key) throw new ConfigError("Reading a menu photo needs an OpenRouter key (OPENROUTER_API_KEY) on this install.");
  const model = env.MENU_PHOTO_MODEL?.trim() || env.OPENROUTER_MODEL?.trim() || "google/gemini-3.5-flash-lite";
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 45_000);
  try {
    const res = await fetchImpl("https://openrouter.ai/api/v1/chat/completions", {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      signal: ctl.signal,
      body: JSON.stringify({
        model,
        temperature: 0,
        max_tokens: 4000,
        provider: { data_collection: env.OPENROUTER_DATA_COLLECTION?.trim() === "allow" ? "allow" : "deny" },
        messages: [{ role: "user", content: [{ type: "text", text: PROMPT }, { type: "image_url", image_url: { url } }] }],
      }),
    });
    if (!res.ok) throw new ConfigError(`The photo could not be read right now (the service answered ${res.status}). Try again, or use a spreadsheet.`);
    const body = (await res.json()) as { choices?: { message?: { content?: unknown } }[] };
    const content = body.choices?.[0]?.message?.content;
    const text = typeof content === "string" ? content : Array.isArray(content) ? content.map((p) => (p as { text?: string }).text ?? "").join("") : "";
    return draftFromAnswer(jsonOf(text), existing);
  } catch (err) {
    if (err instanceof ConfigError) throw err;
    throw new ConfigError((err as Error).name === "AbortError" ? "Reading the photo took too long. Try again." : "The photo could not be read right now. Try again, or use a spreadsheet.");
  } finally {
    clearTimeout(timer);
  }
}
