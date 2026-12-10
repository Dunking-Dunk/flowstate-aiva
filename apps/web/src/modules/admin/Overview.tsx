import { TableCell, TableRow } from "@/components/ui/table";
import Link from "next/link";
import { Languages as LanguagesIcon, MessagesSquare, PhoneCall, ShoppingBag, TrendingUp, UserCheck } from "lucide-react";
import type { Conversation } from "@/modules/analytics/conversations";
import type { Stats } from "./stats";
import { Badge, Card, Empty, LANGUAGE, OUTCOME_TONE, PageHeader, PackTabs, Table, Tile, cell, inr, packName, percent, quiet, when } from "./ui";

/** The Overview page: totals, how far shoppers got, languages, what they asked for, where it struggled, latest chats. */

function Funnel({ stats }: { stats: Stats }) {
  const top = stats.funnel[0]?.count || 1;
  const drop = stats.biggestDrop;
  return (
    <Card title="How far shoppers got" className="h-full">
      <ol className="flex flex-col gap-3">
        {stats.funnel.map((step) => {
          const share = Math.round((step.count / top) * 100);
          return (
            <li key={step.label} className="flex items-center gap-3" title={`${step.label}: ${step.count} (${share}%)`}>
              <span className="w-[130px] shrink-0">{step.label}</span>
              <span className="h-3 flex-1 overflow-hidden rounded-full bg-muted">
                <span className="block h-full rounded-full bg-blue-600" style={{ width: `${share}%` }} />
              </span>
              <span className="w-[84px] shrink-0 text-right tabular-nums">
                {step.count} ({share}%)
              </span>
            </li>
          );
        })}
      </ol>
      <div className="mt-4 rounded-[14px] bg-info text-info-foreground px-[18px] py-3.5">
        <p className="text-[13px] font-semibold uppercase tracking-wider text-blue-700 dark:text-blue-400">Biggest drop</p>
        <p className="mt-1 text-lg font-medium">
          {drop ? `${drop.from} to ${drop.to}, ${drop.lost} ${drop.lost === 1 ? "shopper" : "shoppers"}.` : "No drop-off recorded."}
        </p>
      </div>
    </Card>
  );
}

function Languages({ stats }: { stats: Stats }) {
  const most = stats.languages[0]?.count || 1;
  return (
    <Card title="Languages" className="h-full">
      <ul className="flex flex-col gap-4">
        {stats.languages.map((l) => (
          <li key={l.lang}>
            <div className="flex justify-between">
              <span>{LANGUAGE[l.lang] ?? l.lang}</span>
              <strong className="tabular-nums">{l.count}</strong>
            </div>
            <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-muted">
              <div className="h-full rounded-full bg-blue-600" style={{ width: `${(l.count / most) * 100}%` }} />
            </div>
          </li>
        ))}
      </ul>
    </Card>
  );
}

