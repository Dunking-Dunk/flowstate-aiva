import Link from "next/link";
import type { ReactNode } from "react";
import { ChevronDown, Info, Inbox } from "lucide-react";
import { Badge as UiBadge } from "@/components/ui/badge";
import { Card as UiCard } from "@/components/ui/card";
import { TableBody, TableHead, TableHeader, TableRow, Table as UiTable } from "@/components/ui/table";
import type { LangCode } from "@/core/types";

/** Shared pieces of the admin pages, built on shadcn/ui (components/ui), in light and dark. Server-safe: no hooks. */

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

export const quiet = "text-muted-foreground";
export const cell = "px-0 py-3 pr-4 align-top";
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
  shop: { label: "This shop only", look: "bg-primary text-primary-foreground" },
  shared: { label: "Shared by every shop of this kind", look: "bg-warning text-warning-foreground" },
  platform: { label: "Whole platform", look: "bg-info text-info-foreground" },
};

export function ScopeBadge({ scope, detail }: { scope: Scope; detail?: string }) {
  const s = SCOPES[scope];
  return (
    <span className="mb-2 flex flex-wrap items-center gap-2">
      <span className={`rounded-md px-2 py-0.5 text-xs font-semibold ${s.look}`}>{s.label}</span>
      {detail && <span className={`text-[13px] ${quiet}`}>{detail}</span>}
    </span>
  );
}

export function PageHeader({ title, subtitle, actions, scope, scopeDetail }: { title: string; subtitle?: string; actions?: ReactNode; scope?: Scope; scopeDetail?: string }) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-4 border-b border-border pb-5">
      <div>
        {scope && <ScopeBadge scope={scope} detail={scopeDetail} />}
        <h1 className="text-2xl font-bold leading-tight tracking-tight md:text-[28px]">{title}</h1>
        {subtitle && <p className={`mt-1 max-w-[720px] text-[15px] ${quiet}`}>{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

export function Card({ title, note, actions, children, className = "" }: { title?: string; note?: string; actions?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <UiCard className={`min-w-0 p-5 shadow-sm ${className}`}>
      {(title || actions) && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          {title && <h2 className="text-base font-semibold tracking-tight">{title}</h2>}
          {actions}
        </div>
      )}
      {note && <p className={`mt-1 text-sm ${quiet}`}>{note}</p>}
      <div className={title || note ? "mt-4" : ""}>{children}</div>
    </UiCard>
  );
}

export function Tile({ label, value, note, strong, icon }: { label: string; value: string; note?: string; strong?: boolean; icon?: ReactNode }) {
  return (
    <UiCard className={`p-5 shadow-sm ${strong ? "border-blue-600/60 bg-blue-600/5 dark:border-blue-500/60 dark:bg-blue-500/10" : ""}`}>
      <div className="flex items-center justify-between gap-3">
        <p className={`text-sm font-medium ${quiet}`}>{label}</p>
        {icon && (
          <span aria-hidden="true" className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground [&>svg]:h-[18px] [&>svg]:w-[18px]">
            {icon}
          </span>
        )}
      </div>
      <p className="mt-2 text-3xl font-bold tracking-tight tabular-nums">{value}</p>
      {note && <p className={`mt-1 text-sm ${quiet}`}>{note}</p>}
    </UiCard>
  );
}

export function Badge({ children, tone = "plain" }: { children: ReactNode; tone?: "plain" | "blue" | "dark" | "soft" | "good" | "warn" | "bad" }) {
  const look = {
    plain: "border-border text-foreground",
    blue: "border-transparent bg-blue-600/10 text-blue-700 dark:bg-blue-400/15 dark:text-blue-300",
    dark: "border-transparent bg-primary text-primary-foreground",
    soft: "border-transparent bg-muted text-muted-foreground",
    good: "border-transparent bg-success text-success-foreground",
    warn: "border-transparent bg-warning text-warning-foreground",
    bad: "border-transparent bg-destructive text-destructive-foreground",
  }[tone];
  return (
    <UiBadge variant="outline" className={`gap-1.5 whitespace-nowrap text-xs font-semibold ${look}`}>
      {tone === "good" && <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-current" />}
      {children}
    </UiBadge>
  );
}

/** The explanation of a page: there for whoever wants it, closed so it does not push the work down. */
export function HowItWorks({ children }: { children: ReactNode }) {
  return (
    <details className="group mb-5 rounded-xl border border-border bg-card shadow-sm">
      <summary className="flex cursor-pointer list-none items-center gap-2 px-4 py-3 text-sm font-semibold [&::-webkit-details-marker]:hidden">
        <Info aria-hidden="true" className="h-4 w-4 text-muted-foreground" />
        How it works
        <ChevronDown aria-hidden="true" className="ml-auto h-4 w-4 text-muted-foreground transition-transform group-open:rotate-180" />
      </summary>
      <div className="border-t border-border px-4 py-3 text-[15px]">{children}</div>
    </details>
  );
}

export function Empty({ children, icon }: { children: ReactNode; icon?: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-3 rounded-xl border border-dashed px-6 py-10 text-center">
      <span aria-hidden="true" className="flex h-11 w-11 items-center justify-center rounded-full bg-muted text-muted-foreground [&>svg]:h-5 [&>svg]:w-5">
        {icon ?? <Inbox />}
      </span>
      <p className="max-w-[440px] text-muted-foreground">{children}</p>
    </div>
  );
}

/** Links that switch the pack, keeping the page. */
export function PackTabs({ base, current, all, packs }: { base: string; current?: string; all?: boolean; packs?: readonly string[] }) {
  const ids = packs ?? PACKS.map((p) => p.id);
  const items = [...(all ? [{ id: undefined as string | undefined, label: "All" }] : []), ...ids.map((id) => ({ id: id as string | undefined, label: packName(id) }))];
  return (
    <nav aria-label="Pack" className="inline-flex max-w-full gap-1 overflow-x-auto rounded-lg bg-muted p-1">
      {items.map((p) => (
        <Link
          key={p.label}
          href={p.id ? `${base}?pack=${p.id}` : base}
          aria-current={current === p.id ? "page" : undefined}
          className={`flex h-9 shrink-0 items-center whitespace-nowrap rounded-md px-3 text-sm font-medium ${current === p.id ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"}`}
        >
          {p.label}
        </Link>
      ))}
    </nav>
  );
}

export function Table({ head, children }: { head: string[]; children: ReactNode }) {
  return (
    <UiTable className="min-w-[520px] text-[15px]">
      <TableHeader>
        <TableRow className="hover:bg-transparent">
          {head.map((h) => (
            <TableHead key={h} scope="col" className="h-auto px-0 py-2.5 pr-4 align-top text-xs font-semibold uppercase tracking-wider">
              {h}
            </TableHead>
          ))}
        </TableRow>
      </TableHeader>
      {/* The rows are the caller's own <tr>s: each gets the table's line and hover. */}
      <TableBody className="[&_tr]:border-b [&_tr]:transition-colors [&_tr:hover]:bg-muted/50">{children}</TableBody>
    </UiTable>
  );
}

export const OUTCOME_TONE: Record<string, "plain" | "blue" | "dark" | "soft" | "good" | "warn"> = {
  Paid: "good",
  Finished: "good",
  "Staff called": "warn",
  "In progress": "soft",
  "Timed out": "soft",
  "Started over": "soft",
  Left: "soft",
};
