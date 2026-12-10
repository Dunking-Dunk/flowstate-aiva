"use client";

import type { ViewModel } from "@/core/types";
import type { Strings } from "./i18n";
import { TAP, seatTap, showTap, ticketsTap } from "./taps";
import type { Tap } from "./screens";
import { ChevronLeft, ChevronRight, Minus, Plus, Ticket } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/** A show's seat map: the time, how many, and the seats. The engine has already picked the best ones, so one tap on Next takes them. */
export function SeatScreen({ view, t, onTap }: { view: ViewModel; t: Strings; onTap: Tap }) {
  const seats = view.seats!;
  const taken = new Set(seats.taken);
  const mine = new Set(seats.mine);
  const rows = Array.from({ length: seats.rows }, (_, i) => String.fromCharCode(65 + i));
  const cols = Array.from({ length: seats.cols }, (_, i) => i + 1);
  const aisle = Math.ceil(seats.cols / 2); // a walkway down the middle, as in a hall
  const step = "h-11 w-11 rounded-full portrait:h-16 portrait:w-16 [&_svg]:size-5 portrait:[&_svg]:size-8";
  const key = (look: string, label: string) => (
    <span className="flex items-center gap-2">
      <span className={cn("h-5 w-5 rounded-t-lg rounded-b portrait:h-7 portrait:w-7", look)} aria-hidden="true" />
      {label}
    </span>
  );
  const free = "border-2 border-border bg-card";
  return (
    <div className="flex flex-col gap-4 landscape:gap-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="m-0 flex items-center gap-3 text-3xl font-bold tracking-tight portrait:text-5xl">
          <Ticket aria-hidden="true" className="h-7 w-7 text-primary portrait:h-10 portrait:w-10" />
          {seats.title}
        </h2>
        {seats.hall && <span className="text-lg text-muted-foreground portrait:text-2xl">{seats.hall}</span>}
      </div>
      {/* Times and how many share a line where there is width, to leave the height for the seats. */}
      <div className="flex flex-wrap items-center justify-between gap-3 portrait:flex-col portrait:items-start portrait:gap-5">
        <div className="flex flex-wrap gap-1 rounded-2xl bg-muted p-1" role="group" aria-label={t.showTime}>
          {seats.shows.map((s) => (
            <button
              type="button"
              key={s.time}
              aria-pressed={s.selected}
              onClick={() => onTap("button", showTap(s.time))}
              className={cn(
                "flex min-h-[44px] flex-col items-center justify-center rounded-xl px-4 text-base font-semibold leading-tight transition portrait:min-h-[72px] portrait:px-6 portrait:text-2xl",
                s.selected ? "bg-primary text-primary-foreground shadow" : "text-foreground hover:bg-card",
              )}
            >
              {s.label}
              {s.tomorrow && <span className="text-[11px] font-medium opacity-75 portrait:text-base">{t.tomorrow}</span>}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-3 text-lg portrait:text-2xl">
          <span className="font-semibold">{t.tickets}</span>
          <Button type="button" variant="outline" size="icon" className={step} aria-label={t.fewer} disabled={seats.need <= 1} onClick={() => onTap("button", ticketsTap(seats.need - 1))}>
            <Minus aria-hidden="true" />
          </Button>
          <strong className="min-w-8 text-center text-3xl tabular-nums portrait:text-5xl">{seats.need}</strong>
          <Button type="button" variant="outline" size="icon" className={step} aria-label={t.more} disabled={seats.need >= seats.max} onClick={() => onTap("button", ticketsTap(seats.need + 1))}>
            <Plus aria-hidden="true" />
          </Button>
        </div>
      </div>

      <div className="rounded-3xl border border-border bg-card p-4 shadow-[0_12px_32px_-18px_rgba(15,23,42,0.25)] landscape:p-3 portrait:p-5">
        <div className="mx-auto mb-4 w-3/4 landscape:mb-2">
          <div aria-hidden="true" className="h-2 rounded-t-[100%] bg-gradient-to-b from-primary/50 to-primary/10" />
          <div className="pt-1 text-center text-xs font-semibold uppercase tracking-[0.4em] text-muted-foreground portrait:text-lg">{t.screen}</div>
        </div>
        <div className="flex flex-col gap-1.5 landscape:gap-1">
          {rows.map((row) => (
            <div key={row} className="flex items-center gap-1.5">
              <span className="w-5 shrink-0 text-center text-sm font-semibold text-muted-foreground portrait:text-xl">{row}</span>
              {cols.map((col) => {
                const seat = `${row}${col}`;
                const look = mine.has(seat)
                  ? "bg-primary text-primary-foreground shadow"
                  : taken.has(seat)
                    ? "cursor-not-allowed bg-slate-300 text-slate-500"
                    : "border-2 border-border bg-card text-muted-foreground hover:border-primary hover:text-primary";
                return (
                  <button
                    type="button"
                    key={seat}
                    aria-label={seat}
                    aria-pressed={mine.has(seat)}
                    disabled={taken.has(seat)}
                    onClick={() => onTap("button", seatTap(seat))}
                    className={cn("h-11 min-w-0 flex-1 rounded-t-xl rounded-b-md text-sm font-semibold transition landscape:h-8 portrait:h-12 portrait:text-lg", look, col === aisle && "mr-5 portrait:mr-8")}
                  >
                    {col}
                  </button>
                );
              })}
            </div>
          ))}
        </div>
        <div className="mt-4 flex justify-center gap-6 text-sm text-muted-foreground landscape:mt-2 portrait:text-lg">
          {key(free, t.seatFree)}
          {key("bg-slate-300", t.seatTaken)}
          {key("bg-primary", t.seatYours)}
        </div>
      </div>

      {/* Kept in view if the screen is too short for the whole map. */}
      <div className="sticky bottom-0 flex gap-3 rounded-2xl bg-background/90 py-1 backdrop-blur">
        <Button type="button" size="touch" variant="outline" onClick={() => onTap("button", TAP.back)} className="flex-1 landscape:h-14">
          <ChevronLeft aria-hidden="true" />
          {t.back}
        </Button>
        <Button type="button" size="touch" disabled={seats.mine.length !== seats.need} onClick={() => onTap("button", TAP.seatsDone)} className="flex-[2] landscape:h-14">
          {t.next} {seats.mine.join(", ")}
          <ChevronRight aria-hidden="true" />
        </Button>
      </div>
    </div>
  );
}
