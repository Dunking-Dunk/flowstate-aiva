/**
 * Makes a face signature in the browser: OpenCV Zoo's SFace model (Apache 2.0) run by ONNX Runtime in a background worker, so
 * the screen does not freeze meanwhile. (The 8-bit version of the model is smaller but several times slower here.) Both are
 * served by the kiosk itself, so nothing is fetched from outside and no picture leaves this browser. See faces.ts for what is
 * done with the signatures.
 */
import { alignment } from "./faces";

type Point = { x: number; y: number };

const RUNTIME = "/vendor/ort/ort.wasm.bundle.min.mjs"; // copied from onnxruntime-web by scripts/vendor-three.mjs
const MODEL = "/vision/face_recognition_sface.onnx";
const SIDE = 112;

export interface FaceModel {
  /** `marks`: the eyes, nose and mouth corners in the picture's own pixels. The face is cut out at once; the signature follows. */
  signature: (picture: CanvasImageSource, marks: Point[]) => Promise<Float32Array> | null;
  close: () => void;
}

export async function loadFaceModel(): Promise<FaceModel> {
  const ort = (await import(/* webpackIgnore: true */ RUNTIME)) as typeof import("onnxruntime-web");
  ort.env.wasm.wasmPaths = "/vendor/ort/";
  ort.env.wasm.numThreads = 1;
  ort.env.wasm.proxy = true; // in a worker
  ort.env.logLevel = "error";
  const session = await ort.InferenceSession.create(MODEL, { logSeverityLevel: 3 }); // the model file draws many harmless warnings
  const crop = document.createElement("canvas");
  crop.width = crop.height = SIDE;
  const ctx = crop.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new Error("no canvas");

  return {
    signature(picture, marks) {
      const move = alignment(marks);
      if (!move) return null;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, SIDE, SIDE);
      ctx.setTransform(...move);
      ctx.drawImage(picture, 0, 0);
      const { data } = ctx.getImageData(0, 0, SIDE, SIDE);
      const input = new Float32Array(3 * SIDE * SIDE); // red, then green, then blue, each 0 to 255
      for (let i = 0; i < SIDE * SIDE; i++) for (let c = 0; c < 3; c++) input[c * SIDE * SIDE + i] = data[i * 4 + c];
      return session.run({ [session.inputNames[0]]: new ort.Tensor("float32", input, [1, 3, SIDE, SIDE]) }).then((out) => {
        const values = Float32Array.from(out[session.outputNames[0]].data as Float32Array);
        const length = Math.hypot(...values) || 1;
        return values.map((v) => v / length);
      });
    },
    close: () => void session.release(),
  };
}
