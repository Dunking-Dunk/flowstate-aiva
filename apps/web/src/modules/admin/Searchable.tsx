"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { Search, X } from "lucide-react";
import { Input } from "@/components/ui/input";

/**
 * A search box over a list the server has already drawn: rows (table rows, or anything marked data-row) that do not hold the typed words are hidden.
 * It searches what is on screen, so it needs no second call and cannot show anything the page did not.
 */
export default function Searchable({ label, children, aside }: { label: string; children: ReactNode; aside?: ReactNode }) {
  const [text, setText] = useState("");
  const [shown, setShown] = useState<number | null>(null);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const words = text.toLowerCase().split(/\s+/).filter(Boolean);
    let found = 0;
    box.current?.querySelectorAll<HTMLElement>("tbody tr, [data-row]").forEach((row) => {
      const hit = words.every((w) => (row.textContent ?? "").toLowerCase().includes(w));
      row.style.display = hit ? "" : "none";
      if (hit) found++;
    });
    setShown(words.length ? found : null);
  }, [text, children]);

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-3">
        <div className="relative w-full max-w-sm">
          <Search aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input type="search" aria-label={label} placeholder={label} value={text} onChange={(e) => setText(e.target.value)} className="h-10 w-full px-9 [&::-webkit-search-cancel-button]:hidden" />
          {text && (
            <button type="button" aria-label="Clear the search" onClick={() => setText("")} className="absolute right-2 top-1/2 -translate-y-1/2 rounded-md p-1 text-muted-foreground hover:text-foreground">
              <X aria-hidden="true" className="h-4 w-4" />
            </button>
          )}
        </div>
        {shown !== null && (
          <span role="status" className="text-sm text-muted-foreground">
            {shown === 0 ? "Nothing matches." : `${shown} ${shown === 1 ? "match" : "matches"}`}
          </span>
        )}
        {aside && <div className="ml-auto flex flex-wrap items-center gap-2">{aside}</div>}
      </div>
      <div ref={box}>{children}</div>
    </div>
  );
}
