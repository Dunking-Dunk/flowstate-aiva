"use client";

import { cn } from "@/lib/utils";
import { Button, buttonVariants } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { Check, Rocket } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import type { Checklist } from "@/core/onboarding";
import { api } from "./client";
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
    <section aria-label="Getting this shop ready" className="mb-6 rounded-xl border border-blue-600/50 bg-card p-5 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 text-base font-semibold">
          <Rocket aria-hidden="true" className="h-5 w-5 text-blue-600 dark:text-blue-400" />
          Getting this shop ready
        </h2>
        <p className="text-sm font-medium text-muted-foreground">{list.done} of {list.total} done</p>
      </div>
      <Progress value={(list.done / list.total) * 100} aria-label={`${list.done} of ${list.total} done`} className="mt-3 h-1.5 [&>*]:bg-blue-600" />
      <ol className="mt-4 grid gap-3 md:grid-cols-2">
        {list.steps.map((s) => (
          <li key={s.id} className={cn("flex items-start gap-3 rounded-lg border p-3", s.done ? "border-transparent bg-muted/60" : "border-border")}>
            <span aria-hidden="true" className={cn("mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full", s.done ? "bg-blue-600 text-white" : "border-2 border-border")}>
              {s.done && <Check className="h-3 w-3" strokeWidth={4} />}
            </span>
            <div className="min-w-0">
              <p className={cn("text-sm font-semibold", s.done && "text-muted-foreground line-through")}>{s.label}</p>
              {!s.done && <p className="text-sm text-muted-foreground">{s.hint}</p>}
              <div className="mt-2 flex flex-wrap items-center gap-2 empty:hidden">
                {!s.done && (
                  <Link href={s.href} className={cn(buttonVariants({ size: "sm" }), "h-8")}>
                    Go there
                  </Link>
                )}
                {s.id === "menu" && (
                  <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void toggleMenu(!s.done)} className="h-8">
                    {s.done ? "Not checked after all" : "I have checked it"}
                  </Button>
                )}
              </div>
            </div>
          </li>
        ))}
      </ol>
      <div className="mt-3 empty:hidden"><Notice note={note} /></div>
    </section>
  );
}
