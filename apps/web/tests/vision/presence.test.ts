import { describe, expect, it } from "vitest";
import { faceFromLandmarks, PresenceTracker, worthKeeping, type Face, type PresenceEvent } from "@/modules/vision/presence";

const looking: Face = { width: 0.2, facing: true };
const away: Face = { width: 0.2, facing: false };
const far: Face = { width: 0.05, facing: true };

/** Feeds the same faces every 200 ms for `ms`, from `from`; returns what happened and when it stopped. */
function watch(t: PresenceTracker, faces: Face[], from: number, ms: number) {
  const events: PresenceEvent[] = [];
  let now = from;
  for (; now < from + ms; now += 200) {
    const e = t.update(faces, now);
    if (e) events.push(e);
  }
  return { events, now };
}

describe("camera presence", () => {
  it("greets someone who stops and looks, once", () => {
    const t = new PresenceTracker();
    expect(watch(t, [looking], 0, 5000).events).toEqual(["arrived"]);
    expect(t.present).toBe(true);
  });

  it("ignores a passer-by, a person looking elsewhere and someone far away", () => {
    for (const faces of [[away], [far], []] as Face[][]) expect(watch(new PresenceTracker(), faces, 0, 10_000).events).toEqual([]);
    const t = new PresenceTracker();
    const passing = watch(t, [looking], 0, 800);
    expect([...passing.events, ...watch(t, [], passing.now, 3000).events]).toEqual([]);
  });

  it("forgives one lost frame while waiting", () => {
    const t = new PresenceTracker();
    const a = watch(t, [looking], 0, 800);
    const b = watch(t, [], a.now, 200);
    expect(watch(t, [looking], b.now, 800).events).toEqual(["arrived"]);
  });

  it("keeps the visit while they look away or step out for a moment, and ends it when they stay gone", () => {
    const t = new PresenceTracker();
    let r = watch(t, [looking], 0, 2000);
    r = watch(t, [away], r.now, 20_000);
    expect(r.events).toEqual([]);
    r = watch(t, [], r.now, 3000);
    expect(r.events).toEqual([]);
    r = watch(t, [looking], r.now, 1000);
    expect(r.events).toEqual([]);
    expect(watch(t, [far], r.now, 7000).events).toEqual(["left"]);
    expect(t.present).toBe(false);
  });

  it("does not count time while the page was asleep", () => {
    const t = new PresenceTracker();
    watch(t, [looking], 0, 2000);
    expect(t.update([], 60_000)).toBe(null);
    expect(t.present).toBe(true);
  });
});

describe("a face from its mesh points", () => {
  const mesh = (nose: { x: number; y: number }) => {
    const points = Array.from({ length: 468 }, () => ({ x: 0.5, y: 0.5 }));
    points[1] = nose;
    points[33] = { x: 0.4, y: 0.45 };
    points[263] = { x: 0.6, y: 0.45 };
    points[10] = { x: 0.5, y: 0.3 };
    points[152] = { x: 0.5, y: 0.7 };
    return points;
  };

  it("is facing with the nose in the middle, and not when turned or looking down", () => {
    expect(faceFromLandmarks(mesh({ x: 0.5, y: 0.53 })).facing).toBe(true);
    expect(faceFromLandmarks(mesh({ x: 0.42, y: 0.53 })).facing).toBe(false);
    expect(faceFromLandmarks(mesh({ x: 0.5, y: 0.65 })).facing).toBe(false);
  });

  it("measures how wide it is", () => {
    expect(faceFromLandmarks(mesh({ x: 0.5, y: 0.53 })).width).toBeCloseTo(0.2);
  });
});

describe("worthKeeping", () => {
  const view = (state: string, lines = 0) => ({ state, cart: Array.from({ length: lines }, () => ({})) });

  it("holds an order that has begun", () => {
    for (const state of ["BROWSE", "COMPARE", "UPSELL", "CONFIRM", "PAY"]) expect(worthKeeping(view(state))).toBe(true);
    expect(worthKeeping(view("DISCOVER", 1))).toBe(true);
  });

  it("does not hold a bare hello, or a finished sale", () => {
    expect(worthKeeping(undefined)).toBe(false);
    expect(worthKeeping(view("IDLE"))).toBe(false);
    expect(worthKeeping(view("DISCOVER"))).toBe(false);
    expect(worthKeeping(view("BILL", 2))).toBe(false);
    expect(worthKeeping(view("END", 2))).toBe(false);
  });
});
