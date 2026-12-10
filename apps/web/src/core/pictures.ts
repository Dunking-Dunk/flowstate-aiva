import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { getPool } from "@/modules/postgres/pool";
import { ConfigError } from "./config";
import { DATA_DIR } from "./paths";
import { DEFAULT_SHOP } from "./shops";

/**
 * Product pictures uploaded in the admin. The demo shop keeps them in the data folder, every other shop in the database, so a rebuild loses none. A picture's name is
 * a hash of its bytes: it can be cached for good. Only PNG, JPEG and WebP, told by their first bytes (never by what the uploader says), and at most 1 MB.
 * Server-side only.
 */
export const MAX_PICTURE_BYTES = 1_000_000;
const TYPES = { png: "image/png", jpg: "image/jpeg", webp: "image/webp" } as const;
type Ext = keyof typeof TYPES;
const NAME = /^[a-f0-9]{32}\.(png|jpg|webp)$/;

function kindOf(b: Buffer): Ext | null {
  if (b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "png";
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "jpg";
  if (b.subarray(0, 4).toString("latin1") === "RIFF" && b.subarray(8, 12).toString("latin1") === "WEBP") return "webp";
  return null;
}

const folder = () => path.join(DATA_DIR, "pictures");

/** Keeps the picture and returns the address the kiosk shows it from. */
export async function savePicture(shopId: string, bytes: Buffer): Promise<string> {
  if (!bytes.length) throw new ConfigError("The file is empty.");
  if (bytes.length > MAX_PICTURE_BYTES) throw new ConfigError("The picture is larger than 1 MB. Make it smaller and try again.");
  const ext = kindOf(bytes);
  if (!ext) throw new ConfigError("That is not a PNG, JPEG or WebP picture.");
  const name = `${createHash("sha256").update(bytes).digest("hex").slice(0, 32)}.${ext}`;
  if (shopId === DEFAULT_SHOP) {
    fs.mkdirSync(folder(), { recursive: true });
    fs.writeFileSync(path.join(folder(), name), bytes);
  } else {
    const pool = getPool();
    if (!pool) throw new ConfigError("A shop's pictures need the database: set DATABASE_URL.");
    await pool.query("insert into catalog_pictures (name, shop_id, bytes) values ($1, $2, $3) on conflict (name) do nothing", [name, shopId, bytes]);
  }
  return `/api/pictures/${name}`;
}

export async function readPicture(name: string): Promise<{ bytes: Buffer; type: string } | null> {
  const m = NAME.exec(name);
  if (!m) return null;
  const type = TYPES[m[1] as Ext];
  const file = path.join(folder(), name);
  if (fs.existsSync(file)) return { bytes: fs.readFileSync(file), type };
  const pool = getPool();
  if (!pool) return null;
  const row = (await pool.query("select bytes from catalog_pictures where name = $1", [name])).rows[0] as { bytes: Buffer } | undefined;
  return row ? { bytes: row.bytes, type } : null;
}
