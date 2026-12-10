"use client";

import { cn } from "@/lib/utils";
import { buttonVariants } from "@/components/ui/button";
import { Button } from "@/components/ui/button";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import type { Checklist } from "@/core/onboarding";
import { api, look } from "./client";
import Notice from "./Notice";

/** What a new shop still has to do before it serves customers. Three steps tick themselves from what happens; "look over the menu" is ticked by a person. */
export default function OnboardingChecklist({ list }: { list: Checklist }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);

  async function toggleMenu(value: boolean) {
    setBusy(true);
    const r = await api("/api/admin/onboarding", "POST", { flag: "menuReviewed", value });
    setBusy(false);
    if (!r.ok) setNote({ ok: false, text: r.message });
    router.refresh();
  }

  return (
    <section aria-label="Getting this shop ready" className="mb-6 rounded-[18px] border-2 border-blue-600 bg-card p-5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-lg font-bold">Getting this shop ready</h2>
        <p className="text-[15px] font-semibold text-muted-foreground">{list.done} of {list.total} done</p>
      </div>
      <div className="mt-2 h-2 rounded-full bg-border" role="progressbar" aria-valuenow={list.done} aria-valuemin={0} aria-valuemax={list.total}>
        <div className="h-2 rounded-full bg-blue-600" style={{ width: `${(list.done / list.total) * 100}%` }} />
      </div>
      <ol className="mt-4 flex flex-col gap-3">
        {list.steps.map((s) => (
          <li key={s.id} className="flex items-start gap-3">
            <span aria-hidden className={`mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-sm font-bold ${s.done ? "bg-blue-600 text-white" : "border border-border"}`}>{s.done ? "✓" : ""}</span>
            <div className="min-w-0">
              <p className={`text-[15px] font-semibold ${s.done ? "text-muted-foreground line-through" : ""}`}>{s.label}</p>
              {!s.done && <p className="text-sm text-muted-foreground">{s.hint}</p>}
              <div className="mt-1 flex flex-wrap items-center gap-3">
                {!s.done && <Link href={s.href} className={cn(buttonVariants({ variant: "link" }), "h-auto p-0")}>Go there</Link>}
                {s.id === "menu" && (
                  <Button type="button" disabled={busy} onClick={() => void toggleMenu(!s.done)} variant="link" className="h-auto p-0">
                    {s.done ? "Not checked after all" : "I have checked it"}
                  </Button>
                )}
              </div>
            </div>
          </li>
        ))}
      </ol>
      <div className="mt-3"><Notice note={note} /></div>
    </section>
  );
}
