/**
 * Is somebody at the kiosk? Pure logic, no camera and no browser: it takes the faces seen in one frame and says when a customer
 * has arrived or gone. A passer-by does not count: a face must be near AND looking at the screen for a short while. Once someone
 * has arrived, looking away does not end the visit; only having no near face for a while does.
 */

/** One face in one frame. */
export interface Face {
  /** Width of the face as a share of the picture's width, 0 to 1: how near the person is. */
  width: number;
  /** Looking towards the screen. */
  facing: boolean;
}

export const PRESENCE = {
  /** A face narrower than this is too far away to be a customer. */
  nearWidth: 0.12,
  /** Once someone has arrived they may lean back this far before they count as gone. */
  stayWidth: 0.08,
  /** How long a person must stop and look before they are greeted. */
  arriveMs: 1200,
  /** The camera loses a face for a moment now and then: a shorter gap than this does not restart the wait. */
  blinkMs: 400,
  /** How long with nobody near before the visit is over. */
  leaveMs: 5000,
  /** How much longer an order already begun is held for someone who stepped out of view. Short: the next person must not inherit it. */
  returnMs: 15_000,
  /** Frames further apart than this mean the page was asleep: what happened meanwhile is unknown. */
  gapMs: 1500,
};

/**
 * Is there an order here worth holding for a customer who steps away for a moment? Something in the cart, or a choice on screen.
 * A bare hello is not, and neither is a finished sale: the next person must not see someone's receipt.
 */
export function worthKeeping(view: { state: string; cart: unknown[] } | undefined): boolean {
  if (!view || view.state === "BILL" || view.state === "END") return false;
  return view.cart.length > 0 || ["BROWSE", "COMPARE", "SEATS", "UPSELL", "CONFIRM", "PAY"].includes(view.state);
}

export type PresenceEvent = "arrived" | "left" | null;

export class PresenceTracker {
  present = false;
  private lookingSince: number | null = null;
  private lastLooking = 0;
  private lastSeen = 0;
  private lastFrame = 0;

  constructor(private readonly t: typeof PRESENCE = PRESENCE) {}

  /** `now` is any clock in milliseconds that only goes forward. */
  update(faces: Face[], now: number): PresenceEvent {
    if (now - this.lastFrame > this.t.gapMs) {
      this.lookingSince = null;
      this.lastSeen = now;
    }
    this.lastFrame = now;

    if (this.present) {
      if (faces.some((f) => f.width >= this.t.stayWidth)) this.lastSeen = now;
      if (now - this.lastSeen < this.t.leaveMs) return null;
      this.present = false;
      this.lookingSince = null;
      return "left";
    }

    if (faces.some((f) => f.facing && f.width >= this.t.nearWidth)) {
      this.lookingSince ??= now;
      this.lastLooking = now;
    } else if (now - this.lastLooking > this.t.blinkMs) {
      this.lookingSince = null;
    }
    if (this.lookingSince === null || now - this.lookingSince < this.t.arriveMs) return null;
    this.present = true;
    this.lastSeen = now;
    return "arrived";
  }
}

type Point = { x: number; y: number };

/** MediaPipe face mesh points: the tip of the nose, the outer corners of the eyes, the forehead and the chin. */
const NOSE = 1;
const EYE_A = 33;
const EYE_B = 263;
const BROW = 10;
const CHIN = 152;

/** A face as the camera saw it: where it is in the picture (shares of its size) and how far the mouth is open. */
export interface SeenFace extends Face {
  /** Top left corner and height of the face in the picture. */
  x: number;
  y: number;
  height: number;
  /** Gap between the lips as a share of the face's height. */
  mouth: number;
  /** The eyes, nose tip and mouth corners (shares of the picture), left to right as the picture shows them: for the face signature. */
  marks?: { x: number; y: number }[];
}

/** The middle of the upper and of the lower lip, inner edge. */
const LIP_TOP = 13;
const LIP_BOTTOM = 14;
/** Each eye is the middle of its two corners; then the nose tip and the corners of the mouth. */
const MARKS = [[33, 133], [362, 263], [4], [61], [291]];

/**
 * A face from its mesh points (x and y as shares of the picture). "Facing" is judged from where the nose sits between the eyes
 * (turned left or right) and between forehead and chin (looking down at a phone, or up).
 */
export function faceFromLandmarks(points: Point[]): SeenFace {
  let minX = 1;
  let maxX = 0;
  let minY = 1;
  let maxY = 0;
  for (const p of points) {
    minX = Math.min(minX, p.x);
    maxX = Math.max(maxX, p.x);
    minY = Math.min(minY, p.y);
    maxY = Math.max(maxY, p.y);
  }
  const nose = points[NOSE];
  const a = points[EYE_A];
  const b = points[EYE_B];
  const brow = points[BROW];
  const chin = points[CHIN];
  let facing = false;
  if (nose && a && b && brow && chin && a.x !== b.x && brow.y !== chin.y) {
    const across = (nose.x - a.x) / (b.x - a.x); // 0.5 looking straight ahead
    const down = (nose.y - brow.y) / (chin.y - brow.y); // about 0.55 to 0.65 looking straight ahead
    facing = across > 0.3 && across < 0.7 && down > 0.4 && down < 0.75;
  }
  const top = points[LIP_TOP];
  const bottom = points[LIP_BOTTOM];
  const faceHeight = brow && chin ? Math.abs(chin.y - brow.y) : 0;
  const mouth = top && bottom && faceHeight > 0 ? Math.abs(bottom.y - top.y) / faceHeight : 0;
  const marks = MARKS.every((m) => m.every((i) => points[i]))
    ? MARKS.map((m) => ({ x: m.reduce((s, i) => s + points[i].x, 0) / m.length, y: m.reduce((s, i) => s + points[i].y, 0) / m.length }))
    : undefined;
  return { width: Math.max(0, maxX - minX), facing, x: minX, y: minY, height: Math.max(0, maxY - minY), mouth, marks };
}
