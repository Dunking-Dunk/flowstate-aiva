import { currentConfig } from "@/core/configStore";
import { isPack } from "@/core/packData";
import Overview from "@/modules/admin/Overview";
import { computeStats } from "@/modules/admin/stats";
import { groupConversations, readShopTurns } from "@/modules/analytics/conversations";
import { adminContext } from "@/core/adminPage";
import { shopPacks } from "@/core/shopCatalog";
import { readRecords } from "@/modules/analytics/logger";
import { checklist } from "@/core/onboarding";
import OnboardingChecklist from "@/modules/admin/OnboardingChecklist";
import { ShopHealth } from "@/modules/admin/ShopChanges";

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
  // A shop that is not ready yet shows what is left, above the numbers (the demo shop has no checklist).
  const ready = ctx.shop === "demo" ? null : await checklist(ctx.shop).catch(() => null);
  return (
    <>
      {ready && !ready.complete && <OnboardingChecklist list={ready} />}
      {ctx.actor.role === "platform_admin" && ctx.shop !== "demo" && <ShopHealth shopId={ctx.shop} />}
      <Overview stats={stats} pack={pack} recent={recent} savingConversations={saving} packs={ctx.shop === "demo" ? undefined : await shopPacks(ctx.shop)} />
    </>
  );
}
