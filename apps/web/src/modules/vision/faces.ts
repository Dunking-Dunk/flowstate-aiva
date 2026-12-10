/**
 * Whose face is whose, for one visit. Pure logic: it is given face signatures (made in this browser by faceModel.ts) and keeps a
 * label for each person: A, B, C. The camera's own numbers (p1, p2) follow a face by its place in the picture; the label follows
 * the face itself, so someone who steps out and back, or changes places, is still the same person.
 *
 * A face signature is personal data. It lives only in this object, in memory, and goes with the visit (`forget`). Only the label
 * leaves the browser.
 */

export const FACES = {
  /** Two signatures this alike (cosine, -1 to 1) are the same person. OpenCV publishes 0.363 for this model. To be tuned on real faces. */
  same: 0.38,
  /** Less alike than this is clearly someone else, whatever the place in the picture says. */
  other: 0.2,
  /** Signatures kept for one person: the first, and later ones from other angles. */
  keep: 5,
  /** A signature less alike than this (but still the same person) adds an angle worth keeping. */
  fresh: 0.7,
  /** How often a face that already has a label is checked again. */
  everyMs: 1500,
  /** A face missing for this long is checked as soon as it is back: it may be somebody else in the same place. */
  gapMs: 500,
  /** A face narrower than this share of the picture is too small to be told apart. */
  minWidth: 0.1,
  /** Looks a new face gets before it is called a new person, when the looks are neither clearly alike nor clearly not. */
  tries: 3,
  /** Checks in a row that must say "someone else" before a face loses its label: one bad picture is not enough. */
  doubts: 2,
  /** With nobody in view for this long the visit is over. The same as PEOPLE.sameMs. */
  visitMs: 20_000,
};

/** One face in one frame, as the tracker names it. `clear`: facing the screen and its features found, so worth a signature. */
export interface Tracked {
  track: string;
  width: number;
  clear: boolean;
}

/** Which face to take a signature of now. */
export interface Look {
  track: string;
  visit: number;
}

export interface Name {
  /** The label (A, B, C), or the tracker's own number until the face has been looked at. */
  id: string;
  /** How alike the last look was to this person's signatures, for the judge view. */
  score: number | null;
}

interface Known {
  label: string;
  prints: Float32Array[];
}

interface State {
  label: string | null;
  seen: number;
  checkedAt: number;
  score: number | null;
  tries: number;
  doubts: number;
  /** Another face looks like this one's label: check this one again before anything else. */
  suspect: boolean;
}

/** Signatures are of length 1, so their dot product is their cosine. */
const alike = (a: Float32Array, b: Float32Array) => a.reduce((sum, v, i) => sum + v * b[i], 0);
const best = (person: Known, print: Float32Array) => Math.max(...person.prints.map((p) => alike(p, print)));

export const labelFor = (n: number) => String.fromCharCode(65 + (n % 26)) + (n >= 26 ? Math.floor(n / 26) + 1 : "");

export class FaceBook {
  private people: Known[] = [];
  private tracks = new Map<string, State>();
  private inView: string[] = [];
  private visit = 0;
  private lastFace = -Infinity;

  constructor(private readonly t: typeof FACES = FACES) {}

  /** The visit is over: no face is remembered. */
  forget(): void {
    this.people = [];
    this.tracks.clear();
    this.visit++;
  }

  /** The faces of one camera frame: what to call each of them, and which one (if any) should be looked at now. */
  frame(faces: Tracked[], now: number): { names: Name[]; look: Look | null } {
    if (faces.length) {
      if (now - this.lastFace > this.t.visitMs && this.lastFace !== -Infinity) this.forget();
      this.lastFace = now;
    }
    this.inView = faces.map((f) => f.track);
    let look: { track: string; waited: number } | null = null;
    const names = faces.map((f) => {
      let s = this.tracks.get(f.track);
      if (!s) this.tracks.set(f.track, (s = { label: null, seen: now, checkedAt: -Infinity, score: null, tries: 0, doubts: 0, suspect: false }));
      if (now - s.seen > this.t.gapMs) s.checkedAt = -Infinity;
      s.seen = now;
      // A face with no label, or in doubt, is looked at again at once; a settled one only now and then.
      const urgent = s.suspect || s.doubts > 0;
      const due = s.label === null || urgent || now - s.checkedAt >= this.t.everyMs;
      // A label in doubt is settled first, then the unnamed, then the routine checks.
      const waited = now - s.checkedAt + (urgent ? 2 * this.t.visitMs : s.label === null ? this.t.visitMs : 0);
      if (f.clear && f.width >= this.t.minWidth && due && (!look || waited > look.waited)) look = { track: f.track, waited };
      return { id: s.label ?? f.track, score: s.score };
    });
    const chosen = look as { track: string } | null;
    return { names, look: chosen ? { track: chosen.track, visit: this.visit } : null };
  }

