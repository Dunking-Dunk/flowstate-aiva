import fs from "node:fs";
import path from "node:path";
import { PACKS_DIR } from "./paths";

/**
 * The Chennai Metro dataset (packs/vertical/ticketing/chennai-metro.json, built by scripts/build_chennai_metro.py): lines, 51 stations,
 * the official fare for every pair of stations, the official timetable, and a curated list of places near stations.
 */
export interface MetroStation {
  id: string;
  name: string;
  ta: string;
  hi: string;
  aliases: string[];
  lines: string[];
}
export interface MetroData {
  stations: Record<string, MetroStation>;
  lines: Record<string, { name: string; stations: string[]; towards: { forward: string; back: string }; hours: Record<string, unknown> }>;
  interchanges: Record<string, string[]>;
  fare_order: string[];
  fares: number[][];
  places: { id: string; station: string; walk: string; interests: string[]; name: Record<string, string>; verified: boolean }[];
}

let cached: MetroData | null = null;
export function loadMetro(): MetroData {
  cached ??= JSON.parse(fs.readFileSync(path.join(PACKS_DIR, "vertical", "ticketing", "chennai-metro.json"), "utf8")) as MetroData;
  return cached;
}

/** The official single-journey fare between two stations, or null if either is unknown. */
export function fareBetween(from: string, to: string, data: MetroData = loadMetro()): number | null {
  const a = data.fare_order.indexOf(from);
  const b = data.fare_order.indexOf(to);
  return a < 0 || b < 0 ? null : data.fares[a][b];
}
