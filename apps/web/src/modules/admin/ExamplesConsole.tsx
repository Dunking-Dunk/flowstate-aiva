"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Check, CircleDashed, Loader2, Play, Plus, RotateCcw, Trash2, X } from "lucide-react";
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Progress } from "@/components/ui/progress";
import { EXPECT, EXPECT_KINDS, ExamplesSchema, MAX_EXAMPLES, MAX_TURNS, type Example, type ExampleResult, type ExpectKind } from "@/core/examples";
import type { LangCode } from "@/core/types";
import { api, look } from "./client";
import Confirm from "./Confirm";
import Notice from "./Notice";
import { Badge, Empty, LANGUAGE } from "./ui";

type State = "passed" | "failed" | "old" | "new";
const STATE: Record<State, { label: string; tone: "good" | "bad" | "soft" | "warn" }> = {
  passed: { label: "Passed", tone: "good" },
  failed: { label: "Failed", tone: "bad" },
  old: { label: "Run again", tone: "warn" },
  new: { label: "Not run", tone: "soft" },
};

interface Props {
  initial: Example[];
  /** False while these are the starters of the counter types, not yet saved for this shop. */
  own: boolean;
  results: Record<string, ExampleResult>;
  /** Ids whose last run was on other settings than the ones in force (or in the draft) now. */
  stale: string[];
  kinds: { id: string; name: string }[];
  langs: LangCode[];
}

