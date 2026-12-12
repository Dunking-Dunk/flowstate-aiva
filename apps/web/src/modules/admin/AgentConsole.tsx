"use client";

import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import { strings } from "@/components/kiosk/i18n";
import { PHRASES, PHRASE_LANGS, SCREEN_LINES, SECTIONS, SECTIONS_TOTAL_MAX, checkSections, composePrompt, phraseProblem, type Sections } from "@/core/agentPrompt";
import { api, look } from "./client";
import { SaveBar, Section } from "./form";
import Notice from "./Notice";
import { LANGUAGE } from "./ui";

type Phrases = Record<string, Record<string, string>>;
type Defaults = Record<string, Record<string, string>>;

/**
 * Wording of one shop's assistant. Five sections of manner (checked as they are typed, by the same code the server uses) and the counter's own lines.
 * The preview is the text the voice assistant is really sent: the standard manner of the counter, then these sections.
 */
export default function AgentConsole({ shop, initial, kinds, defaults, drafting = false }: { shop: { id: string; name: string }; initial: { sections?: Sections; phrases?: Phrases; screen?: Phrases }; kinds: { id: string; name: string; standard: string }[]; defaults: Defaults; drafting?: boolean }) {
  const router = useRouter();
  const [sections, setSections] = useState<Record<string, string>>(Object.fromEntries(SECTIONS.map((s) => [s.key, initial.sections?.[s.key] ?? ""])));
  const [phrases, setPhrases] = useState<Phrases>(initial.phrases ?? {});
  const [screen, setScreen] = useState<Phrases>(initial.screen ?? {});
  const [kind, setKind] = useState(kinds[0]?.id ?? "");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);

  const check = useMemo(() => checkSections(sections as Sections), [sections]);
  const standard = kinds.find((k) => k.id === kind)?.standard ?? "";
  const problems = useMemo(() => {
    const out: Record<string, string> = {};
    for (const [lang, lines] of Object.entries(phrases)) {
      for (const [key, text] of Object.entries(lines)) {
        if (!text.trim()) continue;
        const why = defaults[key] ? phraseProblem(key, lang, text, defaults[key].en) : "this counter has no such line";
        if (why) out[`${lang}.${key}`] = why;
      }
    }
    return out;
  }, [phrases, defaults]);
  const blocked = check.errors.length > 0 || Object.keys(problems).length > 0;

  async function save(e?: React.FormEvent, asked = false) {
    const draft = drafting || asked; // the form shows the draft, so a plain save must not send it live
    e?.preventDefault();
    setBusy(true);
    setNote(null);
    // A cleared section or line is sent empty, which means "the standard one": a stored value cannot be removed by leaving it out.
    const sent: Phrases = {};
    for (const lang of new Set([...Object.keys(initial.phrases ?? {}), ...Object.keys(phrases)])) {
      for (const key of new Set([...Object.keys(initial.phrases?.[lang] ?? {}), ...Object.keys(phrases[lang] ?? {})])) {
        const text = (phrases[lang]?.[key] ?? "").trim();
        if (text || initial.phrases?.[lang]?.[key]) (sent[lang] ??= {})[key] = text;
      }
    }
    const shown: Phrases = {};
    for (const lang of new Set([...Object.keys(initial.screen ?? {}), ...Object.keys(screen)])) {
      for (const { key } of SCREEN_LINES) {
        const text = (screen[lang]?.[key] ?? "").trim();
        if (text || initial.screen?.[lang]?.[key]) (shown[lang] ??= {})[key] = text;
      }
    }
    const r = await api<{ warnings?: string[] }>("/api/admin/agent", "PATCH", { agent: { sections: Object.fromEntries(SECTIONS.map((s) => [s.key, sections[s.key].trim()])), phrases: sent, screen: shown }, ...(draft ? { draft } : {}) });
    setBusy(false);
    setNote(r.ok ? { ok: true, text: [draft ? "Saved as a draft. Try it, then publish it." : "Saved. The next customer gets it.", ...(r.data.warnings ?? [])].join("\n") } : { ok: false, text: r.message });
    if (r.ok) router.refresh();
  }

  const setPhrase = (lang: string, key: string, text: string) => setPhrases((p) => ({ ...p, [lang]: { ...(p[lang] ?? {}), [key]: text } }));

  return (
    <form onSubmit={save} className="flex flex-col gap-6">
      <Section title="How it talks" note="Write what a good counter person at this shop would be told on their first day. Short sentences work best. Manner only: it can never loosen a safety rule.">
        {SECTIONS.map((s) => {
          const text = sections[s.key];
          const own = [...check.errors, ...check.warnings].filter((m) => m.key === s.key && m.message.startsWith(s.label));
          return (
            <div key={s.key} className="mt-3 first:mt-0">
              <div className="flex items-baseline justify-between gap-2">
                <label htmlFor={`a-${s.key}`} className={look.label}>{s.label}</label>
                <span className={`text-xs tabular-nums ${text.length > s.max ? "text-destructive" : "text-muted-foreground"}`}>{text.length}/{s.max}</span>
              </div>
              <Textarea id={`a-${s.key}`} rows={3} value={text} onChange={(e) => setSections({ ...sections, [s.key]: e.target.value })} className="w-full" placeholder={s.hint} />
              {own.map((m) => (
                <p key={m.message} role={check.errors.includes(m as never) ? "alert" : undefined} className={`mt-1 text-sm ${check.errors.includes(m as never) ? "text-destructive" : "text-amber-700 dark:text-amber-400"}`}>{m.message}</p>
              ))}
            </div>
          );
        })}
        <p className={`${look.hint} tabular-nums`}>Together {check.total} of {SECTIONS_TOTAL_MAX}. An empty box adds nothing: the counter keeps its standard manner, shown in full below.</p>
      </Section>

      <Section title="What the assistant is sent" note="The standard manner of this kind of counter, then what is written above. This is the real text, not a sketch.">
        {kinds.length > 1 && (
          <NativeSelect aria-label="Kind of counter" value={kind} onChange={(e) => setKind(e.target.value)} className="mb-3 w-64">
            {kinds.map((k) => <option key={k.id} value={k.id}>{k.name}</option>)}
          </NativeSelect>
        )}
        <pre className="max-h-96 overflow-auto whitespace-pre-wrap rounded-lg border border-border bg-muted/40 p-3 text-sm leading-relaxed" aria-label="Assembled prompt">{composePrompt(standard, sections as Sections) || "(nothing yet)"}</pre>
      </Section>

      <Section title="Lines the counter says on its own" note="Said without asking the assistant, so they are instant and always the same. Leave a box empty to use the standard line (shown faintly). At most two sentences.">
        {kinds.length > 1 && <p className={`${look.hint} mt-0`}>This shop has more than one type of counter. The faint text is the {kinds[0].name} line where it has one; the others have their own. What you write here replaces the line at every counter.</p>}
        {PHRASES.filter((p) => defaults[p.key]).map((p) => (
          <div key={p.key} className="mt-4 first:mt-0">
            <p className={look.label}>{p.label}</p>
            <p className={`${look.hint} mt-0`}>{p.hint}</p>
            <div className="mt-2 grid gap-2 md:grid-cols-2">
              {PHRASE_LANGS.map((lang) => {
                const why = problems[`${lang}.${p.key}`];
                return (
                  <div key={lang}>
                    <label htmlFor={`ph-${p.key}-${lang}`} className="text-xs font-medium text-muted-foreground">{LANGUAGE[lang as keyof typeof LANGUAGE] ?? lang}</label>
                    <Input id={`ph-${p.key}-${lang}`} value={phrases[lang]?.[p.key] ?? ""} placeholder={defaults[p.key][lang]} maxLength={220} aria-invalid={!!why} onChange={(e) => setPhrase(lang, p.key, e.target.value)} />
                    {why && <p role="alert" className="mt-1 text-sm text-destructive">{why}</p>}
                  </div>
                );
              })}
            </div>
          </div>
        ))}
      </Section>

      <Section title="Welcome screen" note="The words a customer sees first. Leave a box empty to use the standard words (shown faintly). The heading is spoken as well.">
        {SCREEN_LINES.map((l) => (
          <div key={l.key} className="mt-4 first:mt-0">
            <p className={look.label}>{l.label}</p>
            <p className={`${look.hint} mt-0`}>{l.hint}</p>
            <div className="mt-2 grid gap-2 md:grid-cols-2">
              {PHRASE_LANGS.map((lang) => (
                <div key={lang}>
                  <label htmlFor={`sc-${l.key}-${lang}`} className="text-xs font-medium text-muted-foreground">{LANGUAGE[lang as keyof typeof LANGUAGE] ?? lang}</label>
                  <Input id={`sc-${l.key}-${lang}`} value={screen[lang]?.[l.key] ?? ""} placeholder={strings(lang as never)[l.key]} maxLength={l.max} onChange={(e) => setScreen((s) => ({ ...s, [lang]: { ...(s[lang] ?? {}), [l.key]: e.target.value } }))} />
                </div>
              ))}
            </div>
          </div>
        ))}
      </Section>

      <SaveBar>
        <Button type="submit" disabled={busy || blocked}>{busy ? "Saving..." : drafting ? "Save to the draft" : "Save"}</Button>
        {!drafting && <Button type="button" variant="outline" disabled={busy || blocked} onClick={() => void save(undefined, true)}>Save as draft</Button>}
        {blocked && <span className="text-sm text-destructive">Fix the lines marked above first.</span>}
        <div className="min-w-0 flex-1 empty:hidden"><Notice note={note} /></div>
      </SaveBar>
    </form>
  );
}
