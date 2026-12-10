import crypto from "node:crypto";
import { sharedMap } from "@/core/shared";
import { getPool, guarded, inBackground, readOrNull } from "@/modules/postgres/pool";

/**
 * Receipts a customer opens on their phone (the code on the receipt screen). Kept in memory and, with a database, there too, for a week. A receipt holds
 * what was bought and nothing about who bought it.
 */
export interface Receipt {
  orderId: string;
  shopId?: string;
  shopName?: string;
  lines: { label: string; qty: number; unitPrice: number }[];
  total: number;
  unpaid: boolean;
  /** Nothing is paid at this counter. */
  free?: boolean;
  createdAt: number;
}

const DAYS = 7;
const KEPT_IN_MEMORY = 500;
const memory = () => sharedMap<string, Receipt>("receipts");

/** The public address of this install, or null when a customer's phone could not open it (not set, or this machine only). */
export function publicBase(env: Record<string, string | undefined> = process.env): string | null {
  try {
    const url = new URL(env.PUBLIC_URL?.trim() ?? "");
    return ["http:", "https:"].includes(url.protocol) && !["localhost", "127.0.0.1", "[::1]", "0.0.0.0"].includes(url.hostname) ? url.origin : null;
  } catch {
    return null;
  }
}

export function saveReceipt(receipt: Receipt, base: string): string {
  const token = crypto.randomBytes(18).toString("base64url");
  const kept = memory();
  kept.set(token, receipt);
  if (kept.size > KEPT_IN_MEMORY) kept.delete(kept.keys().next().value!);
  const pool = getPool();
  if (pool) {
    inBackground(async () => {
      await pool.query("delete from receipts where created_at < now() - make_interval(days => $1)", [DAYS]);
      await pool.query("insert into receipts (token, order_id, shop_id, data) values ($1, $2, $3, $4)", [token, receipt.orderId, receipt.shopId ?? null, JSON.stringify(receipt)]);
    }, "write receipt");
  }
  return `${base}/r/${token}`;
}

/** The receipt behind an address, with whether it has been paid since (a counter payment marked by staff). */
export async function readReceipt(token: string, now: number = Date.now()): Promise<Receipt | null> {
  if (!/^[A-Za-z0-9_-]{20,40}$/.test(token)) return null;
  const pool = getPool();
  const stored = memory().get(token) ?? (pool ? ((await readOrNull(async () => (await pool.query("select data from receipts where token = $1", [token])).rows[0]?.data as Receipt | undefined, "read receipt")) ?? null) : null);
  if (!stored || now - stored.createdAt > DAYS * 86_400_000) return null;
  if (!stored.unpaid || !pool) return stored;
  let paid = false;
  await guarded(async () => {
    paid = !!(await pool.query("select 1 from orders where order_id = $1 and paid_at is not null", [stored.orderId])).rows.length;
  }, "read order");
  return paid ? { ...stored, unpaid: false } : stored;
}
