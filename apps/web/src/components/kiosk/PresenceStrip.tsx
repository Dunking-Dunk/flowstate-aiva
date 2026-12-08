"use client";

import { useEffect, useState } from "react";
import { chipsFor, type Chip } from "@/modules/vision/strip";
import type { Presence } from "@/modules/vision/usePresence";
import type { Strings } from "./i18n";

/** Under the assistant: who is in view, whose lips are moving, and (once the voice agent says) who the customer is. */
export function PresenceStrip({ presence, customerId, listening, t }: { presence: Presence; customerId: string | null; listening: boolean; t: Strings }) {
  const [chips, setChips] = useState<Chip[]>([]);
  const { subscribe } = presence;

  useEffect(() => {
    let last = "";
    return subscribe((frame) => {
      const next = chipsFor(frame.people, customerId);
      const key = JSON.stringify(next);
      if (key === last) return; // ten frames a second, redrawn only on a change
      last = key;
      setChips(next);
    });
  }, [subscribe, customerId]);

  if (presence.status !== "on" || !chips.length) return null;
  const place = { left: t.onLeft, centre: t.inMiddle, right: t.onRight };
  return (
    <div className="mt-3 flex shrink-0 flex-wrap items-center gap-2 text-sm portrait:text-lg" aria-label={t.whoIsHere}>
      <span className="font-semibold text-slate-500">{listening ? t.listening : t.whoIsHere}</span>
      {chips.map((c) => (
        <span
          key={c.id}
          className={`flex items-center gap-2 rounded-full px-3 py-1.5 font-semibold ring-1 transition ${
            c.talking ? "bg-emerald-50 text-emerald-800 ring-emerald-500" : c.customer ? "bg-blue-50 text-blue-800 ring-blue-400" : "bg-white text-slate-600 ring-slate-900/10"
          }`}
        >
          <span className={`h-2 w-2 rounded-full ${c.talking ? "animate-pulse bg-emerald-500" : c.customer ? "bg-blue-500" : "bg-slate-300"}`} aria-hidden="true" />
          {/* alone, there is only "you" to point at */}
          {chips.length === 1 ? t.you : place[c.side]}
          {c.customer && ` · ${t.theCustomer}`}
          {c.talking && ` · ${t.speakingNow}`}
        </span>
      ))}
    </div>
  );
}
