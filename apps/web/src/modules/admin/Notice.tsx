/** The line a screen shows after it has tried something: green when it worked, red with the reason when it was refused. */
export default function Notice({ note }: { note: { ok: boolean; text: string } | null }) {
  if (!note) return null;
  return (
    <p role={note.ok ? "status" : "alert"} className={`whitespace-pre-wrap rounded-lg p-3 text-sm font-medium ${note.ok ? "bg-[#EAF5EC]" : "bg-[#FBEAEA]"}`}>
      {note.text}
    </p>
  );
}
