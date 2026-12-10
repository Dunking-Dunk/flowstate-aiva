import { sharedMap } from "@/core/shared";
import { readFileSync } from "node:fs";
import path from "node:path";
import { z } from "zod";
import { PACKS_DIR } from "@/core/paths";
import { buildMachine, loadFlow, type FlowMachine, type FlowSpec } from "@/flow";
import { loadSlots, slotsStamp, type SlotsFile } from "@/nlu";
import { SHARED_REPLIES, type Replies } from "./replies";

/**
 * Everything the brain reads for one vertical pack (PLAN 5.7): flow, how slots are read,
 * reply templates and the upsell rule. All data; the engine has no pack-specific code.
 */
const UpsellSchema = z.object({
  offers: z
    .array(
      z.object({
        /** A catalog item id. Its label and price come from the catalog. */
        item: z.string(),
        /** Quantity follows the main item (a return ticket per passenger) instead of being 1. */
        perUnit: z.boolean().default(false),
        /** Only offer after one of these items was chosen. */
        when: z.object({ chosen: z.array(z.string()) }).optional(),
      }),
    )
    .default([]),
});
export type UpsellFile = z.infer<typeof UpsellSchema>;

const RepliesSchema = z.record(z.string(), z.record(z.string(), z.string()));

export interface PackBundle {
  id: string;
  flow: FlowSpec;
  machine: FlowMachine;
  slots: SlotsFile;
  replies: Replies;
  upsell: UpsellFile;
}

const cache = sharedMap<string, PackBundle>("engine_packs");

function readJson(dir: string, packId: string, file: string): unknown {
  return JSON.parse(readFileSync(path.join(dir, "vertical", packId, file), "utf8"));
}

export function loadPack(packId: string, dir: string = PACKS_DIR): PackBundle {
  const key = `${dir}|${packId}|${slotsStamp(packId, dir)}`; // an edit of the places in the admin reloads it
  const hit = cache.get(key);
  if (hit) return hit;
  const flow = loadFlow(packId, dir);
  const bundle: PackBundle = {
    id: packId,
    flow,
    machine: buildMachine(flow),
    slots: loadSlots(packId, dir),
    replies: { ...SHARED_REPLIES, ...RepliesSchema.parse(readJson(dir, packId, "replies.json")) }, // a pack may word its own
    upsell: UpsellSchema.parse(readJson(dir, packId, "upsell.json")),
  };
  cache.set(key, bundle);
  return bundle;
}
