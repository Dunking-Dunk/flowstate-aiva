import Link from "next/link";
import { notFound } from "next/navigation";
import { Badge, Card, LANGUAGE, OUTCOME_TONE, PageHeader, clock, inr, packName, quiet, span, when } from "@/modules/admin/ui";
import { groupConversations, readShopTurns, type TurnRecord } from "@/modules/analytics/conversations";
import { adminContext } from "@/core/adminPage";

const STATE_NAME: Record<string, string> = {
  IDLE: "Greeting",
  DISCOVER: "Asking",
  BROWSE: "Choosing",
  COMPARE: "Comparing",
  SEATS: "Choosing seats",
  UPSELL: "Add-on offer",
  CONFIRM: "Confirming",
  PAY: "Paying",
  BILL: "Receipt",
  END: "Done",
};

const EVENT_NOTE: Record<string, string> = {
  "slot.filled": "understood a detail",
  "slot.corrected": "the customer changed a detail",
  "recovery.options_shown": "was unsure, showed buttons",
  "handoff.requested": "staff were called",
  "order.created": "order created",
  "payment.success": "payment confirmed",
  "bill.sent": "receipt sent (simulated)",
  "cart.updated": "cart changed",
  "module.degraded": "the language model failed, rules answered",
  "session.closed:timeout": "ended: nobody spoke for a while",
  "session.closed:restart": "ended: customer started over",
  "session.closed:completed": "ended: finished",
  "session.closed:staff": "ended: staff took over",
};

function said(t: TurnRecord): string {
  if (t.kind === "system" && t.tap === "greet") return "(someone stopped at the kiosk: it said hello)";
  if (t.kind === "system") return t.tap === "idle_8s" ? "(silence: the kiosk asked if they were still there)" : "(silence: the session was cleared)";
  if (t.kind === "tap") return `Tapped ${t.tap ?? ""}`;
  return t.said || "(no words)";
}

export default async function ConversationPage({ params }: { params: Promise<{ id: string }> }) {
  const ctx = await adminContext("conversations.read");
  if (!ctx) notFound();
  const id = decodeURIComponent((await params).id);
  // Only this shop's turns are even read, so another shop's conversation id is simply not found.
  const convo = groupConversations(readShopTurns(ctx.shop)).find((c) => c.id === id);
  if (!convo) notFound();
  const last = convo.turns[convo.turns.length - 1];
  const paidLine = convo.turns.find((t) => t.events.includes("payment.success"));

  return (
    <>
      <p className="mb-3">
        <Link href="/admin/conversations" className="font-semibold underline">
          All conversations
        </Link>
      </p>
      <PageHeader scope="shop"
        title={convo.firstSaid || "Conversation"}
        subtitle={`${packName(convo.pack)} · ${LANGUAGE[convo.lang] ?? convo.lang} · ${when(convo.startedAt)} IST · lasted ${span(convo.lastAt - convo.startedAt)}`}
        actions={<Badge tone={OUTCOME_TONE[convo.outcome] ?? "soft"}>{convo.outcome}</Badge>}
      />

      <div className="grid gap-5 md:grid-cols-[1fr_320px]">
        <Card title="The conversation" note={`${convo.turns.length} turns. Times are IST.`}>
          <ol className="flex flex-col gap-5">
            {convo.turns.map((t, i) => {
              const notes = t.events.map((e) => EVENT_NOTE[e]).filter((x): x is string => Boolean(x));
              return (
                <li key={i} className="flex flex-col gap-2">
                  <div className="flex flex-col items-end gap-1">
                    <div className={`max-w-[85%] rounded-2xl rounded-br-md px-4 py-2.5 text-[16px] ${t.kind === "system" ? "bg-muted italic text-muted-foreground" : t.kind === "tap" ? "border border-border" : "bg-blue-600 text-white"}`}>
                      {said(t)}
                    </div>
                    <span className={`text-xs ${quiet}`}>
                      {clock(t.ts)} · {t.kind === "voice" ? "spoken" : t.kind === "typed" ? "typed" : t.kind === "tap" ? "tapped" : "timer"}
                      {typeof t.confidence === "number" && ` · speech confidence ${Math.round(t.confidence * 100)}%`}
                    </span>
                  </div>
                  <div className="flex flex-col items-start gap-1">
                    <div className="max-w-[85%] rounded-2xl rounded-bl-md bg-muted px-4 py-2.5 text-[16px]">{t.reply}</div>
                    <span className={`text-xs ${quiet}`}>
                      Kiosk · screen: {STATE_NAME[t.state] ?? t.state}
                      {t.banner === "staff_requested" && " · staff requested"}
                    </span>
                    {(t.cards.length > 0 || t.options.length > 0 || notes.length > 0) && (
                      <div className="flex max-w-[85%] flex-wrap gap-1.5">
                        {t.cards.map((c) => (
                          <span key={c} className="rounded-md border border-border px-2 py-0.5 text-xs">{c}</span>
                        ))}
                        {t.options.map((o) => (
                          <span key={o} className="rounded-md border border-dashed border-muted-foreground px-2 py-0.5 text-xs">button: {o}</span>
                        ))}
                        {notes.map((n) => (
                          <span key={n} className="rounded-md bg-info text-info-foreground px-2 py-0.5 text-xs text-blue-700 dark:text-blue-400">{n}</span>
                        ))}
                      </div>
                    )}
                  </div>
                </li>
              );
            })}
          </ol>
        </Card>

        <div className="flex flex-col gap-5">
          <Card title="Summary">
            <dl className="flex flex-col gap-3 text-[15px]">
              <div>
                <dt className={quiet}>Outcome</dt>
                <dd className="font-semibold">{convo.outcome}</dd>
              </div>
              <div>
                <dt className={quiet}>What the kiosk understood</dt>
                <dd className="font-semibold">{last.chips.length ? last.chips.join(" · ") : "Nothing yet"}</dd>
              </div>
              <div>
                <dt className={quiet}>Order</dt>
                <dd className="font-semibold">
                  {convo.items.length ? `${convo.items.join(", ")} (${inr(convo.total)})` : "None"}
                  {paidLine && <span className={`block text-sm font-normal ${quiet}`}>Paid at {clock(paidLine.ts)} (demo, no money moved)</span>}
                </dd>
              </div>
              <div>
                <dt className={quiet}>Unclear turns</dt>
                <dd className="font-semibold">{convo.struggles}</dd>
              </div>
              <div>
                <dt className={quiet}>Session id</dt>
                <dd className="break-all font-mono text-sm">{convo.sessionId}</dd>
              </div>
            </dl>
          </Card>
        </div>
      </div>
    </>
  );
}
