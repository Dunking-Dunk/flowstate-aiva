import { currentConfig } from "@/core/configStore";
import { adminContext } from "@/core/adminPage";
import { isPack, readPlaces } from "@/core/packData";
import PlacesEditor from "@/modules/admin/PlacesEditor";
import { Card, Empty, PackTabs, PageHeader } from "@/modules/admin/ui";

export default async function PlacesPage({ searchParams }: { searchParams: Promise<{ pack?: string | string[] }> }) {
  const ctx = await adminContext("lists.edit");
  if (!ctx) return <Empty>The lists are shared by every shop of a kind, so only the platform admin changes them.</Empty>;
  const asked = (await searchParams).pack;
  const pack = isPack(asked) ? asked : currentConfig().config.activePack; // the store that is running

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
        title="Places and choices"
        subtitle="Where customers can go and what they can pick. This is the list the kiosk listens for, in every language it speaks."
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
