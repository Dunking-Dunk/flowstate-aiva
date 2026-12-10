import type { VersionRow } from "@/modules/postgres/data.mjs";
import { when } from "./ui";

/** A published version as the history list shows it: its number, when, who, and which settings differ from the one before. */
export interface VersionView {
  id: number;
  version: number;
  at: string;
  by: string;
  changed: string[];
}

function flat(value: unknown, path: string, out: Map<string, string>): Map<string, string> {
  if (value && typeof value === "object" && !Array.isArray(value)) for (const [k, v] of Object.entries(value)) flat(v, path ? `${path}.${k}` : k, out);
  else out.set(path, JSON.stringify(value));
  return out;
}

/** `rows` newest first, as stored. */
export function versionViews(rows: VersionRow[]): VersionView[] {
  return rows.map((row, i) => {
    const now = flat(row.settings, "", new Map());
    const before = rows[i + 1] ? flat(rows[i + 1].settings, "", new Map()) : null;
    const changed = before ? [...new Set([...now.keys(), ...before.keys()])].filter((k) => now.get(k) !== before.get(k)).sort() : [];
    return { id: row.id, version: row.version, at: when(new Date(row.publishedAt).getTime()), by: row.publishedBy, changed };
  });
}
