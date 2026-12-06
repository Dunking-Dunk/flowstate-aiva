import { currentConfig } from "@/core/configStore";
import { isPack } from "@/core/packData";
import Overview from "@/modules/admin/Overview";
import { computeStats } from "@/modules/admin/stats";
import { groupConversations, readShopTurns } from "@/modules/analytics/conversations";
import { adminContext } from "@/core/adminPage";
import { shopPacks } from "@/core/shopCatalog";
import { readRecords } from "@/modules/analytics/logger";

export default async function OverviewPage({ searchParams }: { searchParams: Promise<{ pack?: string | string[] }> }) {
  const ctx = await adminContext("conversations.read");
  if (!ctx) return null;
  const asked = (await searchParams).pack;
  const pack = isPack(asked) ? asked : undefined;

  let saving = true;
  try {
    saving = currentConfig().config.saveConversations;
  } catch {
    // the Settings page reports a broken file
  }
  const stats = computeStats(readRecords(), { pack, shop: ctx.shop });
  const recent = groupConversations(readShopTurns(ctx.shop))
    .filter((c) => !pack || c.pack === pack)
    .slice(0, 8);
  return <Overview stats={stats} pack={pack} recent={recent} savingConversations={saving} packs={ctx.shop === "demo" ? undefined : await shopPacks(ctx.shop)} />;
}