/** A shop's example conversations: what the customer says, what must be true, and how the last run went. */
export default function ExamplesConsole({ initial, own, results: before, stale: staleBefore, kinds, langs }: Props) {
  const router = useRouter();
  const [list, setList] = useState(initial);
  const [saved, setSaved] = useState(() => JSON.stringify(initial));
  const [results, setResults] = useState(before);
  const [stale, setStale] = useState(() => new Set(staleBefore));
  const [open, setOpen] = useState<string[]>([]);
  const [running, setRunning] = useState<{ done: number; of: number; id: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);

  const dirty = JSON.stringify(list) !== saved;
  const stateOf = (id: string): State => (!results[id] ? "new" : stale.has(id) ? "old" : results[id].ok ? "passed" : "failed");
  const count = (state: State) => list.filter((e) => stateOf(e.id) === state).length;
  const locked = busy || !!running;

  const change = (id: string, patch: Partial<Example>) => {
    setList((all) => all.map((e) => (e.id === id ? { ...e, ...patch } : e)));
    setStale((s) => new Set(s).add(id));
  };

  async function save(examples: Example[] | null): Promise<boolean> {
    if (examples) {
      const parsed = ExamplesSchema.safeParse(examples);
      if (!parsed.success) {
        const issue = parsed.error.issues[0];
        const at = typeof issue.path[0] === "number" ? issue.path[0] : undefined;
        if (at !== undefined) setOpen((o) => [...new Set([...o, examples[at].id])]);
        setNote({ ok: false, text: at === undefined ? issue.message : `Example ${at + 1}: ${issue.message}` });
        return false;
      }
    }
    setBusy(true);
    setNote(null);
    const r = await api("/api/admin/examples", "POST", { examples });
    setBusy(false);
    if (!r.ok) setNote({ ok: false, text: r.message });
    else if (examples) setSaved(JSON.stringify(examples));
    return r.ok;
  }

  async function run(ids: string[]) {
    // What is run is what is saved, so unsaved boxes are saved first.
    if (dirty && !(await save(list))) return;
    setNote(null);
    let failed = 0;
    for (const [i, id] of ids.entries()) {
      setRunning({ done: i, of: ids.length, id });
      const r = await api<{ result: ExampleResult }>("/api/admin/examples", "POST", { run: id });
      if (!r.ok) {
        setRunning(null);
        return setNote({ ok: false, text: r.message });
      }
      setResults((all) => ({ ...all, [id]: r.data.result }));
      setStale((s) => new Set([...s].filter((x) => x !== id)));
      if (!r.data.result.ok) {
        failed++;
        setOpen((o) => [...new Set([...o, id])]);
      }
    }
    setRunning(null);
    setNote(failed ? { ok: false, text: `${failed} of ${ids.length} failed. Each is open below with what was said.` } : { ok: true, text: ids.length === 1 ? "It passed." : `All ${ids.length} passed.` });
    router.refresh();
  }

  function add() {
    const id = `ex-${Math.random().toString(36).slice(2, 8)}`;
    setList([...list, { id, says: [""], lang: langs[0] ?? "en", pack: kinds[0]?.id ?? "", expect: [{ kind: "shows", count: 1 }] }]);
    setOpen([...open, id]);
  }

  async function startOver() {
    if (!(await save(null))) return;
    window.location.reload();
  }

  const passed = count("passed");
  return (
    <div className="pb-4">
      <Card className="mb-5 p-5 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="min-w-0" role="status">
            <p className="text-2xl font-bold tabular-nums">
              {passed} <span className="text-base font-medium text-muted-foreground">of {list.length} pass</span>
            </p>
            <p className="mt-0.5 flex flex-wrap gap-x-3 text-sm text-muted-foreground">
              {count("failed") > 0 && <span className="font-medium text-destructive">{count("failed")} failed</span>}
              {count("old") > 0 && <span>{count("old")} to run again</span>}
              {count("new") > 0 && <span>{count("new")} not run yet</span>}
              {!own && <span>Starter examples of your counter types</span>}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" disabled={locked || list.length >= MAX_EXAMPLES} onClick={add}>
              <Plus aria-hidden="true" /> Add example
            </Button>
            <Button type="button" disabled={locked || list.length === 0} onClick={() => void run(list.map((e) => e.id))}>
              {running ? <Loader2 aria-hidden="true" className="animate-spin" /> : <Play aria-hidden="true" />}
              {running ? `Running ${running.done + 1} of ${running.of}` : "Run all"}
            </Button>
          </div>
        </div>
        <Progress
          className="mt-4"
          aria-label="Examples passing"
          value={running ? (running.done / running.of) * 100 : list.length ? (passed / list.length) * 100 : 0}
        />
      </Card>

      <div className="mb-4 empty:hidden"><Notice note={note} /></div>

      {list.length === 0 ? (
        <Empty>No examples yet. Add what your customers often say, and what must happen.</Empty>
      ) : (
        <Accordion type="multiple" value={open} onValueChange={setOpen} className="flex flex-col gap-3">
          {list.map((e, n) => {
            const state = stateOf(e.id);
            const result = results[e.id];
            return (
              <AccordionItem key={e.id} value={e.id} className="rounded-xl border border-border bg-card px-4 shadow-sm">
                <AccordionTrigger>
                  <span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1">
                    {running?.id === e.id ? <Loader2 aria-label="Running" className="h-4 w-4 animate-spin" /> : <Badge tone={STATE[state].tone}>{STATE[state].label}</Badge>}
                    <span className="min-w-0 truncate text-[15px]">{e.says[0] ? `“${e.says[0]}”` : `Example ${n + 1}`}</span>
                    <span className="text-xs font-normal text-muted-foreground">
                      {[kinds.length > 1 && kinds.find((k) => k.id === e.pack)?.name, e.says.length > 1 && `${e.says.length} turns`].filter(Boolean).join(" · ")}
                    </span>
                  </span>
                </AccordionTrigger>
                <AccordionContent>
                  <div className="grid gap-6 border-t border-border pt-4 lg:grid-cols-2">
                    <div className="min-w-0">
                      <p className={look.label}>The customer says</p>
                      {e.says.map((line, i) => (
                        <div key={i} className="mb-2 flex items-center gap-2">
                          <span aria-hidden="true" className="w-4 shrink-0 text-right text-xs text-muted-foreground">{i + 1}</span>
                          <Input className="min-w-0 flex-1" aria-label={`Turn ${i + 1}`} maxLength={200} value={line} disabled={locked} placeholder="Show me phones under 20000" onChange={(ev) => change(e.id, { says: e.says.map((s, j) => (j === i ? ev.target.value : s)) })} />
                          {e.says.length > 1 && (
                            <Button type="button" size="icon" variant="ghost" aria-label={`Remove turn ${i + 1}`} disabled={locked} onClick={() => change(e.id, { says: e.says.filter((_, j) => j !== i) })}>
                              <X aria-hidden="true" />
                            </Button>
                          )}
                        </div>
                      ))}
                      {e.says.length < MAX_TURNS && (
                        <Button type="button" size="sm" variant="ghost" disabled={locked} onClick={() => change(e.id, { says: [...e.says, ""] })}>
                          <Plus aria-hidden="true" /> Then they say
                        </Button>
                      )}

                      <p className={`${look.label} mt-4`}>Then this must be true</p>
                      {e.expect.map((x, i) => {
                        const set = (patch: Partial<typeof x>) => change(e.id, { expect: e.expect.map((y, j) => (j === i ? { ...y, ...patch } : y)) });
                        const needs = EXPECT[x.kind].needs;
                        return (
                          <div key={i} className="mb-2 flex flex-wrap items-center gap-2">
                            <NativeSelect
                              aria-label="What is checked"
                              className="w-64 max-w-full"
                              value={x.kind}
                              disabled={locked}
                              onChange={(ev) => {
                                const kind = ev.target.value as ExpectKind;
                                change(e.id, { expect: e.expect.map((y, j) => (j === i ? { kind, ...(EXPECT[kind].needs === "count" ? { count: 1 } : {}), ...(EXPECT[kind].needs === "text" ? { text: "" } : {}) } : y)) });
                              }}
                            >
                              {EXPECT_KINDS.map((k) => <option key={k} value={k}>{EXPECT[k].label}</option>)}
                            </NativeSelect>
                            {needs === "count" && <Input type="number" min={1} max={20} aria-label="How many" className="w-20" disabled={locked} value={x.count ?? ""} onChange={(ev) => set({ count: ev.target.value ? Number(ev.target.value) : undefined })} />}
                            {needs === "text" && <Input aria-label="Words" maxLength={80} className="w-40" disabled={locked} value={x.text ?? ""} onChange={(ev) => set({ text: ev.target.value })} />}
                            {e.expect.length > 1 && (
                              <Button type="button" size="icon" variant="ghost" aria-label="Remove this check" disabled={locked} onClick={() => change(e.id, { expect: e.expect.filter((_, j) => j !== i) })}>
                                <X aria-hidden="true" />
                              </Button>
                            )}
                          </div>
                        );
                      })}
                      {e.expect.length < 5 && (
                        <Button type="button" size="sm" variant="ghost" disabled={locked} onClick={() => change(e.id, { expect: [...e.expect, { kind: "true_prices" }] })}>
                          <Plus aria-hidden="true" /> Another check
                        </Button>
                      )}

                      <div className="mt-4 flex flex-wrap items-end gap-3">
                        <label className="text-sm font-semibold">
                          Language
                          <NativeSelect className="mt-1 block w-40" value={e.lang} disabled={locked} onChange={(ev) => change(e.id, { lang: ev.target.value as LangCode })}>
                            {[...new Set([...langs, e.lang])].map((l) => <option key={l} value={l}>{LANGUAGE[l]}</option>)}
                          </NativeSelect>
                        </label>
                        {(kinds.length > 1 || !kinds.some((k) => k.id === e.pack)) && (
                          <label className="text-sm font-semibold">
                            Counter type
                            <NativeSelect className="mt-1 block w-52" value={e.pack} disabled={locked} onChange={(ev) => change(e.id, { pack: ev.target.value })}>
                              {!kinds.some((k) => k.id === e.pack) && <option value={e.pack}>{e.pack} (no such counter now)</option>}
                              {kinds.map((k) => <option key={k.id} value={k.id}>{k.name}</option>)}
                            </NativeSelect>
                          </label>
                        )}
                      </div>
                    </div>

                    <div className="min-w-0 rounded-lg bg-muted/40 p-4">
                      <div className="mb-3 flex items-center justify-between gap-2">
                        <p className="text-sm font-semibold">Last run</p>
                        <span className="flex gap-1">
                          <Button type="button" size="sm" variant="outline" disabled={locked} onClick={() => void run([e.id])}>
                            <Play aria-hidden="true" /> Run
                          </Button>
                          <Confirm title="Remove this example?" detail="It is taken off the list when you save." action="Remove" danger onConfirm={() => setList(list.filter((x) => x.id !== e.id))}>
                            <Button type="button" size="sm" variant="ghost" aria-label="Remove example" disabled={locked}>
                              <Trash2 aria-hidden="true" />
                            </Button>
                          </Confirm>
                        </span>
                      </div>
                      {!result ? (
                        <p className="flex items-center gap-2 text-sm text-muted-foreground"><CircleDashed aria-hidden="true" className="h-4 w-4" /> Not run yet.</p>
                      ) : (
                        <>
                          <ul className="mb-3 flex flex-col gap-1.5">
                            {result.checks.map((c, i) => (
                              <li key={i} className="flex items-start gap-2 text-sm">
                                {c.ok ? <Check aria-label="Held" className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" /> : <X aria-label="Failed" className="mt-0.5 h-4 w-4 shrink-0 text-destructive" />}
                                <span>
                                  {c.label}
                                  {c.got && <span className="block text-muted-foreground">Instead: {c.got}</span>}
                                </span>
                              </li>
                            ))}
                          </ul>
                          <ol className="flex flex-col gap-2 text-sm">
                            {result.turns.map((t, i) => (
                              <li key={i} className="flex flex-col gap-1">
                                <span className="max-w-[85%] self-end rounded-2xl rounded-br-sm bg-primary px-3 py-1.5 text-primary-foreground">{t.said}</span>
                                <span className="max-w-[85%] self-start rounded-2xl rounded-bl-sm border border-border bg-background px-3 py-1.5">{t.answer || "(no words)"}</span>
                                <span className="text-xs text-muted-foreground">{t.screen}</span>
                              </li>
                            ))}
                          </ol>
                          <p className="mt-3 text-xs text-muted-foreground">
                            Read by {result.model === "rules" ? "the rules, with no model" : result.model}
                            {result.retried ? ", on the second try" : ""}
                            {stale.has(e.id) ? ". The settings or the example changed since." : "."}
                          </p>
                        </>
                      )}
                    </div>
                  </div>
                </AccordionContent>
              </AccordionItem>
            );
          })}
        </Accordion>
      )}

      <div className="sticky bottom-0 mt-4 flex flex-wrap items-center gap-2 border-t border-border bg-background py-3">
        <Button type="button" disabled={locked || (!dirty && own)} onClick={() => void save(list).then((ok) => ok && (setNote({ ok: true, text: "Examples saved." }), router.refresh()))}>
          {busy ? "Saving..." : "Save examples"}
        </Button>
        {own && (
          <Confirm title="Go back to the starter examples?" detail="Your own examples for this shop are removed." action="Use the starters" danger onConfirm={() => void startOver()}>
            <Button type="button" variant="ghost" disabled={locked}>
              <RotateCcw aria-hidden="true" /> Use the starters
            </Button>
          </Confirm>
        )}
        {dirty && <span className="text-sm text-muted-foreground">Not saved yet.</span>}
      </div>
    </div>
  );
}
