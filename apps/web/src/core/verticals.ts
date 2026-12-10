import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import { PACKS_DIR } from "./paths";

/**
 * The kinds of shop AIVA can run (a cafe, a cinema counter, a TV showroom...) are the folders of `packs/vertical/` that hold a `pack.json`. Adding a vertical is
 * adding that folder; no list in the code needs to change. Server-side only (it reads the disk); the checks of a file's shape are in the schemas that use it.
 */
export const VERTICAL_ID = /^[a-z0-9]+(-[a-z0-9]+)*$/;

let cached: { dir: string; stamp: number; ids: string[] } | null = null;

/** The vertical ids, sorted. Read again only when the folder changed (a vertical was added or removed). */
export function listVerticals(packsDir: string = PACKS_DIR): string[] {
  const root = path.join(packsDir, "vertical");
  let stamp = 0;
  try {
    stamp = fs.statSync(root).mtimeMs;
  } catch {
    return [];
  }
  if (cached && cached.dir === root && cached.stamp === stamp) return cached.ids;
  const ids = fs
    .readdirSync(root, { withFileTypes: true })
    .filter((d) => d.isDirectory() && VERTICAL_ID.test(d.name) && fs.existsSync(path.join(root, d.name, "pack.json")))
    .map((d) => d.name)
    .sort();
  cached = { dir: root, stamp, ids };
  return ids;
}

export const isVertical = (v: unknown, packsDir?: string): v is string => typeof v === "string" && VERTICAL_ID.test(v) && listVerticals(packsDir).includes(v);

/** What a counter does: its own catalogue type first, then the second one it was given, if any. */
export const offeredPacks = (config: { activePack: string; alsoSells?: string }): string[] =>
  config.alsoSells && config.alsoSells !== config.activePack && isVertical(config.alsoSells) ? [config.activePack, config.alsoSells] : [config.activePack];

/** A schema for "one of the verticals that exist", with the available ones in the message. */
export const VerticalSchema = z.string().superRefine((v, ctx) => {
  if (!isVertical(v)) ctx.addIssue({ code: "custom", message: `"${v}" is not a vertical here (available: ${listVerticals().join(", ") || "none"})` });
});
