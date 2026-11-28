"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

/** The admin's navigation. A client component, because it highlights the current page and signs out. */
const ITEMS: { href: string; label: string; hint: string }[] = [
  { href: "/admin", label: "Overview", hint: "How the store is doing" },
  { href: "/admin/conversations", label: "Conversations", hint: "Every chat, in detail" },
  { href: "/admin/catalog", label: "What you sell", hint: "Tickets, TVs and prices" },
  { href: "/admin/places", label: "Places and choices", hint: "Where to go, what it is for" },
  { href: "/admin/settings", label: "Settings", hint: "Languages, voice, timers, status" },
];

export default function Sidebar({ signedIn }: { signedIn: boolean }) {
  const path = usePathname() ?? "/admin";
  const current = (href: string) => (href === "/admin" ? path === "/admin" : path.startsWith(href));

  async function signOut() {
    await fetch("/api/admin/logout", { method: "POST" });
    window.location.href = "/admin";
  }

  return (
    <aside className="border-b border-[#E4E6EB] bg-white md:sticky md:top-0 md:flex md:h-screen md:w-[264px] md:shrink-0 md:flex-col md:border-b-0 md:border-r">
      <div className="flex items-center gap-3 px-6 py-5">
        <span className="text-[22px] font-bold tracking-wide">AIVA</span>
        <span className={`text-base text-[#5B6270]`}>Store manager</span>
      </div>
      <nav aria-label="Admin" className="flex gap-1 overflow-x-auto px-3 pb-3 md:flex-1 md:flex-col md:overflow-visible">
        {ITEMS.map((item) => (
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
