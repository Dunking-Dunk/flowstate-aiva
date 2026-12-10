import { redirect } from "next/navigation";
import { adminContext } from "@/core/adminPage";
import { Empty } from "@/modules/admin/ui";
import { getKiosk } from "@/modules/postgres/data.mjs";
import { getPool, readOrNull } from "@/modules/postgres/pool";

export const dynamic = "force-dynamic";

/** The old address of a counter's page: the counter now lives under its shop. */
export default async function OldCounterPage({ params }: { params: Promise<{ id: string }> }) {
  const ctx = await adminContext("kiosks.manage");
  if (!ctx) return <Empty>You are not allowed to manage counters.</Empty>;
  const pool = getPool();
  const { id } = await params;
  const kiosk = pool ? await readOrNull(() => getKiosk(pool, decodeURIComponent(id)), "read kiosk") : null;
  if (!kiosk || (ctx.actor.role === "shop_manager" && kiosk.shopId !== ctx.shop)) return <Empty>There is no such counter.</Empty>;
  redirect(`/admin/shops/${encodeURIComponent(kiosk.shopId)}/counters/${encodeURIComponent(kiosk.id)}`);
}
