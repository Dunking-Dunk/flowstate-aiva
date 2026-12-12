"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { AivaMark, AivaWordmark } from "@/components/AivaLogo";
import { useEffect, useState } from "react";
import {
  BarChart3,
  BellRing,
  Bot,
  Database,
  ListChecks,
  UserRound,
  Boxes,
  ExternalLink,
  IndianRupee,
  LayoutDashboard,
  LogOut,
  type LucideIcon,
  Menu,
  MessagesSquare,
  MonitorSmartphone,
  Receipt,
  SlidersHorizontal,
  Sparkles,
  Store,
  Settings,
  Users,
  Wrench,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { NativeSelect } from "@/components/ui/native-select";
import { Sheet, SheetContent, SheetDescription, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { cn } from "@/lib/utils";
import ModeToggle from "@/modules/admin/ModeToggle";

/** Where a page's changes land: this shop only, every shop of its kind, or the whole install. The menu is grouped by it, so a manager never wonders what a change reaches. */
type Group = "shop" | "shared" | "platform";

interface Item {
  href: string;
  label: string;
  hint: string;
  icon: LucideIcon;
  group: Group;
  /** Who sees it: everyone, only the platform admin, or only when a real shop (not the single-shop demo) is open. */
  show: (c: { platform: boolean; ownShop: boolean; database: boolean }) => boolean;
}

/** The admin's navigation. A client component, because it highlights the current page, switches shop and signs out. */
const ITEMS: Item[] = [
  { href: "/admin", label: "Overview", hint: "How the shop is doing", icon: LayoutDashboard, group: "shop", show: () => true },
  { href: "/admin/conversations", label: "Conversations", hint: "Every chat, in detail", icon: MessagesSquare, group: "shop", show: () => true },
  { href: "/admin/orders", label: "Orders", hint: "What was ordered and paid", icon: Receipt, group: "shop", show: (c) => c.database },
  { href: "/admin/reports", label: "Counter reports", hint: "Each counter, and what sells", icon: BarChart3, group: "shop", show: (c) => c.database },
  { href: "/staff", label: "Staff screen", hint: "Calls, cash, handing over", icon: BellRing, group: "shop", show: (c) => c.database },
  { href: "/admin/catalog", label: "What you sell", hint: "Items, prices, what is sold out", icon: Boxes, group: "shop", show: () => true },
  { href: "/admin/kiosks", label: "Counters", hint: "Pair a screen, see who is online", icon: MonitorSmartphone, group: "shop", show: (c) => c.ownShop && c.database },
  { href: "/admin/shop", label: "Shop settings", hint: "Languages, timers, how it sounds", icon: SlidersHorizontal, group: "shop", show: (c) => c.ownShop && c.database },
  { href: "/admin/agent", label: "Agent", hint: "How it talks, the lines it says", icon: Bot, group: "shop", show: (c) => c.platform && c.ownShop && c.database },
  { href: "/admin/persona", label: "Persona", hint: "Name, voice, face", icon: UserRound, group: "shop", show: (c) => c.platform && c.ownShop && c.database },
  { href: "/admin/data", label: "Data", hint: "What is kept, orders sent out", icon: Database, group: "shop", show: (c) => c.platform && c.ownShop && c.database },
  { href: "/admin/tools", label: "Tools", hint: "Web services it may ask, such as stock", icon: Wrench, group: "shop", show: (c) => c.platform && c.ownShop && c.database },
  { href: "/admin/examples", label: "Examples", hint: "What customers say, and what must happen", icon: ListChecks, group: "shop", show: (c) => c.platform && c.ownShop && c.database },
  { href: "/admin/team", label: "Team", hint: "Who can sign in", icon: Users, group: "shop", show: (c) => c.ownShop && c.database },
  { href: "/admin/usage", label: "Usage and cost", hint: "Chats, orders, what it costs", icon: IndianRupee, group: "shop", show: (c) => c.database },
  { href: "/admin/places", label: "What the assistant understands", hint: "Places, sizes, uses: every shop of this kind", icon: Sparkles, group: "shared", show: (c) => c.platform },
  { href: "/admin/shops", label: "All shops", hint: "Create, open, switch off, change many", icon: Store, group: "platform", show: (c) => c.platform && c.database },
  { href: "/admin/settings", label: "Platform settings", hint: "Voice, model, keys, status", icon: Settings, group: "platform", show: (c) => c.platform },
];

interface Props {
  signedIn: boolean;
  role: "platform_admin" | "shop_manager";
  email: string | null;
  shopId: string;
  shopName: string;
  shops: { id: string; name: string }[];
  database: boolean;
  /** The kind of shop that is open ("Cafe"), for the heading of the pages every shop of that kind shares. */
  kind: string;
}

function Brand({ platform }: { platform: boolean }) {
  return (
    <div className="flex items-center gap-2.5">
      <AivaMark className="h-9 w-9" />
      <span className="flex flex-col leading-tight">
        <AivaWordmark className="mb-1 h-[15px] self-start" />
        <span className="text-xs text-muted-foreground">{platform ? "Platform admin" : "Shop manager"}</span>
      </span>
    </div>
  );
}

/** The menu itself: the shop switcher, the pages and what is at the foot. Used by the side column and by the phone's drawer. */
function SideMenu({ signedIn, role, email, shopId, shopName, shops, database, kind }: Props) {
  const path = usePathname() ?? "/admin";
  // A counter's page lives under its shop's address, and belongs to "Counters" in the menu.
  const here = /^\/admin\/shops\/[^/]+/.test(path) ? "/admin/kiosks" : path;
  const current = (href: string) => (href === "/admin" ? here === "/admin" : here === href || here.startsWith(`${href}/`));
  const platform = role === "platform_admin";
  const ctx = { platform, ownShop: shopId !== "demo", database };

  // Two menus for the platform admin: running the platform, or inside one shop. Which one follows from the address; one link crosses over.
  const onPlatform = platform && database && (path === "/admin/shops" || path.startsWith("/admin/settings") || path.startsWith("/admin/places"));
  const visible = ITEMS.filter((item) => item.show(ctx) && (!platform || !database || (onPlatform ? item.group !== "shop" : item.group === "shop" || item.href === "/admin/shops")));
  const TITLES: Record<Group, string> = { shop: platform ? "This shop" : "Your shop", shared: `Every ${kind} shop`, platform: "Whole platform" };
  const groups = (["shop", "shared", "platform"] as Group[]).map((group) => ({ group, title: TITLES[group], items: visible.filter((i) => i.group === group) })).filter((g) => g.items.length > 0);

  async function signOut() {
    await fetch("/api/admin/logout", { method: "POST" });
    window.location.href = "/admin";
  }

  async function open(id: string) {
    await fetch("/api/admin/view-shop", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ shop: id }) });
    window.location.href = "/admin";
  }

  return (
    <>
      <div className="px-3 pb-2">
        {platform && shops.length > 0 ? (
          <label className="block px-1 text-xs font-medium text-muted-foreground">
            Open a shop
            <NativeSelect value={shopId} onChange={(e) => void open(e.target.value)} className="mt-1 block h-10 w-full font-semibold text-foreground">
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
        ) : (
          <p className="truncate rounded-lg bg-muted px-3 py-2 text-sm font-semibold" title={shopName}>
            {shopName}
          </p>
        )}
      </div>
      <nav aria-label="Admin" className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-3 py-2">
        {onPlatform && (
          <Link href="/admin" className="flex items-center justify-between rounded-lg border border-dashed border-border px-3 py-2 text-sm font-semibold hover:bg-muted">
            Inside {shopName}
            <span aria-hidden="true">→</span>
          </Link>
        )}
        {groups.map((g) => (
          <div key={g.group} className="flex flex-col gap-0.5" role="group" aria-label={g.title}>
            {groups.length > 1 && <span className="px-3 pb-1 text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">{g.title}</span>}
            {g.items.map((item) => {
              const on = current(item.href);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  title={item.hint}
                  aria-current={on ? "page" : undefined}
                  className={cn(
                    "group flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors",
                    on ? "bg-primary text-primary-foreground shadow-sm" : "text-muted-foreground hover:bg-muted hover:text-foreground",
                  )}
                >
                  <item.icon aria-hidden="true" className="h-[18px] w-[18px] shrink-0" />
                  <span className="leading-snug">{item.label}</span>
                </Link>
              );
            })}
          </div>
        ))}
      </nav>
      <div className="flex flex-col gap-2 border-t border-border p-3">
        {email && <span className="truncate px-1 text-xs text-muted-foreground">{email}</span>}
        <div className="flex items-center gap-2">
          <Button asChild variant="outline" size="sm" className="h-10 flex-1">
            <a href="/" target="_blank" rel="noreferrer">
              <ExternalLink aria-hidden="true" />
              Open the kiosk
            </a>
          </Button>
          <ModeToggle />
          {signedIn && (
            <Button type="button" variant="ghost" size="icon" aria-label="Sign out" title="Sign out" onClick={() => void signOut()}>
              <LogOut aria-hidden="true" />
            </Button>
          )}
        </div>
      </div>
    </>
  );
}