export default function Overview({
  stats,
  pack,
  recent,
  savingConversations,
  packs,
}: {
  packs?: readonly string[];
  stats: Stats;
  pack?: string;
  recent: Conversation[];
  savingConversations: boolean;
}) {
  return (
    <>
      <PageHeader
        title="Overview"
        subtitle={`How the store is doing${pack ? ` (${packName(pack)} only)` : ""}. Reload for new numbers.${stats.hasSampleData ? " Includes invented sample sessions." : ""}`}
        actions={<PackTabs base="/admin" current={pack} all packs={packs} />}
      />

      {stats.sessions === 0 ? (
        <Empty icon={<MessagesSquare />}>
          No sessions yet. Use the <a href="/" target="_blank" rel="noreferrer" className="underline">kiosk</a>, or write sample data with{" "}
          <code>node scripts/seed-events.mjs</code>.
        </Empty>
      ) : (
        <div className="flex flex-col gap-5">
          <div className="grid grid-cols-2 gap-4 md:grid-cols-3">
            <Tile label="Sessions" value={String(stats.sessions)} note="shoppers who started" icon={<MessagesSquare />} />
            <Tile label="Conversion" value={percent(stats.orders, stats.sessions)} note={`${stats.orders} orders, ${stats.paid} paid`} strong icon={<TrendingUp />} />
            <Tile label="Sales value (demo)" value={inr(stats.salesValue)} note="paid orders only, no real money" icon={<ShoppingBag />} />
            <Tile label="No staff needed" value={percent(stats.noStaff, stats.sessions)} note={`${stats.noStaff} of ${stats.sessions} never called staff`} icon={<UserCheck />} />
            <Tile label="Not in English" value={percent(stats.notEnglish, stats.sessions)} note={`${stats.notEnglish} used another language`} icon={<LanguagesIcon />} />
            <Tile label="Called staff" value={String(stats.handoffs)} note="button or voice" icon={<PhoneCall />} />
          </div>

          <div className="grid gap-5 md:grid-cols-[2fr_1fr]">
            <Funnel stats={stats} />
            <Languages stats={stats} />
          </div>

          <div className="grid gap-5 md:grid-cols-2">
            <Card title="What shoppers asked for" note="Details the kiosk understood.">
              {stats.asked.length ? (
                <div className="flex flex-col gap-4">
                  {stats.asked.map((group) => (
                    <Table key={group.title} head={[group.title, "Asked"]}>
                      {group.rows.map((r) => (
                        <TableRow key={r.label}>
                          <TableCell className={cell}>{r.label}</TableCell>
                          <TableCell className={`${cell} tabular-nums`}>{r.count}</TableCell>
                        </TableRow>
                      ))}
                    </Table>
                  ))}
                </div>
              ) : (
                <p className={quiet}>Nothing recorded yet.</p>
              )}
            </Card>
            <Card title="Where it struggled" note="Fix these first: add a spelling under What the assistant understands, or ask a clearer question.">
              {stats.struggled.length ? (
                <Table head={["Detail", "Needed buttons", "Corrected"]}>
                  {stats.struggled.map((s) => (
                    <TableRow key={s.detail}>
                      <TableCell className={cell}>{s.detail}</TableCell>
                      <TableCell className={`${cell} tabular-nums`}>{s.tapOptions}</TableCell>
                      <TableCell className={`${cell} tabular-nums`}>{s.corrected}</TableCell>
                    </TableRow>
                  ))}
                </Table>
              ) : (
                <p className={quiet}>No trouble recorded.</p>
              )}
            </Card>
          </div>
        </div>
      )}

      <Card title="Latest conversations" note={savingConversations ? undefined : "Saving conversations is switched off in Settings, so no new ones appear."} className="mt-5">
        {recent.length === 0 ? (
          <p className={quiet}>No saved conversations yet.</p>
        ) : (
          <>
            <Table head={["When (IST)", "Language", "Started with", "Turns", "Outcome"]}>
              {recent.map((c) => (
                <TableRow key={c.id}>
                  <TableCell className={`${cell} whitespace-nowrap tabular-nums`}>{when(c.lastAt)}</TableCell>
                  <TableCell className={cell}>{LANGUAGE[c.lang] ?? c.lang}</TableCell>
                  <TableCell className={cell}>
                    <Link href={`/admin/conversations/${encodeURIComponent(c.id)}`} className="font-semibold underline">
                      {c.firstSaid || "(no words)"}
                    </Link>
                  </TableCell>
                  <TableCell className={`${cell} tabular-nums`}>{c.turns.length}</TableCell>
                  <TableCell className={cell}>
                    <Badge tone={OUTCOME_TONE[c.outcome] ?? "soft"}>{c.outcome}</Badge>
                  </TableCell>
                </TableRow>
              ))}
            </Table>
            <p className="mt-3">
              <Link href="/admin/conversations" className="font-semibold underline">
                See all conversations
              </Link>
            </p>
          </>
        )}
      </Card>
    </>
  );
}
