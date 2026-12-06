import { ConfigError } from "./config";
import { forgetShop } from "./shops";
import { readShopTurns } from "@/modules/analytics/conversations";
import { getShop, onboardingFacts, setOnboardingFlag } from "@/modules/postgres/data.mjs";
import { getPool } from "@/modules/postgres/pool";

/**
 * What a new shop still has to do before it is serving customers (docs/PLATFORM-PLAN.md, workstream G). Four of the steps are read from what has happened (a counter
 * is paired, a conversation was held, someone signed in); only "the menu has been looked over" is a thing a person says, because no system can know it. Server-side only.
 */
export interface Step {
  id: "menu" | "counter" | "conversation" | "signin";
  label: string;
  done: boolean;
  /** What to do next, when it is not done. */
  hint: string;
  /** The admin page that does it. */
  href: string;
}
export interface Checklist {
  steps: Step[];
  done: number;
  total: number;
  complete: boolean;
}

/** The flags a person may set themselves. */
export const FLAGS = ["menuReviewed"] as const;
export type Flag = (typeof FLAGS)[number];

export async function checklist(shopId: string): Promise<Checklist> {
  const pool = getPool();
  if (!pool) throw new ConfigError("The checklist needs the database: set DATABASE_URL.");
  const shop = await getShop(pool, shopId);
  if (!shop) throw new ConfigError(`There is no shop "${shopId}".`);
  const facts = await onboardingFacts(pool, shopId);
  const spoken = facts.turns > 0 || readShopTurns(shopId).length > 0;
  const steps: Step[] = [
    { id: "menu", label: "Look over the menu and prices", done: shop.onboarding.menuReviewed === true, hint: "Open the menu, correct anything that is wrong, then mark it as checked.", href: "/admin/catalog" },
    { id: "counter", label: "Pair a counter", done: facts.paired > 0, hint: facts.kiosks > 0 ? "A counter is added; enter its code on the device." : "Add a counter, then enter its code on the device.", href: "/admin/kiosks" },
    { id: "conversation", label: "Hold a test conversation", done: spoken, hint: "Order something at the counter, as a customer would.", href: "/admin/conversations" },
    { id: "signin", label: "A manager has signed in", done: facts.signedIn > 0, hint: "Create a manager for this shop and have them sign in once.", href: "/admin/team" },
  ];
  const done = steps.filter((s) => s.done).length;
  return { steps, done, total: steps.length, complete: done === steps.length };
}

export async function setFlag(shopId: string, flag: string, value: boolean): Promise<void> {
  if (!(FLAGS as readonly string[]).includes(flag)) throw new ConfigError(`"${flag}" is not something that can be set.`);
  const pool = getPool();
  if (!pool) throw new ConfigError("The checklist needs the database: set DATABASE_URL.");
  await setOnboardingFlag(pool, shopId, flag, value);
  forgetShop(shopId); // the counters read it ("Demo data" on the screen), so the next customer sees the change
}
