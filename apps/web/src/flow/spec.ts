import { readFileSync } from "node:fs";
import path from "node:path";
import { z } from "zod";
import { PACKS_DIR } from "@/core/paths";
import type { FlowState } from "@/core/types";

/**
 * The flow is data (PLAN 3.2, 5.1): a pack's `flow.json` lists the states, the events that move
 * between them, which slots are required, and how the catalog is searched. The engine reads it;
 * nothing about the order of steps is hard-coded.
 *
 * Staff handoff is not a state: it is a flag on the session (the screen stays where it is), so it
 * is not in `global`. RESTART and TIMEOUT_30S are global transitions.
 */
const STATES: readonly FlowState[] = ["IDLE", "DISCOVER", "BROWSE", "COMPARE", "SEATS", "UPSELL", "CONFIRM", "PAY", "BILL", "END"];

const StateSchema = z.object({
  on: z.record(z.string(), z.string()).default({}),
  type: z.literal("final").optional(),
});

export const FlowSpecSchema = z
  .object({
    id: z.string(),
    initial: z.string(),
    maxQuestions: z.number().int().min(1).max(5).default(3),
    slots: z.record(
      z.string(),
      z.object({
        required: z.boolean().optional(),
        /** Price, quantity and phone-style slots: always confirmed explicitly. */
        critical: z.boolean().optional(),
        default: z.string().optional(),
      }),
    ),
    catalog: z.object({
      /** `attrs.kind` of the items this pack sells. */
      kind: z.string(),
      /** Catalog filters; a value like "$size" is read from that slot. */
      filters: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).default({}),
      /** The order may hold several products: choosing adds a line instead of replacing the one chosen before. A shop's selling style can override this. */
      severalProducts: z.boolean().default(false),
      /** Most choices shown on screen (the cheapest, or the best match for the need). TVs show the three best; a counter can show all its fares. */
      maxCards: z.number().int().min(1).max(8).default(3),
      /** Show the products as soon as the customer starts, without asking anything first (films, a billing counter). */
      showAtStart: z.boolean().default(false),
      /** The slot that sets the quantity of each cart line (passengers for tickets). */
      quantityFrom: z.string().optional(),
      /** Slots that only change an item's price (size, milk): changing one after choosing keeps the choice and re-prices the cart, instead of starting the search again. */
      modifiers: z.array(z.string()).default([]),
      /** Put items with the highest `highest` attribute first when the slots in `when` match; otherwise cheapest first. */
      rank: z
        .object({ highest: z.string(), when: z.record(z.string(), z.array(z.string())).default({}) })
        .optional(),
      /** Extra card badges: shown when an item's attribute is at least `atLeast` (and the slots in `when` match). */
      badges: z
        .array(
          z.object({
            reply: z.string(),
            attr: z.string(),
            atLeast: z.number(),
            when: z.record(z.string(), z.array(z.string())).default({}),
          }),
        )
        .default([]),
      /** How two items are compared aloud: which attribute decides, and the reply keys to use. */
      compare: z.object({ attr: z.string(), reply: z.string(), sameReply: z.string() }).optional(),
    }),
    states: z.record(z.string(), StateSchema),
    global: z.record(z.string(), z.string()).default({}),
  })
  .superRefine((spec, ctx) => {
    const names = Object.keys(spec.states);
    const bad = (message: string) => ctx.addIssue({ code: "custom", message });
    for (const n of names) if (!STATES.includes(n as FlowState)) bad(`unknown state "${n}"`);
    if (!names.includes(spec.initial)) bad(`initial state "${spec.initial}" is not defined`);
    const targets = [...Object.values(spec.global), ...names.flatMap((n) => Object.values(spec.states[n].on))];
    for (const t of targets) if (!names.includes(t)) bad(`transition target "${t}" is not a state`);
  });

export type FlowSpec = z.infer<typeof FlowSpecSchema>;

export function parseFlow(raw: unknown): FlowSpec {
  return FlowSpecSchema.parse(raw);
}

export function loadFlow(packId: string, dir: string = PACKS_DIR): FlowSpec {
  const file = path.join(dir, "vertical", packId, "flow.json");
  return parseFlow(JSON.parse(readFileSync(file, "utf8")));
}
