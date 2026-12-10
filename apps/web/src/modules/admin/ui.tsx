import Link from "next/link";
import type { ReactNode } from "react";
import type { LangCode } from "@/core/types";

/** Shared pieces of the admin pages, in the kiosk's look (white, black, one blue). Server-safe: no hooks. */

export const LANGUAGE: Record<LangCode, string> = {
  en: "English",
  hi: "Hindi",
  hinglish: "Hinglish",
  ta: "Tamil",
  thanglish: "Thanglish",
};

export const PACKS = [
  { id: "ticketing", label: "Ticketing", does: "Tickets at a counter" },
  { id: "tv-retail", label: "TV retail", does: "TVs in a showroom" },
  { id: "chennai-metro", label: "Chennai Metro", does: "Chennai Metro tickets: every station, at the official fare" },
  { id: "cafe", label: "Cafe", does: "Coffee, tea, cold drinks and snacks, with size and milk" },
  { id: "cinema-snacks", label: "Cinema snacks", does: "Popcorn, drinks and combos at a cinema counter" },
  { id: "home-appliances", label: "Home appliances", does: "TVs, mixers, fridges, washing machines and ACs in a showroom" },
  { id: "cinema-tickets", label: "Cinema tickets", does: "Films, show times and seats on a map, with a snack combo" },
  { id: "billing", label: "Billing counter", does: "Scan, say or tap items into a running bill" },
] as const;
export const packName = (id: string) => PACKS.find((p) => p.id === id)?.label ?? id;

export const quiet = "text-[#5B6270]";
export const cell = "border-b border-[#E4E6EB] py-3 pr-4 align-top";
export const inr = (n: number) => `₹${n.toLocaleString("en-IN")}`;
export const percent = (part: number, whole: number) => (whole ? `${Math.round((part / whole) * 100)}%` : "-");

const timeFmt = new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
const clockFmt = new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", hour: "numeric", minute: "2-digit", second: "2-digit" });
/** The server may run in UTC; the manager is in India. */
export const when = (ts: number) => timeFmt.format(ts);
export const clock = (ts: number) => clockFmt.format(ts);
export const span = (ms: number) => (ms < 60_000 ? `${Math.max(1, Math.round(ms / 1000))} s` : `${Math.round(ms / 60_000)} min`);

/** What a page changes: only the shop that is open, every shop of its kind (the template), or the whole install. Shown above the title so it is never a guess. */
export type Scope = "shop" | "shared" | "platform";
const SCOPES: Record<Scope, { label: string; look: string }> = {
  shop: { label: "This shop only", look: "bg-[#111111] text-white" },
  shared: { label: "Shared by every shop of this kind", look: "bg-[#FFE9A8] text-[#5A4300]" },
  platform: { label: "Whole platform", look: "bg-[#DCE6FF] text-[#1B3A8A]" },
};

export function ScopeBadge({ scope, detail }: { scope: Scope; detail?: string }) {
  const s = SCOPES[scope];
  return (
    <span className="mb-2 flex flex-wrap items-center gap-2">
      <span className={`rounded-full px-2.5 py-1 text-[12px] font-semibold uppercase tracking-wider ${s.look}`}>{s.label}</span>
      {detail && <span className={`text-[13px] ${quiet}`}>{detail}</span>}
    </span>
  );
}

export function PageHeader({ title, subtitle, actions, scope, scopeDetail }: { title: string; subtitle?: string; actions?: ReactNode; scope?: Scope; scopeDetail?: string }) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
      <div>
        {scope && <ScopeBadge scope={scope} detail={scopeDetail} />}
        <h1 className="text-[28px] font-bold leading-tight">{title}</h1>
        {subtitle && <p className={`mt-1 max-w-[720px] ${quiet}`}>{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

export function Card({ title, note, children, className = "" }: { title?: string; note?: string; children: ReactNode; className?: string }) {
  return (
    <section className={`min-w-0 rounded-[18px] border-[1.5px] border-[#D5D8DE] bg-white p-[22px] ${className}`}>
      {title && <h2 className="text-[13px] font-semibold uppercase tracking-wider text-[#5B6270]">{title}</h2>}
      {note && <p className={`mt-1 text-sm ${quiet}`}>{note}</p>}
      <div className={title || note ? "mt-3" : ""}>{children}</div>
    </section>
  );
}

export function Tile({ label, value, note, strong }: { label: string; value: string; note?: string; strong?: boolean }) {
  return (
    <div className={`rounded-[18px] bg-white p-5 ${strong ? "border-2 border-blue-600" : "border-[1.5px] border-[#D5D8DE]"}`}>
      <p className={quiet}>{label}</p>
      <p className="mt-1 text-3xl font-bold md:text-[38px] md:leading-tight">{value}</p>
      {note && <p className={`mt-1 text-sm ${quiet}`}>{note}</p>}
    </div>
  );
}

export function Badge({ children, tone = "plain" }: { children: ReactNode; tone?: "plain" | "blue" | "dark" | "soft" }) {
  const style = {
    plain: "border border-[#111111]",
    blue: "bg-blue-600 text-white",
    dark: "bg-[#111111] text-white",
    soft: "bg-[#F4F5F7]",
  }[tone];
  return <span className={`inline-block whitespace-nowrap rounded-md px-2.5 py-1 text-sm font-semibold ${style}`}>{children}</span>;
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="rounded-[14px] border-[1.5px] border-dashed border-[#D5D8DE] p-6 text-center text-[#5B6270]">{children}</p>;
}

/** Links that switch the pack, keeping the page. */
export function PackTabs({ base, current, all, packs }: { base: string; current?: string; all?: boolean; packs?: readonly string[] }) {
  const ids = packs ?? PACKS.map((p) => p.id);
  const items = [...(all ? [{ id: undefined as string | undefined, label: "All" }] : []), ...ids.map((id) => ({ id: id as string | undefined, label: packName(id) }))];
  return (
    <nav aria-label="Pack" className="inline-flex gap-1 rounded-full bg-[#F4F5F7] p-1">
      {items.map((p) => (
        <Link
          key={p.label}
          href={p.id ? `${base}?pack=${p.id}` : base}
          aria-current={current === p.id ? "page" : undefined}
          className={`flex h-10 items-center rounded-full px-4 text-[15px] font-semibold ${current === p.id ? "bg-[#111111] text-white" : "text-[#111111]"}`}
        >
          {p.label}
        </Link>
      ))}
    </nav>
  );
}

export function Table({ head, children }: { head: string[]; children: ReactNode }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[520px] border-collapse text-left text-[15px]">
        <thead>
          <tr>
            {head.map((h) => (
              <th key={h} scope="col" className={`${cell} font-semibold ${quiet}`}>
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}

export const OUTCOME_TONE: Record<string, "plain" | "blue" | "dark" | "soft"> = {
  Paid: "blue",
  Finished: "blue",
  "Staff called": "plain",
  "In progress": "soft",
  "Timed out": "soft",
  "Started over": "soft",
  Left: "soft",
};
