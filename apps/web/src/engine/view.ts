import type { Chip, LangCode, SlotValue } from "@/core/types";
import type { SlotsFile } from "@/nlu";
import { inr, replyLang } from "./replies";

/** How a slot value reads on screen, in the customer's language (names from `slots.json`, never invented). */
export function displayValue(spec: SlotsFile["slots"][string], value: string | number, lang: LangCode): string {
  const l = replyLang(lang);
  if (spec.type === "entity" || spec.type === "choice") {
    const v = spec.values.find((x) => x.id === value);
    return v ? (v.names?.[l] ?? v.label) : String(value);
  }
  const n = typeof value === "number" ? value : Number(value);
  const text = spec.type === "money" ? inr(n) : String(n);
  const chip = spec.chip;
  const format = (n === 1 ? chip?.formatOne?.[l] : undefined) ?? chip?.format?.[l] ?? chip?.format?.en;
  return format ? format.replace("{value}", text) : text;
}

/** Name used inside a sentence ("tickets to Airport"): the plain name, without the chip's format. */
export function plainValue(spec: SlotsFile["slots"][string], value: string | number, lang: LangCode): string {
  if (spec.type === "entity" || spec.type === "choice") return displayValue(spec, value, lang);
  return spec.type === "money" ? inr(Number(value)) : String(value);
}

/** The detail chips, in the pack's slot order. Only filled slots show. */
export function chipsFor(file: SlotsFile, slots: Record<string, SlotValue>, lang: LangCode): Chip[] {
  const l = replyLang(lang);
  const chips: Chip[] = [];
  for (const [slot, spec] of Object.entries(file.slots)) {
    const sv = slots[slot];
    if (!sv) continue;
    chips.push({
      slot,
      label: spec.chip?.label?.[l] ?? spec.chip?.label?.en ?? slot,
      value: displayValue(spec, sv.value as string | number, lang),
      confirmed: sv.confirmed,
    });
  }
  return chips;
}
