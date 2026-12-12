import { NextResponse } from "next/server";
import { cookieFromHeader } from "./adminAuth";
import { actorLabel, credentialsOf, resolveActor, type Actor, type Credentials } from "./accounts";
import { DEFAULT_SHOP } from "@/modules/postgres/data.mjs";
import { getShop } from "@/modules/postgres/data.mjs";
import { getPool, readOrNull } from "@/modules/postgres/pool";

/**
 * Who may do what in the admin (docs/PLATFORM-PLAN.md, section 2). One table, one function every admin route calls first; a route that forgets is caught by a test
 * that reads the route files. Server-side only.
 *
 * "platform": the platform admin only. "shop": the platform admin for any shop, a shop manager for their own shop and no other. "counter": those two, and the
 * counter staff of that shop, who may do nothing else. The shop of a manager or of staff comes from who they are, never from the request: a request that names
 * another shop is refused.
 */
export const PERMISSIONS = {
  /** Create, suspend, list shops; choose a vertical; tag shops. */
  "shops.manage": "platform",
  /** Speech provider, language model, avatar, modules on or off, keys: what costs us money or changes what runs. */
  "platform.settings": "platform",
  /** Settings of one shop, from the allowed list. */
  "shop.settings": "shop",
  /** How one shop's assistant is worded and which tools it has: our team's work, a shop manager never sees it (docs/AGENT-CONFIG-PLAN.md 2.1). */
  "shop.agent": "platform",
  "catalog.read": "shop",
  "catalog.edit": "shop",
  /** Lists of names (stations, sizes) are shared by every shop of a vertical, so only the platform admin changes them. */
  "lists.read": "shop",
  "lists.edit": "platform",
  /** Add, pair and remove a shop's counters. */
  "kiosks.manage": "shop",
  "conversations.read": "shop",
  "conversations.clear": "shop",
  "usage.read": "shop",
  /** People of a shop: the platform admin for any, a manager for their own shop's managers. */
  "users.manage": "shop",
  /** The platform admin's own accounts, and every shop's. */
  "users.platform": "platform",
  /** The fleet view and a change applied to several shops at once. */
  "fleet.read": "platform",
  "bulk.apply": "platform",
  /** The staff screen: answer a call, take cash, hand an order over. */
  "staff.work": "counter",
} as const;
export type Permission = keyof typeof PERMISSIONS;

export const VIEW_SHOP_COOKIE = "aiva_view_shop";

export type Access = { ok: true; actor: Actor; shop: string; who: string } | { ok: false; response: NextResponse };

const refuse = (status: number, error: string) => ({ ok: false as const, response: NextResponse.json({ error }, { status }) });

/** What a role may do, without a request: used by pages to show only what works, and by the tests. */
export function mayDo(role: Actor["role"], permission: Permission): boolean {
  if (role === "platform_admin") return true;
  const kind = PERMISSIONS[permission];
  return role === "staff" ? kind === "counter" : kind !== "platform";
}

/** Whether a shop exists (the demo shop always does). undefined: the database cannot say. */
async function shopExists(id: string): Promise<boolean | undefined> {
  if (id === DEFAULT_SHOP) return true;
  const pool = getPool();
  if (!pool) return false;
  const read = await readOrNull(async () => ({ s: await getShop(pool, id) }), "read shop");
  return read ? read.s !== null : undefined;
}

/**
 * Settles who is asking and which shop they act on. `named` is a shop the request asks for (a query or body field): a manager may name only their own; the platform
 * admin may name any, else the shop they opened (cookie), else the demo shop.
 */
export async function authorizeWith(creds: Credentials, permission: Permission, named?: string | null, opened?: string): Promise<Access> {
  const r = await resolveActor(creds);
  if (!r.ok) return refuse(r.status, r.error);
  const { actor } = r;
  const kind = PERMISSIONS[permission];
  if (!mayDo(actor.role, permission)) return refuse(403, "forbidden");
  let shop: string;
  if (actor.role !== "platform_admin") {
    if (named && named !== actor.shopId) return refuse(403, "wrong_shop");
    shop = actor.shopId!;
  } else {
    shop = named || opened || DEFAULT_SHOP;
    if (kind !== "platform") {
      let exists = await shopExists(shop);
      if (exists === undefined) return refuse(503, "shop_unavailable");
      // A shop opened earlier (the cookie) may be gone since: that falls back to the demo shop. A shop the request itself names that does not exist is an error.
      if (!exists && !named && opened) {
        shop = DEFAULT_SHOP;
        exists = true;
      }
      if (!exists) return refuse(404, "unknown_shop");
    }
  }
  return { ok: true, actor, shop, who: actorLabel(actor) };
}

/** For an admin API route: the person and shop, or the response to send back. `named` is the shop the request names, if any. */
export function authorize(req: Request, permission: Permission, named?: string | null): Promise<Access> {
  const url = new URL(req.url);
  return authorizeWith(credentialsOf(req), permission, named ?? url.searchParams.get("shop"), cookieFromHeader(req.headers.get("cookie"), VIEW_SHOP_COOKIE));
}
