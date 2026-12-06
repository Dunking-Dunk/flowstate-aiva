import { shopUsage } from "@/modules/postgres/data.mjs";
import { getPool } from "@/modules/postgres/pool";

/**
 * What a shop costs to run, estimated from what was recorded (turns and characters), not metered per call. The rates are the published ones we worked from
 * (docs: the cost analysis); they are assumptions and the screen says so. Server-side only.
 */
export const RATES = {
  /** Sarvam speech-to-text, rupees per minute of speech. */
  sttPerMinute: 0.49,
  /** Sarvam text-to-speech, rupees per 1,000 characters spoken. */
  ttsPer1kChars: 2,
  /** The language model, rupees per turn: about 2,000 tokens in and 150 out on a flash-lite model. */
  llmPerTurn: 0.09,
  /** How many characters a person says in a second, to turn typed length into minutes of speech. */
  charsPerSecondSpoken: 14,
} as const;

export interface ShopUsage {
  shopId: string;
  sinceMs: number;
  conversations: number;
  turns: number;
  orders: number;
  paidTotal: number;
  estimate: { speechIn: number; speechOut: number; model: number; total: number; assumptions: string };
}

export function estimateCost(u: { turns: number; replyChars: number; saidChars: number }): ShopUsage["estimate"] {
  const speechIn = (u.saidChars / RATES.charsPerSecondSpoken / 60) * RATES.sttPerMinute;
  const speechOut = (u.replyChars / 1000) * RATES.ttsPer1kChars;
  const model = u.turns * RATES.llmPerTurn;
  const r = (n: number) => Math.round(n * 100) / 100;
  return { speechIn: r(speechIn), speechOut: r(speechOut), model: r(model), total: r(speechIn + speechOut + model), assumptions: "Estimated from saved turns at published rates; counts every turn as spoken. The real bill is the vendors'." };
}

/** Null when there is no database or it cannot answer. */
export async function usageOf(shopId: string, sinceMs: number): Promise<ShopUsage | null> {
  const pool = getPool();
  if (!pool) return null;
  try {
    const u = await shopUsage(pool, shopId, sinceMs);
    return { shopId, sinceMs, conversations: u.conversations, turns: u.turns, orders: u.orders, paidTotal: u.paidTotal, estimate: estimateCost(u) };
  } catch (err) {
    console.error(`Could not read usage: ${(err as Error).message}`);
    return null;
  }
}
