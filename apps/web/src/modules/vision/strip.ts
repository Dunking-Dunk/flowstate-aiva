import type { SeenPerson } from "./people";

/**
 * What the strip under the assistant shows: one chip a person, laid out as they stand. The browser only knows whose lips move;
 * who the customer is comes from the voice agent (aiva.heard), so without it nobody is named as the customer.
 */
export interface Chip {
  id: string;
  side: SeenPerson["side"];
  talking: boolean;
  customer: boolean;
}

const ORDER = { left: 0, centre: 1, right: 2 };

export const chipsFor = (people: SeenPerson[], customerId: string | null): Chip[] =>
  [...people]
    // The camera's picture is the other way round from the screen: further right in it is further left for the customer.
    .sort((a, b) => ORDER[a.side] - ORDER[b.side] || b.box.x - a.box.x)
    .map((p) => ({ id: p.id, side: p.side, talking: p.talking, customer: p.id === customerId }));
