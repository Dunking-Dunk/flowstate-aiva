import type { ReactNode } from "react";
import type { AppConfig } from "@/core/config";
import type { CapabilityName, CapabilityStatus, Modes } from "@/core/modes";
import type { LlmStats } from "@/modules/llm";
import type { LangCode } from "@/core/types";
import { FUNNEL_STEPS, type Outcome, type Stats } from "./stats";

/**
 * Admin dashboard (task 2.8), in the kiosk's look: totals, drop-off, languages, what shoppers
 * asked for, where it struggled, settings and recent sessions. It only displays what stats.ts
 * computed. Read-only; the log it reads holds no phone numbers.
 */

const LANGUAGE: Record<LangCode, string> = {
  en: "English",
  hi: "Hindi",
  hinglish: "Hinglish",
  ta: "Tamil",
  thanglish: "Thanglish",
};

const PACKS = [
  { id: undefined, label: "All packs" },
  { id: "ticketing", label: "Ticketing" },
  { id: "tv-retail", label: "TV retail" },
];
const packName = (id: string) => PACKS.find((p) => p.id === id)?.label ?? id;

// The server may run in UTC; the manager is in India.
const time = new Intl.DateTimeFormat("en-IN", {
  timeZone: "Asia/Kolkata",
  day: "numeric",
  month: "short",
  hour: "numeric",
  minute: "2-digit",
});

const inr = (n: number) => `₹${n.toLocaleString("en-IN")}`;
const percent = (part: number, whole: number) => (whole ? `${Math.round((part / whole) * 100)}%` : "-");

const OUTCOME_STYLE: Record<Outcome, string> = {
  Paid: "bg-blue-600 text-white",
  "Staff called": "border border-[#111111]",
  "Timed out": "bg-[#F4F5F7]",
  "Started over": "bg-[#F4F5F7]",
  "In progress": "bg-[#EBF1FE] text-blue-700",
  Left: "bg-[#F4F5F7]",
};

const eyebrow = "text-[13px] font-semibold uppercase tracking-wider text-[#5B6270]";
const quiet = "text-[#5B6270]";
const cell = "border-b border-[#E4E6EB] py-3 pr-3";

function Card({ title, note, children }: { title: string; note?: string; children: ReactNode }) {
  return (
    <section className="min-w-0 rounded-[18px] border-[1.5px] border-[#D5D8DE] p-[22px]">
      <h2 className={eyebrow}>{title}</h2>
      {note && <p className={`mt-1 text-sm ${quiet}`}>{note}</p>}
      <div className="mt-3 overflow-x-auto">{children}</div>
    </section>
  );
}

function Tile({ label, value, note, strong }: { label: string; value: string; note: string; strong?: boolean }) {
  return (
    <div className={`rounded-[18px] p-5 ${strong ? "border-2 border-blue-600" : "border-[1.5px] border-[#D5D8DE]"}`}>
      <p className={quiet}>{label}</p>
      <p className="mt-1 text-3xl font-bold md:text-[40px] md:leading-tight">{value}</p>
      <p className={`mt-1 text-sm ${quiet}`}>{note}</p>
    </div>
  );
}

