import { CircleAlert, CircleCheck, TriangleAlert } from "lucide-react";
import type { Finding } from "@/core/doctor";

/** What the settings check found, red first. Says so when there is nothing, so a clean shop is not the same as a check that did not run. */
export default function Findings({ findings }: { findings: Finding[] }) {
  if (findings.length === 0)
    return (
      <p className="mb-5 flex items-center gap-2 text-sm text-muted-foreground">
        <CircleCheck aria-hidden="true" className="h-4 w-4 shrink-0 text-emerald-600" />
        Settings check: nothing to fix.
      </p>
    );
  return (
    <ul aria-label="Settings check" className="mb-5 flex flex-col gap-2 rounded-xl border border-border bg-card p-4">
      {findings.map((f) => (
        <li key={f.text} className="flex items-start gap-2 text-[15px]">
          {f.level === "red" ? <CircleAlert aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-destructive" /> : <TriangleAlert aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />}
          <span><span className="sr-only">{f.level === "red" ? "Broken: " : "Worth a look: "}</span>{f.text}</span>
        </li>
      ))}
    </ul>
  );
}
