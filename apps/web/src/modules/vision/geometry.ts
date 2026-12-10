/**
 * Two small helpers for showing a face on the judge view. The camera's face mesh covers the face from the brows to the chin, so a box drawn
 * straight round it looks too small; and how near someone is reads better in centimetres than as a share of the picture.
 */
export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** The mesh's box grown to take in the forehead, the chin and the sides of the face. All values stay inside the picture (0 to 1). */
export function paddedBox(b: Box): Box {
  const x = Math.max(0, b.x - b.width * 0.1);
  const y = Math.max(0, b.y - b.height * 0.22);
  const right = Math.min(1, b.x + b.width * 1.1);
  const bottom = Math.min(1, b.y + b.height * 1.08);
  return { x, y, width: right - x, height: bottom - y };
}

/**
 * About how far the face is from the camera, in centimetres, from its width in the picture. A rough guess, good to about a third: it assumes a face
 * 14 cm wide across the mesh and a camera that sees 65 degrees across (a laptop or phone camera; a wide-angle one reads too far).
 */
export function distanceCm(width: number, faceCm = 14, fovDeg = 65): number | null {
  if (!(width > 0)) return null;
  const cm = faceCm / (width * 2 * Math.tan((fovDeg / 2) * (Math.PI / 180)));
  return Math.round(cm / 5) * 5;
}
