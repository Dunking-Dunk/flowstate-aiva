import { describe, expect, it } from "vitest";
import { createCues, EMPTY_SCENE, Gaze, gestureFor, type Cue, type Scene } from "@/modules/avatar/director";
import type { SeenPerson } from "@/modules/vision/people";

const scene = (change: Partial<Scene>): Scene => ({ ...EMPTY_SCENE, ...change });
const person = (id: string, x: number, change: Partial<SeenPerson> = {}): SeenPerson => ({
  id,
  near: 0.5,
  facing: true,
  talking: false,
  side: "centre",
  box: { x, y: 0.35, width: 0.2, height: 0.3 },
  lips: { mouth: 0, step: 0, moves: 0 },
  ...change,
});

describe("which gesture", () => {
  const name = (before: Partial<Scene>, now: Partial<Scene>) => gestureFor(scene(before), scene(now))?.name ?? null;

  it("waves to someone who stops, and not again while they stay", () => {
    expect(name({}, { present: true })).toBe("handup");
    expect(name({ present: true }, { present: true })).toBeNull();
    expect(name({ present: true }, {})).toBeNull();
  });

  it("matches the moment of a visit", () => {
    expect(name({ state: "DISCOVER" }, { state: "COMPARE", products: "a,b" })).toBe("side");
    expect(name({ products: "a" }, { products: "a", total: 40 })).toBe("ok");
    expect(name({ state: "PAY", total: 40 }, { state: "BILL", total: 40 })).toBe("thumbup");
    expect(name({ state: "BILL" }, { state: "END" })).toBe("namaste");
    expect(name({}, { missed: true })).toBe("shrug");
    expect(name({}, { staff: true })).toBe("namaste");
  });

  it("does nothing when the screen is cleared", () => {
    expect(name({ state: "BILL", total: 40, products: "a", present: true }, {})).toBeNull();
  });
});

describe("where she looks", () => {
  it("looks to the side the customer stands on", () => {
    // right of the camera's picture is the customer's left
    expect(new Gaze().update([person("p1", 0.7)], 0)!.x).toBeCloseTo(-0.3);
  });

  it("aims again only on a real move or after a while", () => {
    const gaze = new Gaze();
    gaze.update([person("p1", 0.4)], 0);
    expect(gaze.update([person("p1", 0.42)], 100)).toBeNull();
    expect(gaze.update([person("p1", 0.6)], 200)).not.toBeNull();
    expect(gaze.update([person("p1", 0.6)], 2300)).not.toBeNull();
  });

  it("glances at a newcomer, then turns to whoever talks", () => {
    const gaze = new Gaze();
    gaze.update([person("p1", 0.4)], 0);
    const two = [person("p1", 0.4, { talking: true }), person("p2", 0.75)];
    expect(gaze.update(two, 100)!.x).toBeCloseTo(-0.35);
    expect(gaze.update(two, 500)).toBeNull();
    expect(gaze.update(two, 1400)!.x).toBeCloseTo(0);
  });

  it("has nowhere to look with nobody there", () => {
    expect(new Gaze().update([], 0)).toBeNull();
  });
});

describe("cues to the character", () => {
  it("plays a recent gesture to a character that has only just loaded, but not an old one", () => {
    let now = 0;
    const cues = createCues(() => now);
    cues.send({ gesture: { name: "ok", seconds: 2 } });
    const got: Cue[] = [];
    now = 1000;
    cues.subscribe((c) => got.push(c))();
    expect(got).toHaveLength(1);
    cues.send({ gesture: { name: "ok", seconds: 2 } });
    now = 9000;
    cues.subscribe((c) => got.push(c));
    expect(got).toHaveLength(1);
  });
});
