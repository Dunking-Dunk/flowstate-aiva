import { currentConfig } from "@/core/configStore";
import { adminContext } from "@/core/adminPage";
import { isPack } from "@/core/packData";
import { readShopCatalog, shopPacks } from "@/core/shopCatalog";
import CatalogEditor from "@/modules/admin/CatalogEditor";
import CatalogTools from "@/modules/admin/CatalogTools";
import { Card, Empty, PackTabs, PageHeader, PACKS, packName } from "@/modules/admin/ui";

export default async function CatalogPage({ searchParams }: { searchParams: Promise<{ pack?: string | string[] }> }) {
  const ctx = await adminContext("catalog.read");
  if (!ctx) return null;
  const own = ctx.shop === "demo" ? undefined : await shopPacks(ctx.shop);
  const asked = (await searchParams).pack;
  const pack = isPack(asked) && (!own || own.includes(asked)) ? asked : (own?.[0] ?? currentConfig().config.activePack); // the store that is running

  let content;
  let hasChoices = false; // sizes, milks, hours or combos: only then does the note about them apply
  let hasKinds = false; // items grouped by a kind (TV, mixer...)
  try {
    const { file, edited } = await readShopCatalog(ctx.shop, pack);
    hasChoices = file.items.some((i) => Object.keys(i.attrs).some((k) => k.startsWith("mod_") || k.startsWith("menu_") || k === "includes"));
    hasKinds = file.items.some((i) => typeof i.attrs.category === "string");
    const kinds = [...new Set(file.items.map((i) => String(i.attrs.kind ?? "")).filter((k) => k && k !== "addon"))];
    content = <CatalogEditor pack={pack} items={file.items} edited={edited} kinds={kinds.length ? kinds : ["fare"]} />;
  } catch (err) {
    console.error(err);
    content = <Empty>The catalog file is not valid, so it cannot be shown. See the server log, or go back to the demo list by deleting data/packs/{pack}/catalog.json.</Empty>;
  }

  return (
    <>
      <PageHeader scope="shop"
        title="What you sell"
        subtitle={`${PACKS.find((p) => p.id === pack)?.does ?? packName(pack)}. These are the only prices the kiosk will ever say. A change reaches the next customer straight away.`}
        actions={own && own.length < 2 ? undefined : <PackTabs base="/admin/catalog" current={pack} packs={own} />}
      />
      <Card className="mb-5" title="How it works">
        <ul className="list-disc space-y-1 pl-5 text-[15px]">
          <li>The kiosk reads every name and price from this list; it cannot invent one.</li>
          <li>An item marked out of stock is never offered or chosen.</li>
          <li>An add-on is offered once after a choice, and only the add-ons the pack's offer rule points at are offered. Those can be changed (name, price) but not removed.</li>
          {pack === "chennai-metro" ? (
            <li>
              A station's price is the official CMRL fare from the station this kiosk stands in (Settings), worked out from the fare table; the price saved here is the
              fare from Central. Only open stations are listed: stations still being built cannot be bought.
            </li>
          ) : pack === "ticketing" ? (
            <li>Ticket fares are the same for every station.</li>
          ) : hasChoices ? (
            <li>A size, a milk or a combo changes the price by what you set on the item; the kiosk adds it up and says the total.</li>
          ) : null}
          {hasKinds && <li>Each item belongs to a kind (its category). The customer says the kind first, and is shown only items of that kind within their budget, cheapest first.</li>}
        </ul>
      </Card>
      <div className="mb-5">
        <CatalogTools pack={pack} hasTemplate={!!own && own[0] === pack} />
      </div>
      {content}
    </>
  );
}
