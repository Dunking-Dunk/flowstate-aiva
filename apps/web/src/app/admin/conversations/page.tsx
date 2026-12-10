import { TableCell, TableRow } from "@/components/ui/table";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import Link from "next/link";
import { CircleHelp, IndianRupee, MessagesSquare, Repeat, Search } from "lucide-react";
import { currentConfig } from "@/core/configStore";
import { isPack } from "@/core/packData";
import ClearConversations from "@/modules/admin/ClearConversations";
import { Badge, Card, Empty, LANGUAGE, OUTCOME_TONE, PackTabs, PageHeader, Table, Tile, cell, inr, packName, percent, quiet, span, when } from "@/modules/admin/ui";
import { groupConversations, readShopTurns } from "@/modules/analytics/conversations";
import { adminContext } from "@/core/adminPage";
import { shopPacks } from "@/core/shopCatalog";

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";
const OUTCOMES = ["Paid", "Finished", "Staff called", "In progress", "Timed out", "Started over", "Left"];
const SHOWN = 100;

export default async function ConversationsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const ctx = await adminContext("conversations.read");
  if (!ctx) return null;
  const sp = await searchParams;
  const pack = isPack(one(sp.pack)) ? one(sp.pack) : undefined;
  const outcome = OUTCOMES.includes(one(sp.outcome)) ? one(sp.outcome) : "";
  const lang = Object.keys(LANGUAGE).includes(one(sp.lang)) ? one(sp.lang) : "";
  const q = one(sp.q).trim().toLowerCase().slice(0, 80);

  let saving = true;
  try {
    saving = currentConfig().config.saveConversations;
  } catch {
    // reported on the Settings page
  }

  const turns = readShopTurns(ctx.shop);
  const all = groupConversations(turns);
  const list = all.filter(
    (c) =>
      (!pack || c.pack === pack) &&
      (!outcome || c.outcome === outcome) &&
      (!lang || c.lang === lang) &&
      (!q || c.turns.some((t) => `${t.said ?? ""} ${t.reply}`.toLowerCase().includes(q))),
  );
  const struggled = list.filter((c) => c.struggles > 0).length;
  const turnsAvg = list.length ? (list.reduce((n, c) => n + c.turns.length, 0) / list.length).toFixed(1) : "-";
  const paid = list.filter((c) => c.outcome === "Paid" || c.outcome === "Finished").length;

  const clearFilters = (() => {
    const p = new URLSearchParams();
    if (pack) p.set("pack", pack);
    const s = p.toString();
    return `/admin/conversations${s ? `?${s}` : ""}`;
  })();

  return (
    <>
      <PageHeader scope="shop"
        title="Conversations"
        subtitle="What shoppers said and what the kiosk answered, turn by turn. Phone numbers and emails are hidden before saving."
        actions={
          <>
            <PackTabs base="/admin/conversations" current={pack} all packs={ctx.shop === "demo" ? undefined : await shopPacks(ctx.shop)} />
            <ClearConversations count={turns.length} />
          </>
        }
      />

      {!saving && (
        <p role="status" className="mb-5 rounded-[14px] border border-foreground bg-muted p-4 font-medium">
          Saving conversations is switched off in Settings. Nothing new is recorded; older ones below are still here.
        </p>
      )}

      <div className="mb-5 grid grid-cols-2 gap-4 md:grid-cols-4">
        <Tile label="Conversations" value={String(list.length)} note={list.length === all.length ? "all saved" : `of ${all.length} saved`} icon={<MessagesSquare />} />
        <Tile label="Average turns" value={turnsAvg} note="exchanges per conversation" icon={<Repeat />} />
        <Tile label="Had trouble" value={percent(struggled, list.length)} note={`${struggled} needed buttons or a repeat`} icon={<CircleHelp />} />
        <Tile label="Ended in payment" value={percent(paid, list.length)} note={`${paid} paid`} icon={<IndianRupee />} />
      </div>

      <form method="get" action="/admin/conversations" className="mb-4 flex flex-wrap items-end gap-3">
          {pack && <input type="hidden" name="pack" value={pack} />}
          <label className="flex flex-col gap-1 text-sm font-semibold">
            Search the words
            <Input name="q" defaultValue={q} placeholder="for example: airport" className="w-56" />
          </label>
          <label className="flex flex-col gap-1 text-sm font-semibold">
            Outcome
            <NativeSelect name="outcome" defaultValue={outcome} >
              <option value="">Any</option>
              {OUTCOMES.map((o) => (
                <option key={o}>{o}</option>
              ))}
            </NativeSelect>
          </label>
          <label className="flex flex-col gap-1 text-sm font-semibold">
            Language
            <NativeSelect name="lang" defaultValue={lang} >
              <option value="">Any</option>
              {Object.entries(LANGUAGE).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </NativeSelect>
          </label>
          <Button type="submit">
            <Search aria-hidden="true" />
            Filter
          </Button>
          {(q || outcome || lang) && (
            <Link href={clearFilters} className="content-center text-[15px] font-semibold underline">
              Clear filters
            </Link>
          )}
      </form>

      {list.length === 0 ? (
        <Empty icon={<MessagesSquare />}>{all.length === 0 ? "No conversations saved yet. Use the kiosk and they appear here." : "No conversation matches these filters."}</Empty>
      ) : (
        <Card note={list.length > SHOWN ? `Showing the latest ${SHOWN} of ${list.length}.` : undefined}>
          <Table head={["Started (IST)", "Pack", "Language", "Started with", "Turns", "Order", "Outcome"]}>
            {list.slice(0, SHOWN).map((c) => (
              <TableRow key={c.id}>
                <TableCell className={`${cell} whitespace-nowrap tabular-nums`}>
                  {when(c.startedAt)}
                  <span className={`block text-sm ${quiet}`}>{span(c.lastAt - c.startedAt)}</span>
                </TableCell>
                <TableCell className={cell}>{packName(c.pack)}</TableCell>
                <TableCell className={cell}>{LANGUAGE[c.lang] ?? c.lang}</TableCell>
                <TableCell className={cell}>
                  <Link href={`/admin/conversations/${encodeURIComponent(c.id)}`} className="font-semibold underline">
                    {c.firstSaid || "(no words)"}
                  </Link>
                  {c.struggles > 0 && (
                    <span className={`block text-sm ${quiet}`}>
                      {c.struggles} unclear {c.struggles === 1 ? "turn" : "turns"}
                    </span>
                  )}
                </TableCell>
                <TableCell className={`${cell} tabular-nums`}>{c.turns.length}</TableCell>
                <TableCell className={cell}>
                  {c.items.length ? (
                    <>
                      {c.items.join(", ")}
                      <span className={`block text-sm ${quiet}`}>{inr(c.total)}</span>
                    </>
                  ) : (
                    "-"
                  )}
                </TableCell>
                <TableCell className={cell}>
                  <Badge tone={OUTCOME_TONE[c.outcome] ?? "soft"}>{c.outcome}</Badge>
                </TableCell>
              </TableRow>
            ))}
          </Table>
        </Card>
      )}
    </>
  );
}
