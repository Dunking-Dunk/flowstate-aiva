import { cookies } from "next/headers";
import Link from "next/link";
import { redirect } from "next/navigation";
import type { ReactNode } from "react";
import { SESSION_COOKIE, resolveActor } from "@/core/accounts";
import { VIEW_SHOP_COOKIE } from "@/core/adminAccess";
import { ADMIN_COOKIE, adminProtected } from "@/core/adminAuth";
import { currentConfig } from "@/core/configStore";
import { resolveModes, type Setup } from "@/core/modes";
import { liveRuntime } from "@/core/runtime";
import LoginForm from "@/modules/admin/LoginForm";
import Sidebar from "@/modules/admin/Sidebar";
import { packName } from "@/modules/admin/ui";
import { getShop, listShops } from "@/modules/postgres/data.mjs";
import { dbEnabled, getPool, readOrNull } from "@/modules/postgres/pool";

// Every admin page reads live files, so none of them may be built ahead of time.
export const dynamic = "force-dynamic";

export const metadata = { title: "AIVA Store manager" };

/** Which tier is on and which keys are not set; nothing when the settings file is broken (Settings reports that). */
function keySetup(): Setup | undefined {
  try {
    return resolveModes(process.env, currentConfig().config, liveRuntime()).setup;
  } catch {
    return undefined;
  }
}

/** One gate for every admin page: nothing below is shown without signing in (the PIN, or a person's email and password). */
export default async function AdminLayout({ children }: { children: ReactNode }) {
  const jar = await cookies();
  const who = await resolveActor({ pin: jar.get(ADMIN_COOKIE)?.value, session: jar.get(SESSION_COOKIE)?.value });
  if (!who.ok) {
    if (who.error === "login_required") return <LoginForm pin={adminProtected()} accounts={dbEnabled()} />;
    return (
      <p role="alert" className="m-10 rounded-[14px] border border-foreground bg-muted p-4 font-medium">
        {who.error === "shop_suspended" ? "This shop is switched off. Ask the platform admin." : "The database is not answering. Try again in a moment."}
      </p>
    );
  }
  const { actor } = who;
  if (actor.role === "staff") redirect("/staff"); // counter staff have one screen, and nothing here is theirs
  const protectedAdmin = actor.via !== "open";
  const setup = actor.role === "platform_admin" ? keySetup() : undefined;

  // Which shop the screens show: a manager's own; the platform admin's is the one they opened (the demo shop until they open another).
  const pool = getPool();
  const opened = jar.get(VIEW_SHOP_COOKIE)?.value;
  let shopId = actor.role === "shop_manager" ? actor.shopId! : opened || "demo";
  let shopName = "Demo shop";
  let kind = packName(currentConfig().config.activePack); // the kind of shop that is open, for the heading of what every shop of that kind shares
  let shops: { id: string; name: string }[] = [];
  if (pool) {
    if (shopId !== "demo") {
      const found = await readOrNull(() => getShop(pool, shopId), "read shop");
      if (found) {
        shopName = found.name;
        kind = packName(found.vertical);
      }
      else if (found === null && actor.role === "platform_admin") shopId = "demo"; // the shop that was open is gone: the demo shop, as the pages do
      else shopName = shopId;
    }
    if (actor.role === "platform_admin") shops = ((await readOrNull(() => listShops(pool), "list shops")) ?? []).map((s) => ({ id: s.id, name: s.name }));
  }

  return (
    <div className="min-h-screen bg-background text-foreground md:flex">
      <Sidebar signedIn={protectedAdmin} role={actor.role} email={actor.email} shopId={shopId} shopName={shopName} shops={shops} database={!!pool} kind={kind} />
      <div className="min-w-0 flex-1">
        {!protectedAdmin && (
          <p role="alert" className="border-b border-foreground bg-muted px-6 py-3 text-[15px] font-medium md:px-10">
            No ADMIN_PIN is set, so anyone who can open this page can change the settings. Fine on this computer. Set ADMIN_PIN before
            sharing a link.
          </p>
        )}
        {actor.role === "platform_admin" && shopId !== "demo" && (
          <p role="status" className="border-b border-border bg-warning text-warning-foreground px-6 py-3 text-[15px] md:px-10">
            You opened <span className="font-semibold">{shopName}</span> as the platform admin. What you change here is recorded under your name.
          </p>
        )}
        {setup?.attention && (
          <p role="status" className="border-b border-border bg-muted px-6 py-3 text-[15px] md:px-10">
            <span className="font-semibold">{setup.summary}</span> {setup.line}{" "}
            <Link href="/admin/settings" className="underline">
              See keys
            </Link>
          </p>
        )}
        <main className="mx-auto max-w-[1180px] px-6 py-8 md:px-10">{children}</main>
      </div>
    </div>
  );
}