export default function Sidebar(props: Props) {
  const platform = props.role === "platform_admin";
  const [drawer, setDrawer] = useState(false);
  const path = usePathname();
  useEffect(() => setDrawer(false), [path]); // a page was chosen: the drawer has done its work

  return (
    <>
      {/* Phone: a bar with the menu behind one button. */}
      <header className="sticky top-0 z-30 flex items-center gap-3 border-b border-border bg-card px-3 py-2 md:hidden">
        <Sheet open={drawer} onOpenChange={setDrawer}>
          <SheetTrigger asChild>
            <Button type="button" variant="outline" size="icon" aria-label="Open the menu">
              <Menu aria-hidden="true" />
            </Button>
          </SheetTrigger>
          <SheetContent side="left" className="flex w-[280px] flex-col gap-0 p-0">
            <SheetTitle className="sr-only">Menu</SheetTitle>
            <SheetDescription className="sr-only">The pages of the admin</SheetDescription>
            <div className="px-4 py-4">
              <Brand platform={platform} />
            </div>
            <SideMenu {...props} />
          </SheetContent>
        </Sheet>
        <span className="min-w-0 flex-1 truncate text-sm font-semibold">{props.shopName}</span>
        <ModeToggle />
      </header>
      <aside className="hidden md:sticky md:top-0 md:flex md:h-screen md:w-[256px] md:shrink-0 md:flex-col md:border-r md:border-border md:bg-card">
        <div className="px-4 py-4">
          <Brand platform={platform} />
        </div>
        <SideMenu {...props} />
      </aside>
    </>
  );
}
