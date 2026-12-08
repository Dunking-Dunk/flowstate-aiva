import { describe, expect, it } from "vitest";
import type { SeenPerson } from "@/modules/vision/people";
import { chipsFor } from "@/modules/vision/strip";

const person = (id: string, side: SeenPerson["side"], x: number, talking = false): SeenPerson => ({
  id,
  side,
  near: 0.5,
  facing: true,
  talking,
  box: { x, y: 0.3, width: 0.2, height: 0.3 },
  lips: { mouth: 0, step: 0, moves: 0 },
});

describe("who the strip shows", () => {
  const people = [person("p1", "right", 0.05), person("p2", "left", 0.75, true), person("p3", "centre", 0.4)];

  it("lays people out as they stand", () => {
    expect(chipsFor(people, null).map((c) => c.id)).toEqual(["p2", "p3", "p1"]);
  });

  it("names a customer only when the agent has", () => {
    expect(chipsFor(people, null).some((c) => c.customer)).toBe(false);
    expect(chipsFor(people, "p3").filter((c) => c.customer).map((c) => c.id)).toEqual(["p3"]);
    expect(chipsFor(people, "p2")[0]).toMatchObject({ talking: true, customer: true });
  });
});
