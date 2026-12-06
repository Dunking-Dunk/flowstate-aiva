"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

interface Item {
  href: string;
  label: string;
  hint: string;
  /** Who sees it: everyone, only the platform admin, or only when a real shop (not the single-shop demo) is open. */
  show: (c: { platform: boolean; ownShop: boolean; database: boolean }) => boolean;
}

/** The admin's navigation. A client component, because it highlights the current page, switches shop and signs out. */
const ITEMS: Item[] = [
  { href: "/admin", label: "Overview", hint: "How the shop is doing", show: () => true },
  { href: "/admin/conversations", label: "Conversations", hint: "Every chat, in detail", show: () => true },
  { href: "/admin/orders", label: "Orders", hint: "What was ordered and paid", show: (c) => c.database },
  { href: "/admin/catalog", label: "What you sell", hint: "Items, prices, what is sold out", show: () => true },
  { href: "/admin/kiosks", label: "Counters", hint: "Pair a screen, see who is online", show: (c) => c.ownShop && c.database },
  { href: "/admin/shop", label: "Shop settings", hint: "Languages, timers, how it sounds", show: (c) => c.ownShop && c.database },
  { href: "/admin/team", label: "Team", hint: "Who can sign in", show: (c) => c.ownShop && c.database },
  { href: "/admin/usage", label: "Usage and cost", hint: "Chats, orders, what it costs", show: (c) => c.database },
  { href: "/admin/places", label: "Places and choices", hint: "Where to go, what it is for", show: (c) => c.platform },
  { href: "/admin/shops", label: "All shops", hint: "Create, open, switch off, change many", show: (c) => c.platform && c.database },
  { href: "/admin/settings", label: "Platform settings", hint: "Voice, model, keys, status", show: (c) => c.platform },
];

export default function Sidebar({
  signedIn,
  role,
  email,
  shopId,
  shopName,
  shops,
  database,
}: {
  signedIn: boolean;
  role: "platform_admin" | "shop_manager";
  email: string | null;
  shopId: string;
  shopName: string;
  shops: { id: string; name: string }[];
  database: boolean;
}) {
  const path = usePathname() ?? "/admin";
  const current = (href: string) => (href === "/admin" ? path === "/admin" : path.startsWith(href));
  const platform = role === "platform_admin";
  const ctx = { platform, ownShop: shopId !== "demo", database };

  async function signOut() {
    await fetch("/api/admin/logout", { method: "POST" });
    window.location.href = "/admin";
  }

  async function open(id: string) {
    await fetch("/api/admin/view-shop", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ shop: id }) });
    window.location.href = "/admin";
  }

  return (
    <aside className="border-b border-[#E4E6EB] bg-white md:sticky md:top-0 md:flex md:h-screen md:w-[264px] md:shrink-0 md:flex-col md:border-b-0 md:border-r">
      <div className="flex flex-col gap-1 px-6 py-5">
        <div className="flex items-center gap-3">
          <span className="text-[22px] font-bold tracking-wide">AIVA</span>
          <span className="text-base text-[#5B6270]">{platform ? "Platform" : "Shop manager"}</span>
        </div>
        <span className="truncate text-[15px] font-semibold" title={shopName}>
          {shopName}
        </span>
        {platform && shops.length > 0 && (
          <label className="mt-1 block text-[13px] text-[#5B6270]">
            Open a shop
            <select
              value={shopId}
              onChange={(e) => void open(e.target.value)}
              className="mt-1 block h-10 w-full rounded-lg border-[1.5px] border-[#D5D8DE] bg-white px-2 text-[15px] text-[#111111]"
            >
              <option value="demo">Demo shop (this install)</option>
              {shops
                .filter((s) => s.id !== "demo")
                .map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
            </select>
          </label>
        )}
      </div>
      <nav aria-label="Admin" className="flex gap-1 overflow-x-auto px-3 pb-3 md:flex-1 md:flex-col md:overflow-y-auto md:overflow-x-visible">
        {ITEMS.filter((item) => item.show(ctx)).map((item) => (
          <Link
            key={item.href}
            href={item.href}
            aria-current={current(item.href) ? "page" : undefined}
            className={`shrink-0 rounded-xl px-3.5 py-2.5 ${current(item.href) ? "bg-[#111111] text-white" : "text-[#111111] hover:bg-[#F4F5F7]"}`}
          >
            <span className="block text-[15px] font-semibold">{item.label}</span>
            <span className={`hidden text-[13px] md:block ${current(item.href) ? "text-white/70" : "text-[#5B6270]"}`}>{item.hint}</span>
          </Link>
        ))}
      </nav>
      <div className="hidden flex-col gap-2 border-t border-[#E4E6EB] p-4 md:flex">
        {email && <span className="truncate px-1 text-[13px] text-[#5B6270]">{email}</span>}
        <a href="/" target="_blank" rel="noreferrer" className="rounded-xl border-[1.5px] border-[#D5D8DE] px-3.5 py-2.5 text-center text-[15px] font-semibold">
          Open the kiosk
        </a>
        {signedIn && (
          <button type="button" onClick={() => void signOut()} className="rounded-xl px-3.5 py-2.5 text-center text-[15px] font-semibold text-[#5B6270] underline">
            Sign out
          </button>
        )}
      </div>
    </aside>
  );
}
