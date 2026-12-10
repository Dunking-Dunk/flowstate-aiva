"use client";

import { useEffect } from "react";
import { toast } from "sonner";
import { CircleAlert } from "lucide-react";
import { Alert } from "@/components/ui/alert";

/** The line a screen shows after it has tried something: what worked pops up and goes by itself; a refusal stays by the form with its reason. */
export default function Notice({ note }: { note: { ok: boolean; text: string } | null }) {
  useEffect(() => {
    if (note?.ok) toast.success(note.text);
  }, [note]);
  if (!note || note.ok) return null;
  return (
    <Alert role="alert" className="flex items-start gap-3 whitespace-pre-wrap border-destructive/40 bg-destructive/10 font-medium">
      <CircleAlert aria-hidden="true" className="mt-0.5 h-5 w-5 shrink-0 text-destructive" />
      <span>{note.text}</span>
    </Alert>
  );
}
