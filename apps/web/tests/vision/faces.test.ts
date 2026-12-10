import { describe, expect, it } from "vitest";
import { alignment, FaceBook, FACES, labelFor, TEMPLATE, type Look } from "@/modules/vision/faces";

/** Made-up signatures of length 1: `face(0)` and `face(1)` have nothing in common; `like(0, 0.9)` is 0.9 alike to `face(0)`. */
const face = (who: number) => {
  const v = new Float32Array(8);
  v[who] = 1;
  return v;
};
const like = (who: number, cos: number) => {
  const v = new Float32Array(8);
  v[who] = cos;
  v[7] = Math.sqrt(1 - cos * cos);
  return v;
};

/** A kiosk with a camera: each step shows some tracks, and the signature of whichever one is asked for is given back. */
function kiosk() {
  const book = new FaceBook();
  let now = 1000;
  const step = (tracks: Record<string, Float32Array | null>, ms = 100) => {
    now += ms;
    const ids = Object.keys(tracks);
    const { names, look } = book.frame(ids.map((track) => ({ track, width: 0.3, clear: tracks[track] !== null })), now);
    if (look) book.saw(look, tracks[look.track]!, now);
    return names.map((n) => n.id);
  };
  /** The same view for a while; gives back what they were called at the end. */
  const stay = (tracks: Record<string, Float32Array | null>, ms = 4000) => {
    let ids: string[] = [];
    for (let t = 0; t < ms; t += 100) ids = step(tracks);
    return ids;
  };
  return { book, step, stay, wait: (ms: number) => (now += ms), now: () => now };
}

describe("one label for one face", () => {
  it("names people A, B, C as they appear", () => {
    const k = kiosk();
    expect(k.stay({ p1: face(0) })).toEqual(["A"]);
    expect(k.stay({ p1: face(0), p2: face(1) })).toEqual(["A", "B"]);
    expect(k.stay({ p1: face(0), p2: face(1), p3: face(2) })).toEqual(["A", "B", "C"]);
    expect([labelFor(0), labelFor(25), labelFor(26)]).toEqual(["A", "Z", "A2"]);
  });

  it("goes by the tracker's number until the face has been looked at, and for a face that cannot be", () => {
    const k = kiosk();
    expect(k.step({ p1: face(0) })).toEqual(["p1"]);
    expect(k.step({ p1: face(0) })).toEqual(["A"]);
    expect(k.stay({ p1: face(0), p2: null })).toEqual(["A", "p2"]);
  });

  it("gives someone their label back when they return under a new number", () => {
    const k = kiosk();
    k.stay({ p1: face(0), p2: face(1) });
    k.stay({ p2: face(1) });
    expect(k.stay({ p2: face(1), p3: like(0, 0.8) })).toEqual(["B", "A"]);
  });

  it("follows the faces, not the places, when two people change places", () => {
    const k = kiosk();
    k.stay({ p1: face(0), p2: face(1) });
    expect(k.stay({ p1: face(1), p2: face(0) })).toEqual(["B", "A"]);
  });

  it("sees that someone else has stepped into the place of the last person", () => {
    const k = kiosk();
    k.stay({ p1: face(0) });
    k.wait(3000);
    expect(k.stay({ p1: face(1) }, 600)).toEqual(["B"]);
  });

  it("does not change a label for one odd picture or an unsure one", () => {
    const k = kiosk();
    k.stay({ p1: face(0) });
    k.wait(FACES.everyMs);
    expect(k.step({ p1: face(3) })).toEqual(["A"]); // one bad picture
    expect(k.stay({ p1: face(0) })).toEqual(["A"]);
    expect(k.stay({ p1: like(0, 0.3) }, 6000)).toEqual(["A"]); // turned a little: not clearly alike, not clearly another
  });

  it("looks again before calling an unsure face a new person", () => {
    const k = kiosk();
    k.stay({ p1: face(0) });
    k.stay({}, 2000);
    k.step({ p2: like(0, 0.3) });
    expect(k.step({ p2: like(0, 0.3) })).toEqual(["p2"]);
    k.step({ p2: like(0, 0.9) });
    expect(k.step({ p2: like(0, 0.9) })).toEqual(["A"]);
  });

  it("never gives two faces in one picture the same label", () => {
    const k = kiosk();
    expect(k.stay({ p1: face(0), p2: like(0, 0.9) })).toEqual(["A", "B"]);
  });

  it("makes no new person when the camera hands one face's number to another", () => {
    const k = kiosk();
    k.stay({ p1: face(0) });
    k.stay({}, 2000);
    k.stay({ p1: face(1) }); // B, alone, under the same number
    expect(k.stay({ p1: face(0), p2: face(1) })).toEqual(["A", "B"]); // both: p1 is now on A's face, B's got a new number
    expect(k.stay({ p3: face(0), p4: face(1) })).toEqual(["A", "B"]);
  });

  it("forgets everyone when the visit ends, and ignores a signature asked for before that", () => {
    const k = kiosk();
    k.stay({ p1: face(0) });
    k.stay({ p1: face(0), p2: face(1) });
    const old = k.book.frame([{ track: "p9", width: 0.3, clear: true }], k.now()).look as Look;
    k.book.forget();
    k.book.saw(old, face(4), k.now());
    expect(k.stay({ p1: face(1) })).toEqual(["A"]);
  });

  it("forgets everyone after a long while with nobody in view", () => {
    const k = kiosk();
    k.stay({ p1: face(0) });
    k.wait(FACES.visitMs + 1000);
    expect(k.stay({ p1: face(1) })).toEqual(["A"]);
  });

  it("does not look at a face that is too small", () => {
    const book = new FaceBook();
    expect(book.frame([{ track: "p1", width: 0.05, clear: true }], 0).look).toBeNull();
  });
});

describe("laying a face onto the template", () => {
  it("undoes a turn, a size and a shift", () => {
    const turn = 0.4;
    const size = 3;
    const picture = TEMPLATE.map((p) => ({ x: size * (Math.cos(turn) * p.x - Math.sin(turn) * p.y) + 200, y: size * (Math.sin(turn) * p.x + Math.cos(turn) * p.y) + 90 }));
    const [a, b, c, d, e, f] = alignment(picture)!;
    picture.forEach((p, i) => {
      expect(a * p.x + c * p.y + e).toBeCloseTo(TEMPLATE[i].x, 4);
      expect(b * p.x + d * p.y + f).toBeCloseTo(TEMPLATE[i].y, 4);
    });
  });

  it("gives nothing for points all in one place", () => {
    expect(alignment(TEMPLATE.map(() => ({ x: 1, y: 1 })))).toBeNull();
  });
});
