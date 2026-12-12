import { describe, expect, it } from "vitest";
import { People, presenceMessage, presenceSender, type PresenceMessage } from "@/modules/vision/people";
import type { SeenFace } from "@/modules/vision/presence";

const face = (x: number, mouth = 0.02): SeenFace => ({ x, y: 0.3, width: 0.2, height: 0.3, facing: true, mouth });

describe("who is in view", () => {
  it("keeps each person's id while they move, even listed in another order", () => {
    const people = new People();
    const first = people.update([face(0.1), face(0.7)], 0);
    expect(first.map((p) => p.id)).toEqual(["p1", "p2"]);
    expect(people.update([face(0.68), face(0.14)], 100).map((p) => p.id)).toEqual(["p2", "p1"]);
  });

  it("keeps one person on their own as p1, however the camera loses them", () => {
    const people = new People();
    people.update([face(0.4)], 0);
    people.update([], 500);
    expect(people.update([face(0.4)], 1000)[0].id).toBe("p1");
    expect(people.update([face(0.4)], 4000)[0].id).toBe("p1"); // lost for a few seconds
    expect(people.update([face(0.75)], 4100)[0].id).toBe("p1"); // moved a long way between two frames
    for (let now = 4200; now < 12_000; now += 1000) people.update([], now);
    expect(people.update([face(0.1)], 12_000)[0].id).toBe("p1");
  });

  it("starts counting again after a long absence", () => {
    const people = new People();
    people.update([face(0.1), face(0.7)], 0);
    expect(people.update([face(0.4)], 60_000)[0].id).toBe("p1");
  });

  it("gives a new face a new number once two people have been seen together", () => {
    const people = new People();
    for (let now = 0; now < 500; now += 100) people.update([face(0.1), face(0.7)], now);
    expect(people.update([face(0.4)], 4000)[0].id).toBe("p3"); // either of the two, or somebody else: not guessed
  });

  it("says whose lips keep moving, not whose mouth is just open", () => {
    const people = new People();
    let seen = people.update([face(0.1), face(0.7)], 0);
    for (let i = 1; i <= 10; i++) seen = people.update([face(0.1, i % 2 ? 0.09 : 0.02), face(0.7, 0.09)], i * 100);
    expect(seen.map((p) => p.talking)).toEqual([true, false]);
    for (let i = 11; i <= 40; i++) seen = people.update([face(0.1), face(0.7)], i * 100);
    expect(seen[0].talking).toBe(false);
  });

  it("reports the numbers behind the lip decision", () => {
    const people = new People();
    people.update([face(0.4, 0.02)], 0);
    people.update([face(0.4, 0.05)], 100);
    const [p] = people.update([face(0.4, 0.045)], 200);
    expect(p.lips.mouth).toBe(0.045);
    expect(p.lips.step).toBeCloseTo(0.03);
    expect(p.lips.moves).toBe(1);
  });

  it("names the side as the customer sees it and how near they are", () => {
    const [a, b, c] = new People().update([face(0.75), face(0.4), face(0.05)], 0);
    expect([a.side, b.side, c.side]).toEqual(["left", "centre", "right"]);
    expect(a.near).toBe(0.57);
  });

  it("sends the agreed fields and no picture positions", () => {
    const message = presenceMessage(new People().update([face(0.4)], 0));
    expect(message).toEqual({ camera: "on", people: [{ id: "p1", near: 0.57, facing: true, talking: false, side: "centre", moves: 0, mouth: 0.02 }] }); // moves and mouth: the evidence behind `talking`, for the agent's calibration log
  });

  it("sends five times a second, and at once on a change", () => {
    const sent: PresenceMessage[] = [];
    const send = presenceSender((m) => sent.push(m));
    const one = presenceMessage(new People().update([face(0.4)], 0));
    for (let now = 0; now < 1000; now += 100) send(one, now);
    expect(sent).toHaveLength(5);
    send({ camera: "on", people: [] }, 901);
    expect(sent).toHaveLength(6);
  });
});
