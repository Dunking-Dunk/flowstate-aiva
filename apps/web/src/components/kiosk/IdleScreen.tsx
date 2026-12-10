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

/** What this shop sells, from its catalogue. Empty until it has been read, or when it cannot be. */
function useHighlights(): Highlight[] {
  const [items, setItems] = useState<Highlight[]>([]);
  useEffect(() => {
    let gone = false;
    fetch("/api/kiosk/highlights")
      .then((r) => r.json())
      .then((d: { items?: Highlight[] }) => !gone && setItems(d.items ?? []))
      .catch(() => {}); // the invitation alone is fine
    return () => {
      gone = true;
    };
  }, []);
  return items;
}

const card = "flex items-center justify-between gap-4 rounded-2xl border border-border bg-card shadow-sm";
const price = (n: number) => <span className="shrink-0 font-bold tabular-nums text-primary">₹{n.toLocaleString("en-IN")}</span>;

/** On the welcome screen of a shop with no example sentences of its own: what it sells, and a tap asks for it. */
export function OnOffer({ t, onSay }: { t: Strings; onSay: (s: string) => void }) {
  const items = useHighlights().slice(0, 4);
  if (!items.length) return null;
  return (
    <div className="flex flex-col gap-3">
      <span className="text-sm font-semibold uppercase tracking-wider text-muted-foreground portrait:text-lg">{t.askAbout}</span>
      <div className="grid grid-cols-2 gap-3">
        {items.map((i) => (
          <button
            type="button"
            key={i.label}
            onClick={() => onSay(i.label)}
            className={`${card} min-h-[64px] px-5 py-2 text-left text-lg font-medium transition hover:border-primary/60 active:scale-[0.99] portrait:min-h-[104px] portrait:text-3xl`}
          >
            <span className="min-w-0 leading-snug">{i.label}</span>
            {i.price !== null && price(i.price)}
          </button>
        ))}
      </div>
    </div>
  );
}

/** Beside the assistant while nobody is there: an invitation and what the shop sells. */
export function IdleScreen({ t, onWake }: { t: Strings; onWake: () => void }) {
  const items = useHighlights();
  const [turn, setTurn] = useState(0);

  useEffect(() => {
    const id = window.setInterval(() => setTurn((n) => n + 1), 6000);
    return () => window.clearInterval(id);
  }, []);

  return (
    <button type="button" onClick={onWake} className="flex min-h-0 w-full max-w-[780px] flex-col justify-center gap-8 text-left landscape:flex-1 portrait:max-w-none">
      <span className="flex flex-col gap-3">
        <span className="text-[56px] font-extrabold leading-[1.05] tracking-tight portrait:text-7xl">{t.idleTitle}</span>
        <span className="text-2xl text-muted-foreground portrait:text-3xl">{t.idleSub}</span>
      </span>
      {items.length > 0 && (
        <span className="flex flex-col gap-3">
          <span className="text-sm font-semibold uppercase tracking-wider text-muted-foreground portrait:text-xl">{t.askAbout}</span>
          {/* keyed, so each new set eases in */}
          <span key={turn} className="screen-in flex flex-col gap-3">
            {showing(items, turn).map((i) => (
              <span key={i.label} className={`${card} px-6 py-5 text-2xl font-semibold portrait:text-3xl`}>
                <span>{i.label}</span>
                {i.price !== null && price(i.price)}
              </span>
            ))}
          </span>
        </span>
      )}
    </button>
  );
}
