import { ConfigError } from "./config";
import { templateVersionOf } from "./packManifest";
import { usageOf } from "./usage";
import { listKiosks, listShops } from "@/modules/postgres/data.mjs";
import { getPool } from "@/modules/postgres/pool";

/**
 * Every shop at a glance, for the platform admin: are its counters alive, how busy has it been, what does it cost us, is a newer template waiting.
 * Cost is the estimate of usage.ts, over the last 30 days. Server-side only.
 */
export interface FleetRow {
  id: string;
  name: string;
  vertical: string;
  status: "active" | "suspended";
  tags: string[];
  kiosks: number;
  /** Counters seen within the last few minutes. */
  online: number;
  conversationsToday: number;
  conversations30d: number;
  cost30d: number;
  /** A newer version of the shop's template is waiting. */
  templateUpdate: boolean;
}

export const ONLINE_MS = 3 * 60_000;

export async function fleet(now: number = Date.now()): Promise<{ shops: FleetRow[]; totals: { shops: number; online: number; kiosks: number; cost30d: number; conversations30d: number } }> {
  const pool = getPool();
  if (!pool) throw new ConfigError("The fleet view needs the database: set DATABASE_URL.");
  const [shops, kiosks] = await Promise.all([listShops(pool), listKiosks(pool)]);
  const rows: FleetRow[] = [];
  for (const shop of shops) {
    if (shop.id === "demo") continue;
    const mine = kiosks.filter((k) => k.shopId === shop.id);
    const [day, month] = await Promise.all([usageOf(shop.id, now - 86_400_000), usageOf(shop.id, now - 30 * 86_400_000)]);
    rows.push({
      id: shop.id,
      name: shop.name,
      vertical: shop.vertical,
      status: shop.status,
      tags: shop.tags,
      kiosks: mine.length,
      online: mine.filter((k) => k.lastSeenAt && now - new Date(k.lastSeenAt).getTime() < ONLINE_MS).length,
      conversationsToday: day?.conversations ?? 0,
      conversations30d: month?.conversations ?? 0,
      cost30d: month?.estimate.total ?? 0,
      templateUpdate: templateVersionOf(shop.vertical) > shop.templateVersion,
    });
  }
  const sum = (f: (r: FleetRow) => number) => rows.reduce((a, r) => a + f(r), 0);
  return { shops: rows, totals: { shops: rows.length, online: sum((r) => r.online), kiosks: sum((r) => r.kiosks), cost30d: Math.round(sum((r) => r.cost30d) * 100) / 100, conversations30d: sum((r) => r.conversations30d) } };
}
