"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { CircleAlert, CircleCheck, FilePen, Loader2, Play, Trash2, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { NativeSelect } from "@/components/ui/native-select";
import { api } from "./client";
import Confirm from "./Confirm";
import Notice from "./Notice";
import { Badge } from "./ui";

export interface ExampleStatus {
  total: number;
  passed: number;
  failed: number;
  /** Not run on the draft as it is now. */
  unrun: number;
}

const inWords = (n: number) => (n === 1 ? "1 example" : `${n} examples`);

/** A shop's unpublished draft: what differs, how the examples go on it, a way to try it on a counter, and publish or drop it. Customers get the published settings until then. */
export default function DraftBar({ changes, counters, examples }: { changes: string[]; counters: { id: string; name: string }[]; examples?: ExampleStatus }) {
  const router = useRouter();
  const [counter, setCounter] = useState(counters[0]?.id ?? "");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const doubt = examples && (examples.failed || examples.unrun) ? [examples.failed && `${inWords(examples.failed)} failed`, examples.unrun && `${inWords(examples.unrun)} not run on this draft`].filter(Boolean).join(", ") : "";

  async function send(body: { publish: true } | { discard: true }, done: string) {
    setBusy(true);
    setNote(null);
    const r = await api("/api/admin/shop-versions", "POST", body);
    setBusy(false);
    setNote(r.ok ? { ok: true, text: done } : { ok: false, text: r.message });
    if (r.ok) router.refresh();
  }
  const publish = () => void send({ publish: true }, "Published. The next customer gets it.");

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

  const publishButton = (
    <Button type="button" disabled={busy} onClick={doubt ? undefined : publish}>
      {busy ? <Loader2 aria-hidden="true" className="animate-spin" /> : <Upload aria-hidden="true" />}
      Publish
    </Button>
  );

  return (
    <div className="mb-5">
      <Card role="status" className="border-l-4 border-l-amber-500 p-4 shadow-sm">
        <div className="flex flex-wrap items-center gap-2">
          <FilePen aria-hidden="true" className="h-5 w-5 shrink-0 text-amber-600" />
          <p className="text-[15px] font-semibold">There is a draft. Customers still get the published settings.</p>
          <Badge tone="warn">{changes.length === 1 ? "1 change" : `${changes.length} changes`}</Badge>
        </div>
        <ul className="my-3 flex flex-wrap gap-1.5">
          {changes.map((c) => <li key={c} className="rounded-md bg-muted px-2 py-1 text-sm">{c}</li>)}
        </ul>
        {examples && examples.total > 0 && (
          <p className="mb-3 flex flex-wrap items-center gap-2 text-sm">
            {doubt ? <CircleAlert aria-hidden="true" className={`h-4 w-4 shrink-0 ${examples.failed ? "text-destructive" : "text-amber-600"}`} /> : <CircleCheck aria-hidden="true" className="h-4 w-4 shrink-0 text-emerald-600" />}
            <span>{doubt || `All ${inWords(examples.total)} pass on this draft`}.</span>
            <Link href="/admin/examples" className="font-semibold underline">Open examples</Link>
          </p>
        )}
        <div className="flex flex-wrap items-center gap-2 border-t border-border pt-3">
          {counters.length > 1 && (
            <NativeSelect aria-label="Counter to try it on" value={counter} onChange={(e) => setCounter(e.target.value)} className="w-52">
              {counters.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </NativeSelect>
          )}
          <Button type="button" variant="outline" disabled={busy || !counter} onClick={() => void tryIt()}>
            <Play aria-hidden="true" /> Try it
          </Button>
          {doubt ? (
            <Confirm title="Publish this draft anyway?" detail={`${doubt}. Customers get the new settings at once.`} action="Publish anyway" onConfirm={publish}>
              {publishButton}
            </Confirm>
          ) : (
            publishButton
          )}
          <Confirm title="Drop the draft?" detail="The changes listed are removed. What customers get now stays." action="Drop it" danger onConfirm={() => void send({ discard: true }, "The draft was dropped.")}>
            <Button type="button" variant="ghost" disabled={busy}>
              <Trash2 aria-hidden="true" /> Drop the draft
            </Button>
          </Confirm>
          {!counter && <span className="text-sm text-muted-foreground">Add a counter to try it.</span>}
        </div>
      </Card>
      <div className="mt-2 empty:hidden"><Notice note={note} /></div>
    </div>
  );
}
