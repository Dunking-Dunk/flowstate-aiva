import { describe, expect, it } from "vitest";
import { distanceCm, paddedBox } from "@/modules/vision/geometry";

describe("the box drawn round a face", () => {
  it("takes in the forehead, the chin and the sides", () => {
    const b = paddedBox({ x: 0.4, y: 0.3, width: 0.2, height: 0.3 });
    expect(b.x).toBeCloseTo(0.38);
    expect(b.y).toBeCloseTo(0.234);
    expect(b.width).toBeCloseTo(0.24);
    expect(b.height).toBeCloseTo(0.39);
  });

  it("never leaves the picture", () => {
    const b = paddedBox({ x: 0.01, y: 0.02, width: 0.98, height: 0.97 });
    expect(b.x).toBeGreaterThanOrEqual(0);
    expect(b.y).toBeGreaterThanOrEqual(0);
    expect(b.x + b.width).toBeLessThanOrEqual(1);
    expect(b.y + b.height).toBeLessThanOrEqual(1);
  });
});

describe("how far away someone is", () => {
  it("is further for a narrower face, in steps of 5 cm", () => {
    const near = distanceCm(0.4)!;
    const far = distanceCm(0.1)!;
    expect(far).toBeGreaterThan(near);
    expect(near % 5).toBe(0);
    expect(distanceCm(0.26)).toBe(40); // a face a quarter of the picture wide is about 40 cm away
  });

  it("says nothing when there is no width to go on", () => {
    expect(distanceCm(0)).toBeNull();
    expect(distanceCm(Number.NaN)).toBeNull();
  });
});
