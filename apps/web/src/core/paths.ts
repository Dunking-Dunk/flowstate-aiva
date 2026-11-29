import path from "node:path";

/**
 * Where shared, non-code files live. Server-side only.
 * Dev (run from apps/web): they sit at the repo root, two levels up.
 * Docker: the Dockerfile sets these env vars to /app/...
 */
export const PACKS_DIR =
  process.env.PACKS_DIR ?? path.resolve(process.cwd(), "../../packs");
export const TENANT_CONFIG =
  process.env.TENANT_CONFIG ?? path.resolve(process.cwd(), "../../tenant.config.json");
export const DATA_DIR =
  process.env.DATA_DIR ?? path.resolve(process.cwd(), "../../data");

/**
 * A pack file the admin has edited lives in the data folder (which survives updates and is never
 * committed): `data/packs/<pack>/<file>`. When it exists it is used instead of the shipped file.
 */
export const packOverridePath = (pack: string, file: string): string => path.join(DATA_DIR, "packs", pack, file);
