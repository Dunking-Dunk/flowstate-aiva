"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { TriangleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { NativeSelect } from "@/components/ui/native-select";
import { api } from "./client";
import Notice from "./Notice";

/** A shop's unpublished draft: what differs, a way to try it on a counter, and publish or drop it. Customers get the published settings until then. */
export default function DraftBar({ changes, counters }: { changes: string[]; counters: { id: string; name: string }[] }) {
  const router = useRouter();
  const [counter, setCounter] = useState(counters[0]?.id ?? "");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);

  async function send(body: { publish: true } | { discard: true }, done: string) {
    setBusy(true);
    setNote(null);
    const r = await api("/api/admin/shop-versions", "POST", body);
    setBusy(false);
    setNote(r.ok ? { ok: true, text: done } : { ok: false, text: r.message });
    if (r.ok) router.refresh();
  }

  async function tryIt() {
    setNote(null);
    const tab = window.open("", "_blank"); // opened on the click itself, so it is not blocked as a pop-up
    const r = await api(`/api/admin/kiosks/${encodeURIComponent(counter)}/preview`, "POST", {});
    if (!r.ok) {
      tab?.close();
      return setNote({ ok: false, text: r.message });
    }
    if (tab) tab.location.href = "/";
    else window.location.href = "/";
  }

  return (
    <div className="mb-5">
      <div role="status" className="rounded-xl border-2 border-amber-500/60 bg-card p-4">
        <p className="flex items-center gap-2 text-[15px] font-semibold">
          <TriangleAlert aria-hidden="true" className="h-5 w-5 shrink-0 text-amber-600" />
          There is a draft. Customers still get the published settings.
        </p>
        <ul className="my-2 list-disc pl-6 text-sm text-muted-foreground">
          {changes.map((c) => <li key={c}>{c}</li>)}
        </ul>
        <div className="flex flex-wrap items-center gap-2">
          {counters.length > 1 && (
            <NativeSelect aria-label="Counter to try it on" value={counter} onChange={(e) => setCounter(e.target.value)} className="w-52">
              {counters.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </NativeSelect>
          )}
          <Button type="button" variant="outline" disabled={busy || !counter} onClick={() => void tryIt()}>Try it</Button>
          <Button type="button" disabled={busy} onClick={() => void send({ publish: true }, "Published. The next customer gets it.")}>Publish</Button>
          <Button type="button" variant="link" disabled={busy} onClick={() => void send({ discard: true }, "The draft was dropped.")}>Drop the draft</Button>
          {!counter && <span className="text-sm text-muted-foreground">Add a counter to try it.</span>}
        </div>
      </div>
      <div className="mt-2 empty:hidden"><Notice note={note} /></div>
    </div>
  );
}
