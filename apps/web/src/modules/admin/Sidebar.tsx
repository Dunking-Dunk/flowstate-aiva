"use client";

import ModeToggle from "@/modules/admin/ModeToggle";
import { Button } from "@/components/ui/button";
import { NativeSelect } from "@/components/ui/native-select";
import Link from "next/link";
import { usePathname } from "next/navigation";

/** Where a page's changes land: this shop only, every shop of its kind, or the whole install. The menu is grouped by it, so a manager never wonders what a change reaches. */
type Group = "shop" | "shared" | "platform";

interface Item {
  href: string;
  label: string;
  hint: string;
  group: Group;
  /** Who sees it: everyone, only the platform admin, or only when a real shop (not the single-shop demo) is open. */
  show: (c: { platform: boolean; ownShop: boolean; database: boolean }) => boolean;
}

/** The admin's navigation. A client component, because it highlights the current page, switches shop and signs out. */
const ITEMS: Item[] = [
  { href: "/admin", label: "Overview", hint: "How the shop is doing", group: "shop", show: () => true },
  { href: "/admin/conversations", label: "Conversations", hint: "Every chat, in detail", group: "shop", show: () => true },
  { href: "/admin/orders", label: "Orders", hint: "What was ordered and paid", group: "shop", show: (c) => c.database },
  { href: "/admin/reports", label: "Counter reports", hint: "Each counter, and what sells", group: "shop", show: (c) => c.database },
  { href: "/staff", label: "Staff screen", hint: "Calls, cash, handing over", group: "shop", show: (c) => c.database },
  { href: "/admin/catalog", label: "What you sell", hint: "Items, prices, what is sold out", group: "shop", show: () => true },
  { href: "/admin/kiosks", label: "Counters", hint: "Pair a screen, see who is online", group: "shop", show: (c) => c.ownShop && c.database },
  { href: "/admin/shop", label: "Shop settings", hint: "Languages, timers, how it sounds", group: "shop", show: (c) => c.ownShop && c.database },
  { href: "/admin/team", label: "Team", hint: "Who can sign in", group: "shop", show: (c) => c.ownShop && c.database },
  { href: "/admin/usage", label: "Usage and cost", hint: "Chats, orders, what it costs", group: "shop", show: (c) => c.database },
  { href: "/admin/places", label: "What the assistant understands", hint: "Places, sizes, uses: every shop of this kind", group: "shared", show: (c) => c.platform },
  { href: "/admin/shops", label: "All shops", hint: "Create, open, switch off, change many", group: "platform", show: (c) => c.platform && c.database },
  { href: "/admin/settings", label: "Platform settings", hint: "Voice, model, keys, status", group: "platform", show: (c) => c.platform },
];

