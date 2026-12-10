"use client";

import { useId, type ReactNode } from "react";
import { Check } from "lucide-react";
import { Switch } from "@/components/ui/switch";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { cn } from "@/lib/utils";

/** The pieces the settings forms are made of, so every page reads the same way: a titled section, an on/off row, a set of chips and the bar that saves. */

export function Section({ title, note, children, className }: { title: string; note?: ReactNode; children: ReactNode; className?: string }) {
  const id = useId();
  return (
    <section role="group" aria-labelledby={id} className={cn("rounded-xl border border-border bg-card shadow-sm", className)}>
      <div className="border-b border-border px-5 py-3">
        <h2 id={id} className="text-base font-semibold tracking-tight">{title}</h2>
        {note && <p className="text-sm text-muted-foreground">{note}</p>}
      </div>
      <div className="px-5 py-4">{children}</div>
    </section>
  );
}

/** One thing that is on or off: its name and what it does on the left, the switch on the right. */
export function SwitchRow({ id, label, hint, checked, onChange, extra }: { id?: string; label: string; hint?: ReactNode; checked: boolean; onChange: (on: boolean) => void; extra?: ReactNode }) {
  const own = useId();
  const key = id ?? own;
  return (
    <div className="flex items-start justify-between gap-4 border-b border-border py-3 first:pt-0 last:border-b-0 last:pb-0">
      <div className="min-w-0">
        <span className="flex flex-wrap items-center gap-x-1">
          <label htmlFor={key} className="text-[15px] font-medium">{label}</label>
          {extra}
        </span>
        {hint && <p className="text-sm text-muted-foreground">{hint}</p>}
      </div>
      <Switch id={key} checked={checked} onCheckedChange={onChange} className="mt-0.5 shrink-0" />
    </div>
  );
}

/** Several choices as chips: a tick marks the ones that are on. */
export function Chips({ label, options, value, onChange }: { label: string; options: { value: string; label: ReactNode }[]; value: string[]; onChange: (next: string[]) => void }) {
  return (
    <ToggleGroup type="multiple" aria-label={label} value={value} onValueChange={onChange} className="flex flex-wrap justify-start gap-2">
      {options.map((o) => {
        const on = value.includes(o.value);
        return (
          <ToggleGroupItem
            key={o.value}
            value={o.value}
            variant="outline"
            className="h-10 rounded-full px-4 data-[state=on]:border-blue-600 data-[state=on]:bg-blue-600/10 data-[state=on]:text-blue-700 dark:data-[state=on]:text-blue-300"
          >
            {on && <Check aria-hidden="true" className="mr-1.5 h-4 w-4" />}
            {o.label}
          </ToggleGroupItem>
        );
      })}
    </ToggleGroup>
  );
}

/** One of a few, side by side. */
export function Choice({ label, options, value, onChange }: { label: string; options: [string, string][]; value: string; onChange: (next: string) => void }) {
  return (
    <ToggleGroup type="single" aria-label={label} value={value} onValueChange={(v) => v && onChange(v)} className="shrink-0 gap-0.5 rounded-lg bg-muted p-1">
      {options.map(([v, text]) => (
        <ToggleGroupItem key={v} value={v} className="h-8 rounded-md px-3 text-sm data-[state=on]:bg-background data-[state=on]:text-foreground data-[state=on]:shadow-sm">
          {text}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  );
}

/** The buttons that save a long form, kept at the foot of the window so they are never scrolled away. */
export function SaveBar({ children }: { children: ReactNode }) {
  return <div className="sticky bottom-0 z-10 -mx-1 flex flex-wrap items-center gap-3 rounded-t-xl border border-b-0 border-border bg-background/95 px-4 py-3 shadow-[0_-8px_20px_-16px_rgba(15,23,42,0.35)] backdrop-blur">{children}</div>;
}
