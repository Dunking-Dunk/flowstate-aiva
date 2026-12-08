/**
 * What the idle screen shows: things this shop really sells, from its catalog. Add-ons and metro stations are not things to
 * advertise, and a fare that depends on the journey is named without a price.
 */
export interface Highlight {
  label: string;
  price: number | null;
}

export function highlightsFrom(items: { label: string; price: number; attrs?: Record<string, unknown> }[]): Highlight[] {
  return items
    .filter((i) => i.attrs?.kind !== "addon" && i.attrs?.kind !== "station" && i.attrs?.stock !== false)
    .map((i) => ({ label: i.label, price: i.attrs?.fare === undefined ? i.price : null }));
}

/** Three at a time, moving along the list, never the same one twice on screen. */
export function showing<T>(list: T[], turn: number, size = 3): T[] {
  if (list.length <= size) return list;
  return Array.from({ length: size }, (_, i) => list[(turn * size + i) % list.length]);
}