function Table({ head, rows }: { head: string[]; rows: (string | number)[][] }) {
  return (
    <table className="w-full border-collapse text-left text-[15px]">
      <thead>
        <tr>
          {head.map((h) => (
            <th key={h} scope="col" className={`${cell} font-semibold ${quiet}`}>
              {h}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={row.join("|")}>
            {row.map((value, i) => (
              <td key={i} className={`${cell} tabular-nums`}>
                {value}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function Funnel({ stats }: { stats: Stats }) {
  const top = stats.funnel[0]?.count || 1;
  const drop = stats.biggestDrop;
  return (
    <Card title="How far shoppers got">
      <ol className="flex flex-col gap-3">
        {stats.funnel.map((step) => {
          const share = Math.round((step.count / top) * 100);
          return (
            <li key={step.label} className="flex items-center gap-3" title={`${step.label}: ${step.count} (${share}%)`}>
              <span className="w-[130px] shrink-0">{step.label}</span>
              <span className="h-[26px] flex-1">
                <span className="block h-full rounded-r bg-blue-600" style={{ width: `${share}%` }} />
              </span>
              <span className="w-[84px] shrink-0 text-right tabular-nums">
                {step.count} ({share}%)
              </span>
            </li>
          );
        })}
      </ol>
      <div className="mt-4 rounded-[14px] bg-[#EBF1FE] px-[18px] py-3.5">
        <p className="text-[13px] font-semibold uppercase tracking-wider text-blue-700">Biggest drop</p>
        <p className="mt-1 text-lg font-medium">
          {drop
            ? `${drop.from} to ${drop.to}, ${drop.lost} ${drop.lost === 1 ? "shopper" : "shoppers"}.`
            : "No drop-off recorded."}
        </p>
      </div>
    </Card>
  );
}

function Languages({ stats }: { stats: Stats }) {
  const most = stats.languages[0]?.count || 1;
  return (
    <Card title="Languages">
      <ul className="flex flex-col gap-4">
        {stats.languages.map((l) => (
          <li key={l.lang}>
            <div className="flex justify-between">
              <span>{LANGUAGE[l.lang] ?? l.lang}</span>
              <strong className="tabular-nums">{l.count}</strong>
            </div>
            <div className="mt-1.5 h-2.5 rounded-r bg-blue-600" style={{ width: `${(l.count / most) * 100}%` }} />
          </li>
        ))}
      </ul>
    </Card>
  );
}

const FEATURES: [CapabilityName, string][] = [
  ["agent", "Live voice"],
  ["nlu", "Language model"],
  ["avatar", "Avatar"],
];

const STATUS: Record<CapabilityStatus, string> = {
  ok: "on",
  key_not_set: "key not set",
  disabled: "off",
  unavailable: "not available",
};

function Settings({ config, modes, modelUsage, modelProblems }: { config: AppConfig; modes?: Modes; modelUsage?: LlmStats; modelProblems: number }) {
  const rows: [string, string][] = [
    ["Active pack", packName(config.activePack)],
    ["Languages", config.languages.map((l) => LANGUAGE[l]).join(", ")],
    ["Ask again after", `${config.thresholds.repromptMs / 1000} s of silence`],
    ["Clear session after", `${config.thresholds.resetMs / 1000} s of silence`],
    ["Confirm below speech confidence", String(config.thresholds.sttConfidence)],
    ["Most questions before buttons", String(config.thresholds.maxQuestions)],
    ["Event log", config.modules["analytics.jsonl"]?.enabled === false ? "Off" : "On"],
    ...FEATURES.flatMap(([name, label]): [string, string][] => {
      const c = modes?.capabilities[name];
      return c ? [[label, `Using ${c.using} (${STATUS[c.status]})`]] : [];
    }),
    ...(modelUsage
      ? ([
          [
            "Language model use",
            `${modelUsage.calls} calls, ${modelUsage.cacheHits} answered from memory, ${modelUsage.inputTokens + modelUsage.outputTokens} tokens (since the server started)`,
          ],
          ["Language model problems", modelProblems === 0 ? "None" : `${modelProblems} turns fell back to the rules`],
        ] as [string, string][])
      : []),
  ];
  return (
    <Card
      title="Current settings"
      note="What the kiosk uses for the next customer."
    >
      <table className="w-full border-collapse text-left text-[15px]">
        <tbody>
          {rows.map(([name, value]) => (
            <tr key={name}>
              <th scope="row" className={`${cell} font-semibold ${quiet}`}>
                {name}
              </th>
              <td className={cell}>{value}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </Card>
  );
}

function Sessions({ stats }: { stats: Stats }) {
  return (
    <Card title="Recent sessions">
      <table className="w-full min-w-[560px] border-collapse text-left text-[15px]">
        <thead>
          <tr>
            {["Last activity (IST)", "Pack", "Language", "Furthest step", "Outcome"].map((h) => (
              <th key={h} scope="col" className={`${cell} font-semibold ${quiet}`}>
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {stats.recent.map((s) => (
            <tr key={`${s.id}-${s.startedAt}-${s.lastAt}`}>
              <td className={`${cell} tabular-nums`}>{time.format(s.lastAt)}</td>
              <td className={cell}>{packName(s.pack)}</td>
              <td className={cell}>{LANGUAGE[s.lang] ?? s.lang}</td>
              <td className={cell}>{FUNNEL_STEPS[s.step]}</td>
              <td className={cell}>
                <span className={`inline-block rounded-md px-2.5 py-1 text-sm font-semibold ${OUTCOME_STYLE[s.outcome]}`}>
                  {s.outcome}
                </span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </Card>
  );
}

export default function AdminDashboard({
  stats,
  config,
  modes,
  modelUsage,
  configError,
  pack,
  signedIn,
  open,
  editor,
}: {
  stats: Stats;
  config?: AppConfig;
  modes?: Modes;
  modelUsage?: LlmStats;
  configError?: string;
  pack?: string;
  /** A PIN is set and this visitor has signed in: show Sign out. */
  signedIn?: boolean;
  /** No PIN is set: anyone who can reach this page can change settings. */
  open?: boolean;
  /** The settings editor (shown only when this visitor may change settings). */
  editor?: React.ReactNode;
}) {
  return (
    <div className="min-h-full bg-white text-[#111111]">
      <header className="border-b border-[#E4E6EB]">
        <div className="mx-auto flex min-h-[72px] max-w-[1280px] flex-wrap items-center justify-between gap-3 px-6 py-2.5 md:px-10">
          <div className="flex items-center gap-3.5">
            <span className="text-[22px] font-bold tracking-wide">AIVA</span>
            <h1 className={`text-base ${quiet}`}>Store manager</h1>
            <span className="rounded-md border border-[#111111] px-2 py-1 text-xs font-semibold uppercase tracking-wider">
              {stats.hasSampleData ? "Sample data" : "Demo data"}
            </span>
          </div>
          <nav aria-label="Filter by pack" className="flex gap-1 rounded-full bg-[#F4F5F7] p-1">
            {PACKS.map((p) => (
              <a
                key={p.label}
                href={p.id ? `/admin?pack=${p.id}` : "/admin"}
                aria-current={pack === p.id ? "page" : undefined}
                className={`flex h-11 items-center rounded-full px-[18px] text-[15px] font-semibold ${
                  pack === p.id ? "bg-[#111111] text-white" : "text-[#111111]"
                }`}
              >
                {p.label}
              </a>
            ))}
          </nav>
        </div>
      </header>

      <main className="mx-auto flex max-w-[1280px] flex-col gap-5 px-6 pb-8 pt-6 md:px-10">
        <p className={quiet}>
          {stats.hasSampleData && "Includes invented sample sessions. "}
          Reload for new data.
          {signedIn && (
            <button
              type="button"
              className="ml-3 underline"
              onClick={() => void fetch("/api/admin/logout", { method: "POST" }).then(() => window.location.reload())}
            >
              Sign out
            </button>
          )}
        </p>
        {open && (
          <p role="alert" className="rounded-[14px] border border-[#111111] bg-[#F4F5F7] p-4 font-medium">
            No ADMIN_PIN is set, so anyone who can open this page can change the settings. Fine on this computer. Set ADMIN_PIN
            before sharing a link.
          </p>
        )}
        {configError && (
          <p role="alert" className="rounded-[14px] border border-[#111111] bg-[#F4F5F7] p-4 font-medium">
            Configuration problem: {configError}
          </p>
        )}

        {stats.sessions === 0 ? (
          <p className="rounded-[18px] border-[1.5px] border-[#D5D8DE] p-[22px]">
            No sessions yet. Use the kiosk, or write sample data with <code>node scripts/seed-events.mjs</code>.
          </p>
        ) : (
          <>
            <div className="grid grid-cols-2 gap-4 md:grid-cols-3">
              <Tile label="Sessions" value={String(stats.sessions)} note="shoppers who started" />
              <Tile
                label="Conversion"
                value={percent(stats.orders, stats.sessions)}
                note={`${stats.orders} orders, ${stats.paid} paid`}
                strong
              />
              <Tile label="Sales value (demo)" value={inr(stats.salesValue)} note="paid orders only, no real money" />
              <Tile
                label="No staff needed"
                value={percent(stats.noStaff, stats.sessions)}
                note={`${stats.noStaff} of ${stats.sessions} never called staff`}
              />
              <Tile
                label="Not in English"
                value={percent(stats.notEnglish, stats.sessions)}
                note={`${stats.notEnglish} used another language`}
              />
              <Tile label="Called staff" value={String(stats.handoffs)} note="button or voice" />
            </div>

            <div className="grid gap-4 md:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
              <Funnel stats={stats} />
              <Languages stats={stats} />
            </div>

            <Card title="What shoppers asked for" note="Details the kiosk understood. Their words are not stored.">
              {stats.asked.length ? (
                <div className="grid items-start gap-6 sm:grid-cols-2 lg:grid-cols-4">
                  {stats.asked.map((group) => (
                    <Table key={group.title} head={[group.title, "Asked"]} rows={group.rows.map((r) => [r.label, r.count])} />
                  ))}
                </div>
              ) : (
                <p className={quiet}>Nothing recorded yet.</p>
              )}
            </Card>
          </>
        )}

        <div className="grid gap-4 md:grid-cols-2">
          {stats.sessions > 0 && (
            <Card title="Where it struggled" note="Fix these first: add spellings or clearer questions.">
              {stats.struggled.length ? (
                <Table
                  head={["Detail", "Needed tap options", "Corrected"]}
                  rows={stats.struggled.map((s) => [s.detail, s.tapOptions, s.corrected])}
                />
              ) : (
                <p className={quiet}>No trouble recorded.</p>
              )}
            </Card>
          )}
          {config && <Settings config={config} modes={modes} modelUsage={modelUsage} modelProblems={stats.modelProblems} />}
        </div>

        {editor}

        {stats.sessions > 0 && <Sessions stats={stats} />}
      </main>
    </div>
  );
}
