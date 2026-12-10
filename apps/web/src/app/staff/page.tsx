import { cookies } from "next/headers";
import { SESSION_COOKIE, resolveActor } from "@/core/accounts";
import { adminContext } from "@/core/adminPage";
import { ADMIN_COOKIE, adminProtected } from "@/core/adminAuth";
import LoginForm from "@/modules/admin/LoginForm";
import StaffBoard from "@/modules/admin/StaffBoard";
import { getShop } from "@/modules/postgres/data.mjs";
import { dbEnabled, getPool, readOrNull } from "@/modules/postgres/pool";

export const dynamic = "force-dynamic";

export const metadata = { title: "AIVA Staff" };

/** The counter staff's screen, made for a phone: the same sign-in as the admin, and only the shop the person belongs to (or, for the admin, the one opened). */
export default async function StaffPage() {
  const jar = await cookies();
  const who = await resolveActor({ pin: jar.get(ADMIN_COOKIE)?.value, session: jar.get(SESSION_COOKIE)?.value });
  const say = (text: string) => <p role="alert" className="m-6 rounded-2xl border border-[#111111] bg-[#F4F5F7] p-4 font-medium text-[#111111]">{text}</p>;
  if (!who.ok) {
    if (who.error === "login_required") return <LoginForm pin={adminProtected()} accounts={dbEnabled()} />;
    return say(who.error === "shop_suspended" ? "This shop is switched off." : "The database is not answering. Try again in a moment.");
  }
  const ctx = await adminContext("staff.work");
  const pool = getPool();
  if (!ctx) return say("You are not allowed to see this screen.");
  if (!pool) return say("The staff screen needs the database.");
  const shop = ctx.shop === "demo" ? null : await readOrNull(() => getShop(pool, ctx.shop), "read shop");
  return <StaffBoard shopName={shop?.name ?? "Demo shop"} who={who.actor.email} />;
}
