"use client";

import { useState } from "react";
import { Search } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import type { From, LiveRow } from "@/core/liveSettings";
import { Badge, Empty } from "./ui";

const SOURCE: Record<From, { tone: "blue" | "dark" | "warn" | "plain" | "soft"; means: string }> = {
  "This counter": { tone: "blue", means: "Set on this counter only." },
  Shop: { tone: "dark", means: "Set for the whole shop." },
  "Selling style": { tone: "warn", means: "Comes with the way of selling chosen for this counter." },
  "Counter type": { tone: "plain", means: "The default of this type of counter." },
  Standard: { tone: "soft", means: "The platform's standard. Nothing here changes it." },
};
/** Chosen by someone, not merely the default. */
const chosen = (row: LiveRow) => row.from === "This counter" || row.from === "Shop" || row.from === "Selling style";

/** Every value one counter runs on, by group, with where each came from. Read-only. */
export default function LiveSettingsTable({ rows }: { rows: LiveRow[] }) {
  const [only, setOnly] = useState(false);
  const [find, setFind] = useState("");
  const [tab, setTab] = useState("All");
  const wanted = find.trim().toLowerCase();
  const shown = rows.filter((r) => (!only || chosen(r)) && (!wanted || `${r.label} ${r.value}`.toLowerCase().includes(wanted)));
  const groups = [...new Set(rows.map((r) => r.group))];

  return (
    <TooltipProvider delayDuration={150}>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="relative w-full max-w-xs">
          <Search aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input type="search" aria-label="Find a setting" placeholder="Find a setting" className="pl-9" value={find} onChange={(e) => setFind(e.target.value)} />
        </div>
        <label className="flex items-center gap-2 text-sm font-medium">
          <Switch checked={only} onCheckedChange={setOnly} />
          Only what was chosen ({rows.filter(chosen).length})
        </label>
      </div>
      <Tabs value={tab} onValueChange={setTab}>
        <TabsList className="h-auto max-w-full flex-wrap justify-start">
          {["All", ...groups].map((g) => <TabsTrigger key={g} value={g}>{g}</TabsTrigger>)}
        </TabsList>
        {["All", ...groups].map((g) => {
          const mine = shown.filter((r) => g === "All" || r.group === g);
          return (
            <TabsContent key={g} value={g}>
              {mine.length === 0 ? (
                <Empty>Nothing here{only ? " was chosen: it all runs on the defaults" : " matches"}.</Empty>
              ) : (
                <div className="overflow-x-auto rounded-xl border border-border bg-card">
                  <Table className="w-full min-w-[560px] text-[15px]">
                    <TableHeader>
                      <TableRow className="text-muted-foreground hover:bg-transparent">
                        <TableHead scope="col" className="w-[34%] border-b border-border px-4 py-3 font-semibold">Setting</TableHead>
                        <TableHead scope="col" className="border-b border-border px-4 py-3 font-semibold">Value</TableHead>
                        <TableHead scope="col" className="w-40 border-b border-border px-4 py-3 font-semibold">Set by</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {mine.map((r) => (
                        <TableRow key={`${r.group}-${r.label}`}>
                          <TableCell className="border-b border-border px-4 py-2.5">
                            {r.label}
                            {g === "All" && <span className="block text-xs text-muted-foreground">{r.group}</span>}
                          </TableCell>
                          <TableCell className={`border-b border-border px-4 py-2.5 break-words ${chosen(r) ? "font-semibold" : ""}`}>{r.value}</TableCell>
                          <TableCell className="border-b border-border px-4 py-2.5">
                            <Tooltip>
                              <TooltipTrigger asChild>
                                <button type="button" className="rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                                  <Badge tone={SOURCE[r.from].tone}>{r.from}</Badge>
                                </button>
                              </TooltipTrigger>
                              <TooltipContent>{SOURCE[r.from].means}</TooltipContent>
                            </Tooltip>
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              )}
            </TabsContent>
          );
        })}
      </Tabs>
    </TooltipProvider>
  );
}
