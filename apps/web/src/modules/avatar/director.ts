import type { FlowState } from "@/core/types";
import type { SeenPerson } from "@/modules/vision/people";

/**
 * The behaviour director: what the assistant's body does, chosen from what is happening (docs/EXTENSION-PLAN.md section 4).
 * Pure logic, plus a tiny channel to whichever 3D character is on screen.
 */
export type Gesture = "handup" | "namaste" | "thumbup" | "ok" | "shrug" | "side";

/** What the director looks at. A gesture comes from a change between two of these. */
export interface Scene {
  present: boolean;
  state: FlowState;
  total: number;
  /** The products on screen, as one string. */
  products: string;
  /** She did not understand and is showing choices. */
  missed: boolean;
  staff: boolean;
}

export const EMPTY_SCENE: Scene = { present: false, state: "IDLE", total: 0, products: "", missed: false, staff: false };

/** The one gesture for what has just changed, most important first. */
export function gestureFor(before: Scene, now: Scene): { name: Gesture; seconds: number } | null {
  const entered = (s: FlowState) => now.state === s && before.state !== s;
  if (entered("END")) return { name: "namaste", seconds: 3 };
  if (now.staff && !before.staff) return { name: "namaste", seconds: 3 };
  if (entered("BILL")) return { name: "thumbup", seconds: 3 };
  if (now.missed && !before.missed) return { name: "shrug", seconds: 2.5 };
  if (now.total > before.total) return { name: "ok", seconds: 2.5 };
  if (now.products && now.products !== before.products) return { name: "side", seconds: 2.5 }; // "here they are"
  if (now.present && !before.present && now.state === "IDLE") return { name: "handup", seconds: 3 };
  return null;
}

/** Where to look, as offsets from straight ahead: x -0.5 (her screen's left) to 0.5, y -0.5 (up) to 0.5. */
export interface Look {
  x: number;
  y: number;
}

export const GAZE = {
  /** Aim again when the person has moved this much of the picture... */
  move: 0.08,
  /** ...or after this long, as the look wears off. */
  againMs: 2000,
  /** How long a newcomer is glanced at before going back to the speaker. */
  glanceMs: 1200,
};

const lookAtPerson = (p: SeenPerson): Look => ({
  // The camera faces the customer, so its picture is the other way round from the screen they see.
  x: 0.5 - (p.box.x + p.box.width / 2),
  y: p.box.y + p.box.height / 2 - 0.5,
});

/** Whom to look at, frame after frame: whoever is talking, else the nearest; a newcomer gets a glance. */
export class Gaze {
  private known = new Set<string>();
  private id = "";
  private aim: Look = { x: 0, y: 0 };
  private aimedAt = -Infinity;
  private glance: { id: string; until: number } | null = null;

  constructor(private readonly t: typeof GAZE = GAZE) {}

  /** Returns where to look when it is time to aim again, else null. */
  update(people: SeenPerson[], now: number): Look | null {
    const newcomer = this.known.size > 0 ? people.find((p) => !this.known.has(p.id)) : undefined;
    this.known = new Set(people.map((p) => p.id));
    if (!people.length) {
      this.id = "";
      this.glance = null;
      return null;
    }
    if (newcomer && people.length > 1) this.glance = { id: newcomer.id, until: now + this.t.glanceMs };
    if (this.glance && now >= this.glance.until) this.glance = null;

    const nearest = (list: SeenPerson[]) => list.reduce<SeenPerson | undefined>((a, b) => (a && a.near >= b.near ? a : b), undefined);
    const target =
      people.find((p) => p.id === this.glance?.id) ??
      nearest(people.filter((p) => p.talking && p.facing)) ??
      // nobody talking: stay with the same person rather than flit between two
      people.find((p) => p.id === this.id) ??
      nearest(people)!;
    const aim = lookAtPerson(target);
    const moved = Math.hypot(aim.x - this.aim.x, aim.y - this.aim.y) >= this.t.move;
    if (target.id === this.id && !moved && now - this.aimedAt < this.t.againMs) return null;
    this.id = target.id;
    this.aim = aim;
    this.aimedAt = now;
    return aim;
  }
}

export type Cue = { gesture: { name: Gesture; seconds: number } } | { look: Look };

/** A gesture sent while the character is still loading (the screen has just changed) is played when it is ready. */
const LATE_MS = 4000;

export function createCues(clock: () => number = () => Date.now()) {
  const listeners = new Set<(cue: Cue) => void>();
  let missed: { cue: Cue; at: number } | null = null;
  return {
    send(cue: Cue) {
      if (!listeners.size && "gesture" in cue) missed = { cue, at: clock() };
      listeners.forEach((l) => l(cue));
    },
    subscribe(listener: (cue: Cue) => void) {
      listeners.add(listener);
      if (missed && clock() - missed.at <= LATE_MS) listener(missed.cue);
      missed = null;
      return () => void listeners.delete(listener);
    },
  };
}

export const avatarCues = createCues();
