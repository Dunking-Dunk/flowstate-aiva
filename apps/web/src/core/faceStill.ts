import fs from "node:fs";
import path from "node:path";
import { DATA_DIR } from "./paths";

/**
 * The still picture of the talking face, shown before a live room connects (idle and language screens) and whenever the
 * video is not there. It is the store's own file, `data/avatar/poster.{jpg,png,webp}` (kept out of git, like the face itself).
 * With no file the kiosk keeps the drawn face.
 */
const TYPES: Record<string, string> = { ".jpg": "image/jpeg", ".png": "image/png", ".webp": "image/webp" };

export function faceStill(dataDir: string = DATA_DIR): { file: string; type: string } | null {
  for (const ext of Object.keys(TYPES)) {
    const file = path.join(dataDir, "avatar", `poster${ext}`);
    try {
      if (fs.statSync(file).isFile()) return { file, type: TYPES[ext] };
    } catch {
      /* not there */
    }
  }
  return null;
}
