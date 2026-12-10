"use client";

import { Button } from "@/components/ui/button";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { api, look } from "./client";
import Notice from "./Notice";
import type { VersionView } from "./versions";

/** Published versions, newest first. The top one is what is live; any other can be put back (which publishes it again as a new version). */
export default function History({ versions, url, method }: { versions: VersionView[]; url: string; method: "POST" | "PATCH" }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);

  async function putBack(v: VersionView) {
    if (!window.confirm(`Put version ${v.version} back? The next customer gets it, and any unpublished draft here is dropped.`)) return;
    setBusy(true);
    const r = await api(url, method, { restore: v.id });
    setBusy(false);
    setNote(r.ok ? { ok: true, text: `Version ${v.version} is live again.` } : { ok: false, text: r.message });
    if (r.ok) router.refresh();
  }

  if (versions.length === 0) return <p className={look.hint}>Nothing has been published yet.</p>;
  return (
    <>
      <Notice note={note} />
      <ul className="flex flex-col">
        {versions.map((v, i) => (
          <li key={v.id} className="flex flex-wrap items-center justify-between gap-3 border-t border-border py-3 first:border-t-0">
            <span className="min-w-0 text-[15px]">
              <span className="font-semibold">Version {v.version}</span>
              {i === 0 && <span className="ml-2 rounded-full bg-info px-2 py-0.5 text-xs font-semibold text-info-foreground">live</span>}
              <span className={`block ${look.hint}`}>{v.at} · {v.by}{v.changed.length > 0 ? ` · changed: ${v.changed.join(", ")}` : ""}</span>
            </span>
            {i > 0 && <Button type="button" disabled={busy} onClick={() => void putBack(v)} variant="outline">Put back</Button>}
          </li>
        ))}
      </ul>
    </>
  );
}
