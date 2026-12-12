import fs from "node:fs";
import path from "node:path";
import { DATA_DIR } from "./paths";

/**
 * The still picture of the talking face, shown before a live room connects (idle and language screens) and whenever the
 * video is not there. It is the store's own file, `data/avatar/poster.{jpg,png,webp}` (kept out of git, like the face itself).
 * With no poster, the photo the renderer itself draws from is used (`face_square.{png,jpg,webp}` in the folder the renderers read it from: AVATAR_FACE_DIR,
 * by default services/avatar/input), so switching the photoreal face on shows that person at once, not a different face until the video connects.
 * With neither file the kiosk keeps the drawn face.
 */
const TYPES: Record<string, string> = { ".jpg": "image/jpeg", ".png": "image/png", ".webp": "image/webp" };

const FACE_DIR = () => process.env.AVATAR_FACE_DIR || path.resolve(process.cwd(), "../../services/avatar/input");

function find(dir: string, stem: string): { file: string; type: string } | null {
  for (const ext of Object.keys(TYPES)) {
    const file = path.join(dir, `${stem}${ext}`);
    try {
      if (fs.statSync(file).isFile()) return { file, type: TYPES[ext] };
    } catch {
      /* not there */
    }
  }
  return null;
}

export function faceStill(dataDir: string = DATA_DIR, faceDir: string = FACE_DIR()): { file: string; type: string } | null {
  return find(path.join(dataDir, "avatar"), "poster") ?? find(faceDir, "face_square");
}
