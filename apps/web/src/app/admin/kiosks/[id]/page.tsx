import { redirect } from "next/navigation";
import { Empty } from "@/modules/admin/ui";
import { getKiosk } from "@/modules/postgres/data.mjs";
import { getPool, readOrNull } from "@/modules/postgres/pool";

export const dynamic = "force-dynamic";

/** The old address of a counter's page: the counter now lives under its shop. */
export default async function OldCounterPage({ params }: { params: Promise<{ id: string }> }) {
  const pool = getPool();
  const { id } = await params;
  const kiosk = pool ? await readOrNull(() => getKiosk(pool, decodeURIComponent(id)), "read kiosk") : null;
  if (!kiosk) return <Empty>There is no such counter.</Empty>;
  redirect(`/admin/shops/${encodeURIComponent(kiosk.shopId)}/counters/${encodeURIComponent(kiosk.id)}`);
}
