import { cookies } from "next/headers";
import { SESSION_COOKIE, type Actor } from "./accounts";
import { VIEW_SHOP_COOKIE, authorizeWith, type Permission } from "./adminAccess";
import { ADMIN_COOKIE } from "./adminAuth";

/**
 * For an admin page (a server component): who is looking and which shop they are looking at, checked against `permission` the way an API route is.
 * null when they may not see this page; the page then shows nothing. The layout shows the sign-in form to someone who is not signed in at all.
 */
export async function adminContext(permission: Permission = "catalog.read"): Promise<{ actor: Actor; shop: string; who: string } | null> {
  const jar = await cookies();
  const access = await authorizeWith(
    { pin: jar.get(ADMIN_COOKIE)?.value, session: jar.get(SESSION_COOKIE)?.value },
    permission,
    null,
    jar.get(VIEW_SHOP_COOKIE)?.value,
  );
  return access.ok ? { actor: access.actor, shop: access.shop, who: access.who } : null;
}
