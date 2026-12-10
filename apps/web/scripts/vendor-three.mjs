// Copies the few three.js files TalkingHead needs into public/vendor/three, so the 3D assistant works offline (no CDN) in a clean clone.
// TalkingHead (public/talkinghead, MIT) imports "three" and "three/addons/...": the page maps those names to these files with an import map.
import { cpSync, mkdirSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");
const three = join(root, "node_modules", "three");
const out = join(root, "public", "vendor", "three");

const files = [
  ["build/three.module.js", "three.module.js"],
  ["build/three.core.js", "three.core.js"],
  ["examples/jsm/controls/OrbitControls.js", "addons/controls/OrbitControls.js"],
  ["examples/jsm/loaders/GLTFLoader.js", "addons/loaders/GLTFLoader.js"],
  ["examples/jsm/loaders/DRACOLoader.js", "addons/loaders/DRACOLoader.js"],
  ["examples/jsm/loaders/FBXLoader.js", "addons/loaders/FBXLoader.js"],
  ["examples/jsm/libs/meshopt_decoder.module.js", "addons/libs/meshopt_decoder.module.js"],
  ["examples/jsm/libs/fflate.module.js", "addons/libs/fflate.module.js"],
  ["examples/jsm/libs/stats.module.js", "addons/libs/stats.module.js"],
  ["examples/jsm/environments/RoomEnvironment.js", "addons/environments/RoomEnvironment.js"],
  ["examples/jsm/utils/BufferGeometryUtils.js", "addons/utils/BufferGeometryUtils.js"],
  ["examples/jsm/utils/SkeletonUtils.js", "addons/utils/SkeletonUtils.js"],
  ["examples/jsm/curves/NURBSCurve.js", "addons/curves/NURBSCurve.js"],
  ["examples/jsm/curves/NURBSUtils.js", "addons/curves/NURBSUtils.js"],
];

if (!existsSync(three)) {
  console.warn("vendor-three: three is not installed yet, skipping");
  process.exit(0);
}
for (const [from, to] of files) {
  const dest = join(out, to);
  mkdirSync(dirname(dest), { recursive: true });
  cpSync(join(three, from), dest);
}
console.log(`vendor-three: ${files.length} files copied to public/vendor/three`);

// The face library's WebAssembly for camera presence (modules/vision), served by the kiosk itself so it needs no CDN.
const wasm = join(root, "node_modules", "@mediapipe", "tasks-vision", "wasm");
if (existsSync(wasm)) {
  cpSync(wasm, join(root, "public", "vendor", "mediapipe"), { recursive: true });
  console.log("vendor: MediaPipe files copied to public/vendor/mediapipe");
}

// ONNX Runtime for face signatures (modules/vision/faceModel.ts), served by the kiosk itself too: its script, the loader and the WebAssembly.
const ort = join(root, "node_modules", "onnxruntime-web", "dist");
if (existsSync(ort)) {
  mkdirSync(join(root, "public", "vendor", "ort"), { recursive: true });
  for (const file of ["ort.wasm.bundle.min.mjs", "ort-wasm-simd-threaded.mjs", "ort-wasm-simd-threaded.wasm"]) cpSync(join(ort, file), join(root, "public", "vendor", "ort", file));
  console.log("vendor: ONNX Runtime files copied to public/vendor/ort");
}
