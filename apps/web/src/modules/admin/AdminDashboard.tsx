/**
 * PART 3 (Platform and Business): the admin module lives in this folder.
 * Planned: session count, conversion (orders/sessions), drop-off by flow state,
 * recent sessions, module switches (apply on next session). See PLAN.md section 10.
 * Data comes from the event bus / data/events.jsonl, never from the UI.
 */
export default function AdminDashboard() {
  return (
    <main className="mx-auto max-w-2xl p-6">
      <h1 className="text-2xl font-bold">Admin</h1>
      <p className="mt-2 text-slate-600">
        Placeholder. Sessions, conversion and drop-off by step appear here.
      </p>
    </main>
  );
}
