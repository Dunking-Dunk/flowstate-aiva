import { Banknote, Clock, Receipt } from "lucide-react";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { adminContext } from "@/core/adminPage";
import MarkPaid from "@/modules/admin/MarkPaid";
import Searchable from "@/modules/admin/Searchable";
import { Badge, Empty, PageHeader, Tile, inr, when } from "@/modules/admin/ui";
import { listOrders } from "@/modules/postgres/data.mjs";
import { getPool, readOrNull } from "@/modules/postgres/pool";

export default async function OrdersPage() {
  const ctx = await adminContext("usage.read");
  if (!ctx) return <Empty>You are not allowed to see orders.</Empty>;
  const pool = getPool();
  if (!pool) return <Empty>Orders are read from the database, which is not connected.</Empty>;
  const orders = await readOrNull(() => listOrders(pool, ctx.shop, 100), "list orders");
  if (!orders) return <Empty>The database is not answering. Try again in a moment.</Empty>;
  const paid = orders.filter((o) => o.paidAt);
  const waiting = orders.filter((o) => !o.paidAt && o.payMethod !== "none");
  return (
    <>
      <PageHeader scope="shop" title="Orders" subtitle="The newest 100 orders this shop's counters took, with what was in each and whether it was paid." />
      {orders.length === 0 ? (
        <Empty icon={<Receipt />}>No orders yet. They appear here as soon as a customer confirms one at a counter.</Empty>
      ) : (
        <div className="flex flex-col gap-5">
        <div className="grid grid-cols-2 gap-4 md:grid-cols-3">
          <Tile label="Orders" value={String(orders.length)} note="in this list" icon={<Receipt />} />
          <Tile label="Paid" value={inr(paid.reduce((n, o) => n + o.total, 0))} note={`${paid.length} ${paid.length === 1 ? "order" : "orders"}`} icon={<Banknote />} />
          <Tile label="Not paid yet" value={inr(waiting.reduce((n, o) => n + o.total, 0))} note={`${waiting.length} ${waiting.length === 1 ? "order" : "orders"}`} icon={<Clock />} />
        </div>
        <Searchable label="Search orders">
        <div className="overflow-x-auto rounded-xl border border-border bg-card">
          <Table className="w-full min-w-[640px] text-[15px]">
            <TableHeader>
              <TableRow className="text-muted-foreground">
                {["When", "What", ...(orders.some((o) => o.contact) ? ["Customer"] : []), "Total", "State"].map((h) => <TableHead key={h} scope="col" className="border-b border-border px-4 py-3 font-semibold">{h}</TableHead>)}
              </TableRow>
            </TableHeader>
            <TableBody>
              {orders.map((o) => (
                <TableRow key={o.orderId}>
                  <TableCell className="border-b border-border px-4 py-3 whitespace-nowrap">{when(new Date(o.createdAt).getTime())}<span className="block font-mono text-xs text-muted-foreground">{o.orderId}</span></TableCell>
                  <TableCell className="border-b border-border px-4 py-3">{o.lines.map((l) => `${l.qty > 1 ? `${l.qty} × ` : ""}${l.label}`).join(", ") || "-"}</TableCell>
                  {orders.some((x) => x.contact) && (
                    <TableCell className="border-b border-border px-4 py-3">{o.contact ? <>{o.contact.name}<span className="block text-xs tabular-nums text-muted-foreground">{o.contact.phone}</span></> : "-"}</TableCell>
                  )}
                  <TableCell className="border-b border-border px-4 py-3 tabular-nums">{inr(o.total)}</TableCell>
                  <TableCell className="border-b border-border px-4 py-3">
                    {o.payMethod === "none" ? <Badge tone="soft">Nothing to pay</Badge> : o.paidAt ? <Badge tone="good">Paid</Badge> : <Badge tone="warn">Not paid</Badge>}
                    {o.payMethod && o.payMethod !== "none" && <span className="ml-2 text-xs text-muted-foreground">{o.payMethod === "stripe" ? "by phone" : o.payMethod === "counter" ? "at the counter" : "demo"}</span>}
                    {!o.paidAt && o.payMethod === "counter" && <div className="mt-2"><MarkPaid orderId={o.orderId} amount={inr(o.total)} /></div>}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
        </Searchable>
        </div>
      )}
    </>
  );
}
