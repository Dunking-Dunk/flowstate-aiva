import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { adminContext } from "@/core/adminPage";
import MarkPaid from "@/modules/admin/MarkPaid";
import { Badge, Empty, PageHeader, inr, when } from "@/modules/admin/ui";
import { listOrders } from "@/modules/postgres/data.mjs";
import { getPool, readOrNull } from "@/modules/postgres/pool";

export default async function OrdersPage() {
  const ctx = await adminContext("usage.read");
  if (!ctx) return <Empty>You are not allowed to see orders.</Empty>;
  const pool = getPool();
  if (!pool) return <Empty>Orders are read from the database, which is not connected.</Empty>;
  const orders = await readOrNull(() => listOrders(pool, ctx.shop, 100), "list orders");
  if (!orders) return <Empty>The database is not answering. Try again in a moment.</Empty>;
  return (
    <>
      <PageHeader scope="shop" title="Orders" subtitle="The newest 100 orders this shop's counters took, with what was in each and whether it was paid." />
      {orders.length === 0 ? (
        <Empty>No orders yet.</Empty>
      ) : (
        <div className="overflow-x-auto rounded-[18px] border border-border bg-card">
          <Table className="w-full min-w-[640px] text-[15px]">
            <TableHeader>
              <TableRow className="text-muted-foreground">
                {["When", "What", "Total", "State"].map((h) => <TableHead key={h} scope="col" className="border-b border-border px-4 py-3 font-semibold">{h}</TableHead>)}
              </TableRow>
            </TableHeader>
            <TableBody>
              {orders.map((o) => (
                <TableRow key={o.orderId}>
                  <TableCell className="border-b border-border px-4 py-3 whitespace-nowrap">{when(new Date(o.createdAt).getTime())}<span className="block font-mono text-xs text-muted-foreground">{o.orderId}</span></TableCell>
                  <TableCell className="border-b border-border px-4 py-3">{o.lines.map((l) => `${l.qty > 1 ? `${l.qty} × ` : ""}${l.label}`).join(", ") || "-"}</TableCell>
                  <TableCell className="border-b border-border px-4 py-3 tabular-nums">{inr(o.total)}</TableCell>
                  <TableCell className="border-b border-border px-4 py-3">
                    {o.payMethod === "none" ? <Badge tone="soft">Nothing to pay</Badge> : o.paidAt ? <Badge tone="blue">Paid</Badge> : <Badge tone="soft">Not paid</Badge>}
                    {o.payMethod && o.payMethod !== "none" && <span className="ml-2 text-xs text-muted-foreground">{o.payMethod === "stripe" ? "by phone" : o.payMethod === "counter" ? "at the counter" : "demo"}</span>}
                    {!o.paidAt && o.payMethod === "counter" && <div className="mt-2"><MarkPaid orderId={o.orderId} amount={inr(o.total)} /></div>}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </>
  );
}
