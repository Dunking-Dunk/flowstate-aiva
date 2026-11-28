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
