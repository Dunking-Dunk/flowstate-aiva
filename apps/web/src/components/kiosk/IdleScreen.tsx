"use client";

import { useEffect, useState } from "react";
import { showing, type Highlight } from "@/core/highlights";
import type { Strings } from "./i18n";

/** True once the screen has had nothing to do for `afterMs`. A touch or a key starts the wait again. */
export function useAttract(active: boolean, afterMs: number): [boolean, () => void] {
  const [idle, setIdle] = useState(false);
  const [poke, setPoke] = useState(0);
  useEffect(() => {
    setIdle(false);
    if (!active) return;
    let id = window.setTimeout(() => setIdle(true), afterMs);
    const touched = () => {
      window.clearTimeout(id);
      setIdle(false);
      id = window.setTimeout(() => setIdle(true), afterMs);
    };
    window.addEventListener("pointerdown", touched);
    window.addEventListener("keydown", touched);
    return () => {
      window.clearTimeout(id);
      window.removeEventListener("pointerdown", touched);
      window.removeEventListener("keydown", touched);
    };
  }, [active, afterMs, poke]);
  return [active && idle, () => setPoke((n) => n + 1)];
}

/** Beside the assistant while nobody is there: an invitation and what the shop sells. */
export function IdleScreen({ t, onWake }: { t: Strings; onWake: () => void }) {
  const [items, setItems] = useState<Highlight[]>([]);
  const [turn, setTurn] = useState(0);

  useEffect(() => {
    let gone = false;
    fetch("/api/kiosk/highlights")
      .then((r) => r.json())
      .then((d: { items?: Highlight[] }) => !gone && setItems(d.items ?? []))
      .catch(() => {}); // the invitation alone is fine
    const id = window.setInterval(() => setTurn((n) => n + 1), 6000);
    return () => {
      gone = true;
      window.clearInterval(id);
    };
  }, []);

  return (
    <button type="button" onClick={onWake} className="flex min-h-0 w-full max-w-[780px] flex-col justify-center gap-8 text-left landscape:flex-1 portrait:max-w-none">
      <span className="flex flex-col gap-3">
        <span className="text-[56px] font-extrabold leading-[1.05] tracking-tight portrait:text-7xl">{t.idleTitle}</span>
        <span className="text-2xl text-slate-500 portrait:text-3xl">{t.idleSub}</span>
      </span>
      {items.length > 0 && (
        <span className="flex flex-col gap-3">
          <span className="text-sm font-semibold uppercase tracking-wider text-slate-500 portrait:text-xl">{t.askAbout}</span>
          {/* keyed, so each new set eases in */}
          <span key={turn} className="screen-in flex flex-col gap-3">
            {showing(items, turn).map((i) => (
              <span key={i.label} className="flex items-center justify-between rounded-2xl bg-white px-6 py-5 text-2xl font-semibold shadow-sm ring-1 ring-slate-900/10 portrait:text-3xl">
                <span>{i.label}</span>
                {i.price !== null && <span className="text-blue-700">₹{i.price.toLocaleString("en-IN")}</span>}
              </span>
            ))}
          </span>
        </span>
      )}
    </button>
  );
}