export default function Sidebar({
  signedIn,
  role,
  email,
  shopId,
  shopName,
  shops,
  database,
  kind,
}: {
  signedIn: boolean;
  role: "platform_admin" | "shop_manager";
  email: string | null;
  shopId: string;
  shopName: string;
  shops: { id: string; name: string }[];
  database: boolean;
  /** The kind of shop that is open ("Cafe"), for the heading of the pages every shop of that kind shares. */
  kind: string;
}) {
  const path = usePathname() ?? "/admin";
  // A counter's page lives under its shop's address, and belongs to "Counters" in the menu.
  const here = /^\/admin\/shops\/[^/]+/.test(path) ? "/admin/kiosks" : path;
  const current = (href: string) => (href === "/admin" ? here === "/admin" : here === href || here.startsWith(`${href}/`));
  const platform = role === "platform_admin";
  const ctx = { platform, ownShop: shopId !== "demo", database };

  // Two menus for the platform admin: running the platform, or inside one shop. Which one follows from the address; one link crosses over.
  const onPlatform = platform && database && (path === "/admin/shops" || path.startsWith("/admin/settings") || path.startsWith("/admin/places"));
  const visible = ITEMS.filter((item) => item.show(ctx) && (!platform || !database || (onPlatform ? item.group !== "shop" : item.group === "shop" || item.href === "/admin/shops")));
  const TITLES: Record<Group, string> = { shop: platform ? "This shop" : "Your shop", shared: `Shared by every ${kind} shop`, platform: "Whole platform" };
  const SHORT: Record<Group, string> = { shop: "Shop", shared: "Shared", platform: "Platform" }; // the heading on a phone, where the menu is one row
  const groups = (["shop", "shared", "platform"] as Group[]).map((group) => ({ group, title: TITLES[group], short: SHORT[group], items: visible.filter((i) => i.group === group) })).filter((g) => g.items.length > 0);
  const showHeadings = groups.length > 1;

  async function signOut() {
    await fetch("/api/admin/logout", { method: "POST" });
    window.location.href = "/admin";
  }

  async function open(id: string) {
    await fetch("/api/admin/view-shop", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ shop: id }) });
    window.location.href = "/admin";
  }

  return (
    <aside className="border-b border-border bg-card md:sticky md:top-0 md:flex md:h-screen md:w-[264px] md:shrink-0 md:flex-col md:border-b-0 md:border-r">
      <div className="flex flex-col gap-1 px-6 py-5">
        <div className="flex items-center gap-3">
          <span className="text-[22px] font-bold tracking-wide">AIVA</span>
          <span className="mr-auto text-base text-muted-foreground">{platform ? "Platform" : "Shop manager"}</span>
          <ModeToggle />
        </div>
        <span className="truncate text-[15px] font-semibold" title={shopName}>
          {shopName}
        </span>
        {platform && shops.length > 0 && (
          <label className="mt-1 block text-[13px] text-muted-foreground">
            Open a shop
            <NativeSelect
              value={shopId}
              onChange={(e) => void open(e.target.value)}
              className="mt-1 block h-10 w-full"
            >
              <option value="demo">Demo shop (this install)</option>
              {shops
                .filter((s) => s.id !== "demo")
                .map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
            </NativeSelect>
          </label>
        )}
      </div>
      <nav aria-label="Admin" className="flex gap-1 overflow-x-auto px-3 pb-3 md:flex-1 md:flex-col md:overflow-y-auto md:overflow-x-visible">
        {onPlatform && (
          <Link href="/admin" className="shrink-0 rounded-xl border border-border px-3.5 py-2.5 text-[15px] font-semibold">
            Inside {shopName} →
          </Link>
        )}
        {groups.map((g) => (
          <div key={g.group} className="flex shrink-0 gap-1 md:flex-col" role="group" aria-label={g.title}>
            {showHeadings && (
              <span className={`shrink-0 self-center whitespace-nowrap px-2 text-[11px] font-semibold uppercase tracking-[0.14em] md:self-auto md:whitespace-normal md:px-3.5 md:pb-1 md:pt-3 ${g.group === "shop" ? "text-foreground" : g.group === "shared" ? "text-warning-foreground" : "text-info-foreground"}`}>
                <span className="md:hidden">{g.short}</span>
                <span className="hidden md:inline">{g.title}</span>
              </span>
            )}
            {g.items.map((item) => (
              <Link
                key={item.href}
                href={item.href}
                aria-current={current(item.href) ? "page" : undefined}
                className={`shrink-0 rounded-xl px-3.5 py-2.5 ${g.group !== "shop" ? "border-l-4 " + (g.group === "shared" ? "border-l-amber-400" : "border-l-blue-400") : ""} ${current(item.href) ? "bg-primary text-primary-foreground" : "text-foreground hover:bg-muted"}`}
              >
                <span className="block text-[15px] font-semibold">{item.label}</span>
                <span className={`hidden text-[13px] md:block ${current(item.href) ? "text-primary-foreground/70" : "text-muted-foreground"}`}>{item.hint}</span>
              </Link>
            ))}
          </div>
        ))}
      </nav>
      <div className="hidden flex-col gap-2 border-t border-border p-4 md:flex">
        {email && <span className="truncate px-1 text-[13px] text-muted-foreground">{email}</span>}
        <a href="/" target="_blank" rel="noreferrer" className="rounded-xl border border-border px-3.5 py-2.5 text-center text-[15px] font-semibold">
          Open the kiosk
        </a>
        {signedIn && (
          <Button type="button" onClick={() => void signOut()} variant="link" className="h-auto p-0 text-center text-muted-foreground">
            Sign out
          </Button>
        )}
      </div>
    </aside>
  );
}
