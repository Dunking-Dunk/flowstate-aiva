"use client";

import type { ViewModel } from "@/core/types";
import type { Strings } from "./i18n";
import { TAP, seatTap, showTap, ticketsTap } from "./taps";
import type { Tap } from "./screens";

/** A show's seat map: the time, how many, and the seats. The engine has already picked the best ones, so one tap on Next takes them. */
export function SeatScreen({ view, t, onTap }: { view: ViewModel; t: Strings; onTap: Tap }) {
  const seats = view.seats!;
  const taken = new Set(seats.taken);
  const mine = new Set(seats.mine);
  const rows = Array.from({ length: seats.rows }, (_, i) => String.fromCharCode(65 + i));
  const cols = Array.from({ length: seats.cols }, (_, i) => i + 1);
  const chip = "min-h-[52px] landscape:min-h-[44px] rounded-2xl border-[1.5px] px-5 landscape:px-3 text-lg landscape:text-base font-semibold portrait:min-h-[72px] portrait:text-2xl";
  const step = "h-14 w-14 landscape:h-11 landscape:w-11 rounded-2xl border-[1.5px] border-gray-300 bg-white text-3xl font-semibold disabled:opacity-40 portrait:h-20 portrait:w-20";
  const key = (look: string, label: string) => (
    <span className="flex items-center gap-2">
      <span className={`h-5 w-5 rounded-md portrait:h-7 portrait:w-7 ${look}`} aria-hidden="true" />
      {label}
    </span>
  );
  return (
    <div className="flex flex-col gap-5 landscape:gap-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="m-0 text-3xl font-bold portrait:text-5xl">{seats.title}</h2>
        {seats.hall && <span className="text-lg text-slate-500 portrait:text-2xl">{seats.hall}</span>}
      </div>
      {/* Times and how many share a line where there is width, to leave the height for the seats. */}
      <div className="flex flex-wrap items-center justify-between gap-3 portrait:flex-col portrait:items-start portrait:gap-5">
      <div className="flex flex-wrap gap-2.5 landscape:gap-1.5" role="group" aria-label={t.showTime}>
        {seats.shows.map((s) => (
          <button
            key={s.time}
            aria-pressed={s.selected}
            onClick={() => onTap("button", showTap(s.time))}
            className={`${chip} ${s.selected ? "border-blue-600 bg-blue-600 text-white" : "border-gray-300 bg-white"}`}
          >
            {s.label}
            {s.tomorrow && <span className="ml-2 landscape:ml-1 landscape:text-xs text-sm font-medium opacity-80 portrait:text-lg">{t.tomorrow}</span>}
          </button>
        ))}
      </div>
      <div className="flex items-center gap-4 landscape:gap-2 text-lg portrait:text-2xl">
        <span className="font-semibold">{t.tickets}</span>
        <button className={step} aria-label={t.fewer} disabled={seats.need <= 1} onClick={() => onTap("button", ticketsTap(seats.need - 1))}>−</button>
        <strong className="min-w-8 text-center text-3xl portrait:text-5xl">{seats.need}</strong>
        <button className={step} aria-label={t.more} disabled={seats.need >= seats.max} onClick={() => onTap("button", ticketsTap(seats.need + 1))}>+</button>
      </div>
      </div>

      <div className="rounded-3xl bg-white p-4 shadow-[0_10px_28px_-14px_rgba(15,23,42,0.22)] ring-1 ring-slate-900/10 landscape:p-3 portrait:p-6">
        <div className="mx-auto mb-4 landscape:mb-2 w-3/4 rounded-b-[50%] border-b-4 border-slate-300 pb-2 text-center text-sm font-semibold uppercase tracking-[0.4em] text-slate-400 portrait:text-lg">
          {t.screen}
        </div>
        <div className="flex flex-col gap-1.5 landscape:gap-1">
          {rows.map((row) => (
            <div key={row} className="flex items-center gap-1.5">
              <span className="w-5 shrink-0 text-center text-sm font-semibold text-slate-400 portrait:text-xl">{row}</span>
              {cols.map((col) => {
                const seat = `${row}${col}`;
                const look = mine.has(seat)
                  ? "bg-blue-600 text-white"
                  : taken.has(seat)
                    ? "cursor-not-allowed bg-slate-300 text-slate-400"
                    : "border-[1.5px] border-slate-300 bg-white text-slate-600 hover:border-blue-600";
                return (
                  <button
                    key={seat}
                    aria-label={seat}
                    aria-pressed={mine.has(seat)}
                    disabled={taken.has(seat)}
                    onClick={() => onTap("button", seatTap(seat))}
                    className={`h-11 landscape:h-8 min-w-0 flex-1 rounded-lg text-sm font-semibold portrait:h-14 portrait:text-lg ${look}`}
                  >
                    {col}
                  </button>
                );
              })}
            </div>
          ))}
        </div>
        <div className="mt-4 landscape:mt-2 flex justify-center gap-6 text-sm text-slate-500 portrait:text-lg">
          {key("border-[1.5px] border-slate-300 bg-white", t.seatFree)}
          {key("bg-slate-300", t.seatTaken)}
          {key("bg-blue-600", t.seatYours)}
        </div>
      </div>

      {/* Kept in view if the screen is too short for the whole map. */}
      <div className="sticky bottom-0 flex gap-3 rounded-2xl bg-white/90 py-1 backdrop-blur">
        <button onClick={() => onTap("button", TAP.back)} className="h-16 landscape:h-14 flex-1 rounded-2xl border-[1.5px] border-neutral-900 bg-white text-xl font-semibold portrait:h-24 portrait:text-3xl">
          {t.back}
        </button>
        <button
          disabled={seats.mine.length !== seats.need}
          onClick={() => onTap("button", TAP.seatsDone)}
          className="h-16 landscape:h-14 flex-[2] rounded-2xl bg-blue-600 text-xl font-semibold text-white hover:bg-blue-700 disabled:opacity-50 portrait:h-24 portrait:text-3xl"
        >
          {t.next} {seats.mine.join(", ")}
        </button>
      </div>
    </div>
  );
}
