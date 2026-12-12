import type { SeenFace } from "./presence";

/**
 * Who is in view, frame after frame: keeps one id for a person while the camera can see them, and says whether their lips are
 * moving. Pure logic. The result is what the voice agent is told (docs/EXTENSION-PLAN.md section 6): no pictures and no face
 * measurements leave the browser.
 */
export interface Person {
  id: string;
  /** 0 far away to 1 right at the screen. */
  near: number;
  facing: boolean;
  talking: boolean;
  /** Where they stand, as they themselves see the screen. */
  side: "left" | "centre" | "right";
  /** The evidence behind `talking` (mouth movements counted lately, and how open the mouth is): only for the agent's calibration log. */
  moves?: number;
  mouth?: number;
}

/** A person with their place in the camera picture and the lip numbers, for the judge view only. */
export interface SeenPerson extends Person {
  box: { x: number; y: number; width: number; height: number };
  /** The mouth gap now, its biggest frame-to-frame change lately, and how many changes were big enough to count. */
  lips: { mouth: number; step: number; moves: number };
  /** How alike the face was to this person's face signatures at the last look. */
  face?: number | null;
}

export const PEOPLE = {
  /** A face this wide (share of the picture) counts as right at the screen. */
  closeWidth: 0.35,
  /** A face can be missing this long and still be the same person when it comes back. */
  forgetMs: 1500,
  /** Someone who has been the only person there keeps their number this long, however the camera lost them. About as long as the kiosk holds a visit. */
  sameMs: 20_000,
  /** This many frames with two faces in them and it is a group: one missed face could then be either person, so the rule above stops. */
  groupFrames: 3,
  /** Lips are judged over this much of the recent past. */
  lipsMs: 800,
  /** A change of the mouth gap (share of face height) from one frame to the next that counts as a movement... */
  lipsStep: 0.015,
  /** ...and how many such movements in that time are talking. One is only a mouth opening. Tuned on one person at a laptop. */
  lipsMoves: 2,
  /** Talking stays on this long after the lips pause, so a gap between words does not flicker. */
  holdMs: 1500,
};

interface Track {
  id: string;
  cx: number;
  cy: number;
  width: number;
  seen: number;
  lips: { at: number; mouth: number }[];
  movedAt: number;
}

export class People {
  private tracks: Track[] = [];
  private next = 1;
  /** The person last seen on their own, and when. */
  private lone: { id: string; at: number } | null = null;
  private groupSeen = 0;
  private lastFace = -Infinity;

  constructor(private readonly t: typeof PEOPLE = PEOPLE) {}

  update(faces: SeenFace[], now: number): SeenPerson[] {
    this.tracks = this.tracks.filter((k) => now - k.seen <= this.t.forgetMs);
    if (now - this.lastFace > this.t.sameMs) {
      // nobody for a long while: whoever comes next is a new visit, and counting starts again
      this.next = 1;
      this.lone = null;
      this.groupSeen = 0;
    }
    if (faces.length) this.lastFace = now;
    if (faces.length > 1) this.groupSeen++;
    // Closest pairs first, so two people standing together do not swap ids.
    const pairs: { face: number; track: Track; gap: number }[] = [];
    faces.forEach((f, face) => {
      for (const track of this.tracks) {
        const gap = Math.hypot(f.x + f.width / 2 - track.cx, f.y + f.height / 2 - track.cy);
        if (gap < Math.max(f.width, track.width)) pairs.push({ face, track, gap });
      }
    });
    pairs.sort((a, b) => a.gap - b.gap);
    const owner = new Map<number, Track>();
    const taken = new Set<Track>();
    for (const { face, track } of pairs) {
      if (owner.has(face) || taken.has(track)) continue;
      owner.set(face, track);
      taken.add(track);
    }

    const alone = faces.length === 1 && this.groupSeen < this.t.groupFrames && this.lone && now - this.lone.at <= this.t.sameMs ? this.lone.id : null;

    return faces.map((f, i) => {
      let track = owner.get(i);
      if (!track && alone) track = this.tracks.find((k) => k.id === alone); // they moved too far in one frame to be matched by place
      if (!track) {
        track = { id: alone ?? `p${this.next++}`, cx: 0, cy: 0, width: 0, seen: now, lips: [], movedAt: -Infinity };
        this.tracks.push(track);
      }
      if (faces.length === 1) this.lone = { id: track.id, at: now };
      track.cx = f.x + f.width / 2;
      track.cy = f.y + f.height / 2;
      track.width = f.width;
      track.seen = now;
      track.lips = [...track.lips.filter((l) => now - l.at <= this.t.lipsMs), { at: now, mouth: f.mouth }];
      // A mouth held open (a yawn, a smile) is not talking: what counts is that it keeps changing.
      let moves = 0;
      let step = 0;
      for (let n = 1; n < track.lips.length; n++) {
        const change = Math.abs(track.lips[n].mouth - track.lips[n - 1].mouth);
        step = Math.max(step, change);
        if (change >= this.t.lipsStep) moves++;
      }
      if (moves >= this.t.lipsMoves) track.movedAt = now;
      return {
        id: track.id,
        near: Math.round(Math.min(1, f.width / this.t.closeWidth) * 100) / 100,
        facing: f.facing,
        talking: now - track.movedAt <= this.t.holdMs,
        // The camera faces the customer, so their left is the right-hand side of its picture.
        side: track.cx > 0.62 ? "left" : track.cx < 0.38 ? "right" : "centre",
        box: { x: f.x, y: f.y, width: f.width, height: f.height },
        lips: { mouth: f.mouth, step, moves },
      };
    });
  }
}

export interface PresenceMessage {
  camera: "on" | "off";
  people: Person[];
}

export const presenceMessage = (people: SeenPerson[], camera: "on" | "off" = "on"): PresenceMessage => ({
  camera,
  people: people.map(({ id, near, facing, talking, side, lips }) => ({ id, near, facing, talking, side, moves: lips.moves, mouth: Math.round(lips.mouth * 1000) / 1000 })),
});

/** When to send: about five times a second, and at once when someone comes, goes, turns, moves side or starts or stops talking. */
export function presenceSender(send: (m: PresenceMessage) => void, everyMs = 200) {
  let last = -Infinity;
  let lastKey = "";
  return (message: PresenceMessage, now: number) => {
    const key = message.camera + message.people.map((p) => `${p.id}${p.facing}${p.talking}${p.side}`).join();
    if (key === lastKey && now - last < everyMs) return;
    last = now;
    lastKey = key;
    send(message);
  };
}