  /** The signature of the face that `frame` asked for. */
  saw(look: Look, print: Float32Array, now: number): void {
    const s = this.tracks.get(look.track);
    if (look.visit !== this.visit || !s) return; // the visit it belongs to is over
    s.checkedAt = now;
    s.suspect = false;
    const mine = this.people.find((p) => p.label === s.label);
    if (!mine) return this.identify(look.track, s, print);

    const score = best(mine, print);
    s.score = score;
    if (score >= this.t.same) {
      s.doubts = 0;
      this.learn(mine, print, score);
      return;
    }
    const another = this.people.some((p) => p !== mine && best(p, print) >= this.t.same);
    if (score >= this.t.other && !another) {
      s.doubts = 0; // an odd angle or poor light: nothing says it is someone else
      return;
    }
    if (++s.doubts < this.t.doubts) return;
    s.label = null;
    s.doubts = 0;
    s.tries = 0;
    this.identify(look.track, s, print);
  }

  private identify(track: string, s: State, print: Float32Array): void {
    // The labels other faces in this picture go by, and who holds each.
    const others = new Map<string, State>();
    for (const t of this.inView) {
      const k = t === track ? undefined : this.tracks.get(t);
      if (k?.label) others.set(k.label, k);
    }
    const match = (skip: ReadonlySet<string>) => {
      let found: Known | null = null;
      let score = -1;
      for (const person of this.people) {
        if (skip.has(person.label)) continue;
        const value = best(person, print);
        if (value > score) [found, score] = [person, value];
      }
      return { found, score };
    };
    let { found, score } = match(new Set());
    const holder = found && score >= this.t.same ? others.get(found.label) : undefined;
    if (holder) {
      // Two faces in one picture are two people. Either the other one is not who it was when last looked at, or these two look alike.
      if (++s.tries < this.t.tries) return void (holder.suspect = true);
      ({ found, score } = match(new Set(others.keys())));
    }
    if (!found || score < this.t.same) {
      if (found && score >= this.t.other && ++s.tries < this.t.tries) return; // not sure yet: look again
      found = { label: labelFor(this.people.length), prints: [] };
      this.people.push(found);
      score = 1;
    }
    for (const [other, k] of this.tracks) if (other !== track && k.label === found.label) Object.assign(k, { label: null, score: null, tries: 0 });
    s.label = found.label;
    s.score = score;
    s.tries = 0;
    this.learn(found, print, found.prints.length ? score : -1);
  }

  private learn(person: Known, print: Float32Array, score: number): void {
    if (score >= this.t.fresh) return;
    person.prints.push(print);
    if (person.prints.length > this.t.keep) person.prints.splice(1, 1); // the first one stays: it is what the label was given for
  }
}

type Point = { x: number; y: number };

/** Where the eyes, nose and mouth corners sit in the 112 by 112 picture the model was trained on. */
export const TEMPLATE: Point[] = [
  { x: 38.2946, y: 51.6963 },
  { x: 73.5318, y: 51.5014 },
  { x: 56.0252, y: 71.7366 },
  { x: 41.5493, y: 92.3655 },
  { x: 70.7299, y: 92.2041 },
];

/**
 * The turn, size and shift that best lay the five points of a face onto the template: the numbers for a canvas's setTransform.
 * null when the points are all in one place.
 */
export function alignment(points: Point[], onto: Point[] = TEMPLATE): [number, number, number, number, number, number] | null {
  const mean = (list: Point[]) => ({ x: list.reduce((s, p) => s + p.x, 0) / list.length, y: list.reduce((s, p) => s + p.y, 0) / list.length });
  const from = mean(points);
  const to = mean(onto);
  let dot = 0;
  let cross = 0;
  let size = 0;
  points.forEach((p, i) => {
    const x = p.x - from.x;
    const y = p.y - from.y;
    const u = onto[i].x - to.x;
    const v = onto[i].y - to.y;
    dot += x * u + y * v;
    cross += x * v - y * u;
    size += x * x + y * y;
  });
  if (size === 0) return null;
  const a = dot / size;
  const b = cross / size;
  return [a, b, -b, a, to.x - a * from.x + b * from.y, to.y - b * from.x - a * from.y];
}
