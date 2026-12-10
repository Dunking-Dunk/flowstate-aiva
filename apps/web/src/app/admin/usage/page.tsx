import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { adminContext } from "@/core/adminPage";
import { usageOf } from "@/core/usage";
import { Card, Empty, PageHeader, Tile, inr } from "@/modules/admin/ui";

const PERIODS = [
  { days: 1, label: "Today" },
  { days: 7, label: "Last 7 days" },
  { days: 30, label: "Last 30 days" },
];

export default async function UsagePage() {
  const ctx = await adminContext("usage.read");
  if (!ctx) return <Empty>You are not allowed to see usage.</Empty>;
  const now = Date.now();
  const rows = await Promise.all(PERIODS.map(async (p) => ({ ...p, usage: await usageOf(ctx.shop, now - p.days * 86_400_000) })));
  if (rows.every((r) => !r.usage)) return <Empty>Usage is counted from saved chats, which need the database. It is not connected.</Empty>;
  const month = rows[2].usage!;
  return (
    <>
      <PageHeader scope="shop" title="Usage and cost" subtitle="What this shop used, and an estimate of what that costs to run." />
      <div className="mb-5 grid gap-3 sm:grid-cols-3">
        <Tile label="Chats, 30 days" value={String(month.conversations)} note={`${month.turns} turns`} />
        <Tile label="Orders paid, 30 days" value={String(month.orders)} note={`${inr(month.paidTotal)} taken`} />
        <Tile label="Estimated cost, 30 days" value={inr(Math.round(month.estimate.total))} note={month.conversations ? `${inr(Math.round((month.estimate.total / month.conversations) * 100) / 100)} a chat` : undefined} strong />
      </div>
      <Card title="By period" note={month.estimate.assumptions}>
        <div className="overflow-x-auto">
          <Table className="w-full min-w-[560px] text-[15px]">
            <TableHeader>
              <TableRow className="text-muted-foreground">
                {["", "Chats", "Orders", "Hearing", "Speaking", "Language model", "Estimated cost"].map((h, i) => <TableHead key={i} scope="col" className="border-b border-border px-3 py-2 font-semibold">{h}</TableHead>)}
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((r) => (
                <TableRow key={r.days}>
                  <TableHead scope="row" className="border-b border-border px-3 py-2 font-semibold text-foreground">{r.label}</TableHead>
                  <TableCell className="border-b border-border px-3 py-2 tabular-nums">{r.usage?.conversations ?? "-"}</TableCell>
                  <TableCell className="border-b border-border px-3 py-2 tabular-nums">{r.usage?.orders ?? "-"}</TableCell>
                  <TableCell className="border-b border-border px-3 py-2 tabular-nums">{r.usage ? inr(r.usage.estimate.speechIn) : "-"}</TableCell>
                  <TableCell className="border-b border-border px-3 py-2 tabular-nums">{r.usage ? inr(r.usage.estimate.speechOut) : "-"}</TableCell>
                  <TableCell className="border-b border-border px-3 py-2 tabular-nums">{r.usage ? inr(r.usage.estimate.model) : "-"}</TableCell>
                  <TableCell className="border-b border-border px-3 py-2 font-semibold tabular-nums">{r.usage ? inr(r.usage.estimate.total) : "-"}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      </Card>
    </>
  );
}
