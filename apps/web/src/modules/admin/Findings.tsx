import { CircleAlert, CircleCheck, TriangleAlert } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import type { Finding } from "@/core/doctor";

const LOOK = {
  red: { title: (n: number) => (n === 1 ? "1 thing is broken" : `${n} things are broken`), icon: CircleAlert, box: "border-destructive/50 bg-destructive/10", ink: "!text-destructive" },
  amber: { title: (n: number) => (n === 1 ? "1 thing is worth a look" : `${n} things are worth a look`), icon: TriangleAlert, box: "border-amber-500/50 bg-amber-500/10", ink: "!text-amber-600" },
} as const;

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
    <div aria-label="Settings check" className="mb-5 flex flex-col gap-2">
      {(["red", "amber"] as const).map((level) => {
        const mine = findings.filter((f) => f.level === level);
        if (mine.length === 0) return null;
        const { title, icon: Icon, box, ink } = LOOK[level];
        return (
          // Read out as part of the page, not announced as an emergency each time the page is opened.
          <Alert key={level} role="group" className={box}>
            <Icon aria-hidden="true" className={`h-4 w-4 ${ink}`} />
            <AlertTitle>{title(mine.length)}</AlertTitle>
            <AlertDescription>
              <ul className={mine.length > 1 ? "list-disc pl-4" : ""}>
                {mine.map((f) => <li key={f.text}>{f.text}</li>)}
              </ul>
            </AlertDescription>
          </Alert>
        );
      })}
    </div>
  );
}
