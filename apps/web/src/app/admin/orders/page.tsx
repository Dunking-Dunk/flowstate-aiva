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
        <div className="overflow-x-auto rounded-[18px] border-[1.5px] border-[#D5D8DE] bg-white">
          <table className="w-full min-w-[640px] border-collapse text-left text-[15px]">
            <thead>
              <tr className="text-[#5B6270]">
                {["When", "What", "Total", "State"].map((h) => <th key={h} scope="col" className="border-b border-[#E4E6EB] px-4 py-3 font-semibold">{h}</th>)}
              </tr>
            </thead>
            <tbody>
              {orders.map((o) => (
                <tr key={o.orderId}>
                  <td className="border-b border-[#E4E6EB] px-4 py-3 whitespace-nowrap">{when(new Date(o.createdAt).getTime())}<span className="block font-mono text-xs text-[#5B6270]">{o.orderId}</span></td>
                  <td className="border-b border-[#E4E6EB] px-4 py-3">{o.lines.map((l) => `${l.qty > 1 ? `${l.qty} × ` : ""}${l.label}`).join(", ") || "-"}</td>
                  <td className="border-b border-[#E4E6EB] px-4 py-3 tabular-nums">{inr(o.total)}</td>
                  <td className="border-b border-[#E4E6EB] px-4 py-3">
                    {o.payMethod === "none" ? <Badge tone="soft">Nothing to pay</Badge> : o.paidAt ? <Badge tone="blue">Paid</Badge> : <Badge tone="soft">Not paid</Badge>}
                    {o.payMethod && o.payMethod !== "none" && <span className="ml-2 text-xs text-[#5B6270]">{o.payMethod === "stripe" ? "by phone" : o.payMethod === "counter" ? "at the counter" : "demo"}</span>}
                    {!o.paidAt && o.payMethod === "counter" && <div className="mt-2"><MarkPaid orderId={o.orderId} amount={inr(o.total)} /></div>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
