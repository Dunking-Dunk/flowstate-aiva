import { TableCell, TableHead, TableRow } from "@/components/ui/table";
import Link from "next/link";
import { adminContext } from "@/core/adminPage";
import { Card, Empty, PageHeader, Table, cell, inr } from "@/modules/admin/ui";
import { counterReport, type CounterRow } from "@/modules/postgres/data.mjs";
import { getPool, readOrNull } from "@/modules/postgres/pool";

export const dynamic = "force-dynamic";

const PERIODS = [
  { days: 1, label: "Last 24 hours" },
  { days: 7, label: "Last 7 days" },
  { days: 30, label: "Last 30 days" },
];

const COLUMNS: [keyof Omit<CounterRow, "kioskId" | "name">, string, (n: number) => string][] = [
  ["chats", "Visits", String],
  ["orders", "Orders", String],
  ["paid", "Paid", String],
  ["taken", "Money taken", inr],
  ["owed", "To collect at the counter", inr],
  ["calls", "Calls for staff", String],
];

/** The shop counter by counter: what each took, and what sells. */
export default async function ReportsPage({ searchParams }: { searchParams: Promise<{ days?: string | string[] }> }) {
  const ctx = await adminContext("usage.read");
  if (!ctx) return <Empty>You are not allowed to see reports.</Empty>;
  const pool = getPool();
  if (!pool) return <Empty>Reports are read from the database, which is not connected.</Empty>;
  const asked = Number((await searchParams).days);
  const period = PERIODS.find((p) => p.days === asked) ?? PERIODS[1];
  const report = await readOrNull(() => counterReport(pool, ctx.shop, Date.now() - period.days * 86_400_000), "counter report");
  if (!report) return <Empty>The database is not answering. Try again in a moment.</Empty>;
  const total = (key: (typeof COLUMNS)[number][0]) => report.counters.reduce((n, c) => n + c[key], 0);
  return (
    <>
      <PageHeader scope="shop" title="Counter reports" subtitle="What each counter did. The counters add up to the shop." />
      <nav className="mb-4 flex flex-wrap gap-2" aria-label="Period">
        {PERIODS.map((p) => (
          <Link key={p.days} href={`/admin/reports?days=${p.days}`} aria-current={p.days === period.days ? "page" : undefined}
            className={`rounded-full border px-4 py-2 text-[15px] font-semibold ${p.days === period.days ? "border-foreground bg-primary text-primary-foreground" : "border-border bg-card"}`}>
            {p.label}
          </Link>
        ))}
      </nav>
      {report.counters.length === 0 ? (
        <Empty>No counters yet.</Empty>
      ) : (
        <Card title={period.label} className="mb-5">
          <Table head={["Counter", ...COLUMNS.map(([, label]) => label)]}>
            {report.counters.map((c) => (
              <TableRow key={c.kioskId ?? "none"}>
                <TableHead scope="row" className={`${cell} font-semibold text-foreground`}>{c.name ?? (c.kioskId ? c.kioskId : "No counter (an unpaired screen)")}</TableHead>
                {COLUMNS.map(([key, , show]) => <TableCell key={key} className={`${cell} tabular-nums`}>{show(c[key])}</TableCell>)}
              </TableRow>
            ))}
            <TableRow className="font-bold">
              <TableHead scope="row" className={`${cell} text-foreground`}>Whole shop</TableHead>
              {COLUMNS.map(([key, , show]) => <TableCell key={key} className={`${cell} tabular-nums`}>{show(total(key))}</TableCell>)}
            </TableRow>
          </Table>
        </Card>
      )}
      <Card title="What sells" note="Paid orders only.">
        {report.items.length === 0 ? (
          <p className="text-[15px] text-muted-foreground">Nothing has been paid for in this time.</p>
        ) : (
          <Table head={["Product", "Sold", "Money taken"]}>
            {report.items.map((i) => (
              <TableRow key={i.label}>
                <TableHead scope="row" className={`${cell} font-semibold text-foreground`}>{i.label}</TableHead>
                <TableCell className={`${cell} tabular-nums`}>{i.qty}</TableCell>
                <TableCell className={`${cell} tabular-nums`}>{inr(i.taken)}</TableCell>
              </TableRow>
            ))}
          </Table>
        )}
      </Card>
    </>
  );
}
