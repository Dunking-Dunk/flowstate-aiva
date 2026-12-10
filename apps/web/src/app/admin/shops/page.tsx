import { adminContext } from "@/core/adminPage";
import { fleet } from "@/core/fleet";
import { readManifests } from "@/core/packManifest";
import { shippedCatalog } from "@/core/shops";
import BulkPanel from "@/modules/admin/BulkPanel";
import ShopsConsole from "@/modules/admin/ShopsConsole";
import { bulkHistory } from "@/core/bulk";
import { Card, Empty, PageHeader } from "@/modules/admin/ui";

export default async function ShopsPage() {
  const ctx = await adminContext("shops.manage");
  if (!ctx) return <Empty>Only the platform admin sees all shops.</Empty>;
  let data;
  try {
    data = await fleet();
  } catch (err) {
    return <Empty>{(err as Error).message}</Empty>;
  }
  const kinds = readManifests().map((m) => ({ id: m.id, name: m.name }));
  const items = Object.fromEntries(
    kinds.map((k) => {
      try {
        return [k.id, shippedCatalog(k.id).items.filter((i) => i.attrs.kind !== "addon").map((i) => ({ id: i.id, label: i.label }))];
      } catch {
        return [k.id, []];
      }
    }),
  );
  const batches = await bulkHistory(10).catch(() => []);
  const tags = [...new Set(data.shops.flatMap((s) => s.tags))].sort();
  return (
    <>
      <PageHeader scope="platform" title="All shops" subtitle="Every shop at a glance. Open one to see what its manager sees, or change many at once." />
      <div className="mb-5 grid gap-3 sm:grid-cols-3">
        <Card title="Shops">
          <p className="text-3xl font-bold">{data.totals.shops}</p>
        </Card>
        <Card title="Counters online">
          <p className="text-3xl font-bold">
            {data.totals.online} <span className="text-lg font-medium text-muted-foreground">of {data.totals.kiosks}</span>
          </p>
        </Card>
        <Card title="Estimated cost, 30 days">
          <p className="text-3xl font-bold">₹{Math.round(data.totals.cost30d).toLocaleString("en-IN")}</p>
          <p className="mt-1 text-sm text-muted-foreground">{data.totals.conversations30d} {data.totals.conversations30d === 1 ? "chat" : "chats"}</p>
        </Card>
      </div>
      <ShopsConsole shops={data.shops} kinds={kinds} tags={tags} />
      <div className="mt-8">
        <BulkPanel shops={data.shops.map((s) => ({ id: s.id, name: s.name, vertical: s.vertical, tags: s.tags, status: s.status }))} kinds={kinds} tags={tags} items={items} batches={JSON.parse(JSON.stringify(batches))} />
      </div>
    </>
  );
}
