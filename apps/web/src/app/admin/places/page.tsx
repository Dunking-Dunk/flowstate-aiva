import { currentConfig } from "@/core/configStore";
import { adminContext } from "@/core/adminPage";
import { isPack, readPlaces } from "@/core/packData";
import PlacesEditor from "@/modules/admin/PlacesEditor";
import { Card, Empty, PackTabs, PageHeader, packName } from "@/modules/admin/ui";
import { listShops } from "@/modules/postgres/data.mjs";
import { getPool, readOrNull } from "@/modules/postgres/pool";

export default async function PlacesPage({ searchParams }: { searchParams: Promise<{ pack?: string | string[] }> }) {
  const ctx = await adminContext("lists.edit");
  if (!ctx) return <Empty>The lists are shared by every shop of a kind, so only the platform admin changes them.</Empty>;
  const asked = (await searchParams).pack;
  const pack = isPack(asked) ? asked : currentConfig().config.activePack; // the store that is running

  // These lists belong to the kind of shop, not to one shop: say how many shops a change here reaches.
  const pool = getPool();
  const shops = pool ? ((await readOrNull(() => listShops(pool), "list shops")) ?? []).filter((x) => x.vertical === pack && x.id !== "demo").length : 0;
  const reach = shops === 0 ? `No ${packName(pack)} shop uses these yet` : `Used by ${shops} ${packName(pack)} shop${shops === 1 ? "" : "s"}: a change reaches all of them`;

  let content;
  try {
    const { groups, edited } = readPlaces(pack);
    content = <PlacesEditor pack={pack} groups={groups} edited={edited} />;
  } catch (err) {
    console.error(err);
    content = <Empty>The places file is not valid, so it cannot be shown. See the server log, or go back to the demo lists by deleting data/packs/{pack}/slots.json.</Empty>;
  }

  return (
    <>
      <PageHeader
        title="What the assistant understands"
        scope="shared"
        scopeDetail={reach}
        subtitle="The places, sizes and choices the kiosk listens for, in every language it speaks. One list for the whole kind of shop: a shop cannot have its own yet."
        actions={<PackTabs base="/admin/places" current={pack} />}
      />
      <Card className="mb-5" title="How it works">
        <ul className="list-disc space-y-1 pl-5 text-[15px]">
          <li>Add a station here and the kiosk understands it by voice and by typing, from the next customer.</li>
          <li>Under “Also understood as” put every spelling and nickname people use. This is the fix for names the kiosk keeps mishearing (see Overview: Where it struggled).</li>
          <li>The Hindi and Tamil names are what the screen shows in those languages. Leave them empty to show the English name.</li>
          <li>The last one in a list cannot be removed.</li>
        </ul>
      </Card>
      {content}
    </>
  );
}
