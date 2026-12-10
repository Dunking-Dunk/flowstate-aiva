"use client";

import { Checkbox } from "@/components/ui/checkbox";
import { Textarea } from "@/components/ui/textarea";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { api, look } from "./client";
import Notice from "./Notice";
import { LANGUAGE } from "./ui";

/**
 * What a shop chooses for itself: its languages, whether the counter listens by itself, whether chats are saved, how it sounds, and its timings, each inside the
 * range the server allows. A value outside its range is refused with the reason and nothing is saved.
 */
export interface Settings {
  languages?: string[];
  handsFree?: boolean;
  camera?: boolean;
  saveConversations?: boolean;
  roles?: Record<string, { prompt?: string }>;
  thresholds?: { repromptMs?: number; resetMs?: number; sttConfidence?: number; maxQuestions?: number };
}
type Kind = { id: string; name: string; prompt: string };

const RANGE = {
  repromptMs: { min: 3, max: 60, label: "Seconds before it asks again", hint: "Someone goes quiet; after this long it asks once more." },
  resetMs: { min: 10, max: 300, label: "Seconds of silence before it starts over", hint: "A customer walks away; after this long the next one gets a fresh start." },
} as const;

export default function ShopSettingsForm({ shop, effective, kinds, defaults }: { shop: { id: string; name: string; languages: string[] }; effective: Settings; kinds: Kind[]; defaults: { repromptMs: number; resetMs: number } }) {
  const router = useRouter();
  const [languages, setLanguages] = useState<string[]>(effective.languages ?? shop.languages);
  const [handsFree, setHandsFree] = useState(effective.handsFree ?? false);
  const [camera, setCamera] = useState(effective.camera ?? false);
  const [saveConversations, setSave] = useState(effective.saveConversations ?? true);
  const [reprompt, setReprompt] = useState(String((effective.thresholds?.repromptMs ?? defaults.repromptMs) / 1000));
  const [reset, setReset] = useState(String((effective.thresholds?.resetMs ?? defaults.resetMs) / 1000));
  const [prompts, setPrompts] = useState<Record<string, string>>(Object.fromEntries(kinds.map((k) => [k.id, effective.roles?.[k.id]?.prompt ?? ""])));
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setNote(null);
    // Only what was changed is saved, so a setting left alone keeps following the platform's and the kind's defaults. A cleared manner is sent as empty, which means "the standard one".
    const settings: Record<string, unknown> = {};
    if (JSON.stringify([...languages].sort()) !== JSON.stringify([...(effective.languages ?? shop.languages)].sort())) settings.languages = languages;
    if (handsFree !== (effective.handsFree ?? false)) settings.handsFree = handsFree;
    if (camera !== (effective.camera ?? false)) settings.camera = camera;
    if (saveConversations !== (effective.saveConversations ?? true)) settings.saveConversations = saveConversations;
    const thresholds: Record<string, number> = {};
    if (Number(reprompt) * 1000 !== (effective.thresholds?.repromptMs ?? defaults.repromptMs)) thresholds.repromptMs = Math.round(Number(reprompt) * 1000);
    if (Number(reset) * 1000 !== (effective.thresholds?.resetMs ?? defaults.resetMs)) thresholds.resetMs = Math.round(Number(reset) * 1000);
    if (Object.keys(thresholds).length) settings.thresholds = thresholds;
    const roles = Object.fromEntries(kinds.filter((k) => prompts[k.id].trim() !== (effective.roles?.[k.id]?.prompt ?? "")).map((k) => [k.id, { prompt: prompts[k.id].trim() }]));
    if (Object.keys(roles).length) settings.roles = roles;
    if (Object.keys(settings).length === 0) {
      setBusy(false);
      return setNote({ ok: true, text: "Nothing was changed." });
    }
    const r = await api("/api/admin/shop-settings", "PATCH", { settings });
    setBusy(false);
    setNote(r.ok ? { ok: true, text: "Saved. The next customer gets it." } : { ok: false, text: r.message });
    if (r.ok) router.refresh();
  }

  const toggleLang = (code: string) => setLanguages((l) => (l.includes(code) ? l.filter((x) => x !== code) : [...l, code]));

  return (
    <form onSubmit={save} className="flex flex-col gap-6">
      <fieldset className="rounded-[18px] border border-border bg-card p-5">
        <legend className="px-1 text-[13px] font-semibold uppercase tracking-wider text-muted-foreground">Languages</legend>
        <p className={look.hint}>The languages a customer can speak or switch to at this shop.</p>
        <div className="mt-2 flex flex-wrap gap-4">
          {Object.entries(LANGUAGE).map(([code, name]) => (
            <label key={code} className="flex items-center gap-2 text-[15px] font-medium">
              <Checkbox checked={languages.includes(code)} onCheckedChange={() => toggleLang(code)} /> {name}
            </label>
          ))}
        </div>
      </fieldset>

      <fieldset className="rounded-[18px] border border-border bg-card p-5">
        <legend className="px-1 text-[13px] font-semibold uppercase tracking-wider text-muted-foreground">How it behaves</legend>
        <label className="flex items-start gap-2 text-[15px] font-medium">
          <Checkbox checked={handsFree} onCheckedChange={(checked) => setHandsFree(checked === true)} className="mt-0.5" />
          <span>Hands-free<span className={`block ${look.hint}`}>The counter listens by itself after each reply, without a tap.</span></span>
        </label>
        <label className="mt-3 flex items-start gap-2 text-[15px] font-medium">
          <Checkbox checked={camera} onCheckedChange={(checked) => setCamera(checked === true)} className="mt-0.5" />
          <span>Camera presence<span className={`block ${look.hint}`}>Greets a customer who stops and starts over when they leave. The video stays in the counter's browser. Tell customers a camera is in use.</span></span>
        </label>
        <label className="mt-3 flex items-start gap-2 text-[15px] font-medium">
          <Checkbox checked={saveConversations} onCheckedChange={(checked) => setSave(checked === true)} className="mt-0.5" />
          <span>Save conversations<span className={`block ${look.hint}`}>What was said and shown is kept for this shop's Conversations page. Phone numbers and emails are hidden before saving.</span></span>
        </label>
        <div className="mt-4 grid gap-4 md:grid-cols-2">
          {(["repromptMs", "resetMs"] as const).map((k) => (
            <div key={k}>
              <label htmlFor={`s-${k}`} className={look.label}>{RANGE[k].label}</label>
              <Input
                id={`s-${k}`}
                inputMode="decimal"
                value={k === "repromptMs" ? reprompt : reset}
                onChange={(e) => (k === "repromptMs" ? setReprompt(e.target.value) : setReset(e.target.value))}
                className="w-32"
              />
              <p className={look.hint}>{RANGE[k].hint} Between {RANGE[k].min} and {RANGE[k].max}.</p>
            </div>
          ))}
        </div>
      </fieldset>

      <fieldset className="rounded-[18px] border border-border bg-card p-5">
        <legend className="px-1 text-[13px] font-semibold uppercase tracking-wider text-muted-foreground">How it sounds</legend>
        <p className={look.hint}>Its manner only: friendly, brief, formal. Names, prices and offers always come from your menu, whatever is written here.</p>
        {kinds.map((k) => (
          <div key={k.id} className="mt-3">
            <label htmlFor={`p-${k.id}`} className={look.label}>{k.name}</label>
            <Textarea id={`p-${k.id}`} rows={3} maxLength={800} placeholder={k.prompt} value={prompts[k.id]} onChange={(e) => setPrompts({ ...prompts, [k.id]: e.target.value })} className="w-full" />
            <p className={look.hint}>Leave empty to use the standard manner (shown faintly).</p>
          </div>
        ))}
      </fieldset>

      <Notice note={note} />
      <div>
        <Button type="submit" disabled={busy || languages.length === 0} >{busy ? "Saving..." : "Save settings"}</Button>
        {languages.length === 0 && <span className={`${look.hint} ml-3`}>Choose at least one language.</span>}
      </div>
    </form>
  );
}
