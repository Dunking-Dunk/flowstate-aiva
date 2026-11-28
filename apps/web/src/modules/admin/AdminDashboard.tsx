import type { AppConfig } from "@/core/config";
import type { LangCode } from "@/core/types";
import { FUNNEL_STEPS, type Stats } from "./stats";

/**
 * Admin dashboard (task 2.8): overview, funnel and recent sessions. It only displays what
 * stats.ts computed; read-only, and the log it reads holds no phone numbers.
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

// The server may run in UTC; the manager is in India.
const time = new Intl.DateTimeFormat("en-IN", {
  timeZone: "Asia/Kolkata",
  day: "2-digit",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
});

const card = "rounded-2xl border border-slate-200 bg-white p-5";
const heading = "text-lg font-semibold text-slate-900";
const muted = "text-sm text-slate-600";

function Tile({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div className={card}>
      <p className={muted}>{label}</p>
      <p className="mt-1 text-4xl font-semibold text-slate-900">{value}</p>
      {note && <p className="mt-1 text-sm text-slate-500">{note}</p>}
    </div>
  );
}

function Funnel({ stats }: { stats: Stats }) {
  const top = stats.funnel[0]?.count || 1;
  const drop = stats.biggestDrop;
  return (
    <section className={card}>
      <h2 className={heading}>How far shoppers got</h2>
      <ol className="mt-4 flex flex-col gap-2">
        {stats.funnel.map((step) => {
          const share = Math.round((step.count / top) * 100);
          return (
            <li key={step.label} className="flex items-center gap-3" title={`${step.label}: ${step.count} (${share}%)`}>
              <span className="w-36 shrink-0 text-sm text-slate-700">{step.label}</span>
              <span className="h-6 flex-1">
                <span className="block h-full rounded-r bg-blue-600" style={{ width: `${share}%` }} />
              </span>
              <span className="w-24 shrink-0 text-right text-sm tabular-nums text-slate-900">
                {step.count} <span className="text-slate-500">({share}%)</span>
              </span>
            </li>
          );
        })}
      </ol>
      <p className={`mt-4 ${muted}`}>
        {drop
          ? `Biggest drop: ${drop.from} to ${drop.to}, ${drop.lost} ${drop.lost === 1 ? "shopper" : "shoppers"}.`
          : "No drop-off recorded."}
      </p>
    </section>
  );
}

function Sessions({ stats }: { stats: Stats }) {
  return (
    <section className={card}>
      <h2 className={heading}>Recent sessions</h2>
      <div className="mt-3 overflow-x-auto">
        <table className="w-full min-w-[560px] border-collapse text-left text-sm">
          <thead>
            <tr className="border-b border-slate-200 text-slate-600">
              {["Last activity (IST)", "Session", "Pack", "Language", "Furthest step", "Outcome"].map((h) => (
                <th key={h} scope="col" className="py-2 pr-3 font-medium">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {stats.recent.map((s) => (
              <tr key={s.id} className="border-b border-slate-100">
                <td className="py-2 pr-3 tabular-nums">{time.format(s.lastAt)}</td>
                <td className="py-2 pr-3 font-mono text-slate-600">{s.id.slice(0, 10)}</td>
                <td className="py-2 pr-3">{s.pack}</td>
                <td className="py-2 pr-3">{LANGUAGE[s.lang] ?? s.lang}</td>
                <td className="py-2 pr-3">{FUNNEL_STEPS[s.step]}</td>
                <td className="py-2 pr-3 font-medium">{s.outcome}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

export default function AdminDashboard({
  stats,
  config,
  configError,
  pack,
}: {
  stats: Stats;
  config?: AppConfig;
  configError?: string;
  pack?: string;
}) {
  const conversion = stats.conversion === null ? "-" : `${Math.round(stats.conversion * 100)}%`;
  const modules = Object.entries(config?.modules ?? {});
  return (
    <main className="mx-auto flex max-w-5xl flex-col gap-4 p-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-bold">Store manager</h1>
        <nav aria-label="Filter by pack" className="flex gap-1 rounded-full bg-slate-100 p-1">
          {PACKS.map((p) => (
            <a
              key={p.label}
              href={p.id ? `/admin?pack=${p.id}` : "/admin"}
              aria-current={pack === p.id ? "page" : undefined}
              className={`rounded-full px-4 py-2 text-sm font-semibold ${
                pack === p.id ? "bg-slate-900 text-white" : "text-slate-900"
              }`}
            >
              {p.label}
            </a>
          ))}
        </nav>
      </header>
      <p className={muted}>
        Demo dashboard: no login, read-only. Reload the page for new data.
        {stats.hasSampleData && <strong className="font-semibold"> Includes invented sample sessions.</strong>}
      </p>
      {configError && (
        <p role="alert" className="rounded-xl border border-red-300 bg-red-50 p-4 text-sm text-red-900">
          Configuration problem: {configError}
        </p>
      )}

      {stats.sessions === 0 ? (
        <p className={card}>
          No sessions yet. Use the kiosk, or write sample data with <code>node scripts/seed-events.mjs</code>.
        </p>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
            <Tile label="Sessions" value={String(stats.sessions)} />
            <Tile label="Conversion" value={conversion} note={`${stats.orders} orders, ${stats.paid} paid`} />
            <Tile label="Called staff" value={String(stats.handoffs)} />
            <Tile label="Needed tap options" value={String(stats.neededTapOptions)} note="after unclear input" />
          </div>
          <Funnel stats={stats} />
          <section className={card}>
            <h2 className={heading}>Languages used</h2>
            <ul className="mt-3 flex flex-wrap gap-x-8 gap-y-2 text-sm">
              {stats.languages.map((l) => (
                <li key={l.lang}>
                  {LANGUAGE[l.lang] ?? l.lang} <strong className="tabular-nums">{l.count}</strong>
                </li>
              ))}
            </ul>
          </section>
          <Sessions stats={stats} />
        </>
      )}

      {config && (
        <section className={card}>
          <h2 className={heading}>Active configuration (read-only)</h2>
          <p className="mt-2 text-sm text-slate-700">
            Pack <strong>{config.activePack}</strong>, languages{" "}
            {config.languages.map((l) => LANGUAGE[l]).join(", ")}, ask again after{" "}
            {config.thresholds.repromptMs / 1000} s, reset after {config.thresholds.resetMs / 1000} s.
          </p>
          <ul className="mt-2 flex flex-wrap gap-2 text-sm">
            {modules.map(([id, m]) => (
              <li key={id} className="rounded-full border border-slate-200 px-3 py-1">
                {id}: <strong>{m.enabled === true ? "on" : m.enabled === false ? "off" : "auto"}</strong>
              </li>
            ))}
          </ul>
        </section>
      )}
    </main>
  );
}
