import { Alert } from "@/components/ui/alert";

/** The line a screen shows after it has tried something: green when it worked, red with the reason when it was refused. */
export default function Notice({ note }: { note: { ok: boolean; text: string } | null }) {
  if (!note) return null;
  return (
    <Alert role={note.ok ? "status" : "alert"} className={`whitespace-pre-wrap font-medium ${note.ok ? "border-transparent bg-success text-success-foreground" : "border-destructive/40 bg-destructive/10"}`}>
      {note.text}
    </Alert>
  );
}
