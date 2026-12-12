import { describeChanges } from "@/core/changeWords";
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

/** `rows` newest first, as stored. */
export function versionViews(rows: VersionRow[]): VersionView[] {
  return rows.map((row, i) => {
    const changed = rows[i + 1] ? describeChanges(rows[i + 1].settings, row.settings) : [];
    return { id: row.id, version: row.version, at: when(new Date(row.publishedAt).getTime()), by: row.publishedBy, changed };
  });
}
