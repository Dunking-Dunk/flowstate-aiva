"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import type { AppConfig } from "@/core/config";

/**
 * Edits the settings (PLAN 8). Saves to /api/admin/config, which checks the whole result before writing,
 * so a bad value comes back as a message here and nothing changes. Changes apply from the next customer.
 */
type Lang = AppConfig["languages"][number];
type Toggle = boolean | "auto";

const LANGUAGES: { code: Lang; label: string; draft?: string }[] = [
  { code: "en", label: "English" },
  { code: "hi", label: "Hindi" },
  { code: "hinglish", label: "Hinglish" },
  { code: "ta", label: "Tamil", draft: "Draft: not read by a Tamil speaker yet. Live voice (Tier 1) speaks it with Sarvam; without keys Chrome has no Tamil voice, so replies are text only." },
  { code: "thanglish", label: "Thanglish", draft: "Draft: not read by a Tamil speaker yet." },
];

const KEYED: { id: string; label: string; note: string }[] = [
  { id: "nlu.llm", label: "Language model", note: "Reads sentences the rules cannot. Needs LLM_PROVIDER, LLM_API_KEY, LLM_MODEL." },
  { id: "agent.livekit", label: "Live voice agent", note: "Tier 1. Needs the LiveKit keys, a Sarvam (or Deepgram) key and the agent." },
  { id: "agent.gemini", label: "Open conversation (Gemini)", note: "Gemini answers what the rules do not understand, and speaks Hindi and Tamil. Prices, choices and payment always come from the store. Needs the live agent and a Gemini LLM key. On by itself when that key is set; switch it off to answer by rules only." },
  { id: "stt.sarvam", label: "Sarvam speech in", note: "Tier 1." },
  { id: "tts.sarvam", label: "Sarvam voice out", note: "Tier 1." },
  { id: "avatar.character", label: "3D assistant (default)", note: "A friendly 3D assistant drawn in the browser, whose mouth follows the voice. No key, no server, no GPU, in both tiers. Turn it off to show the plain drawn face instead." },
  { id: "avatar.video", label: "Photoreal face (needs a GPU)", note: "Replaces the 3D assistant with the photoreal face from the GPU renderer (services/avatar), which adds about 1 to 2 seconds before the face speaks. Needs the live agent. Off by default." },
  { id: "avatar.vendor", label: "Avatar vendor", note: "Tier 1. Needs an avatar vendor key." },
];

/** One store's assistant, from its pack.json: what it is, its default manner, and what it can use. */
export interface Assistant {
  id: AppConfig["activePack"];
  name: string;
  role: "guide" | "sales";
  summary: string;
  prompt: string;
  tools: string[];
  webSources: string[];
}
const TOOL_NOTE: Record<string, string> = {
  guide: "recommends places and how to get there",
  nearest: "finds the nearest station to a place",
  screen: "decides what the screen shows (lists, comparisons, routes, the cart)",
  advise: "recommends and compares from the catalog",
  explain: "explains a term from trusted websites",
};

const toggleValue = (v: Toggle | undefined): string => (v === true ? "on" : v === false ? "off" : "auto");
const fromToggle = (s: string): Toggle => (s === "on" ? true : s === "off" ? false : "auto");

const field = "h-11 rounded-xl border-[1.5px] border-[#D5D8DE] bg-white px-3 text-[15px]";
const label = "mb-1 block text-sm font-semibold";
const hint = "mt-1 text-sm text-[#5B6270]";

export default function ConfigEditor({
  initial,
  overridden,
  stations = [],
  assistants = [],
}: {
  initial: AppConfig;
  overridden: boolean;
  stations?: { id: string; name: string }[];
  assistants?: Assistant[];
}) {
  const shownPrompt = (a: Assistant, c: AppConfig) => c.roles?.[a.id]?.prompt?.trim() || a.prompt;
  const shownWeb = (a: Assistant, c: AppConfig) => c.roles?.[a.id]?.web !== false && a.webSources.length > 0;
  const [prompts, setPrompts] = useState<Record<string, string>>(Object.fromEntries(assistants.map((a) => [a.id, shownPrompt(a, initial)])));
  const [webOn, setWebOn] = useState<Record<string, boolean>>(Object.fromEntries(assistants.map((a) => [a.id, shownWeb(a, initial)])));
  const [pack, setPack] = useState(initial.activePack);
  const [languages, setLanguages] = useState<Lang[]>(initial.languages);
  const [turnMode, setTurnMode] = useState(initial.turnMode);
  const [handsFree, setHandsFree] = useState(initial.handsFree);
  const [camera, setCamera] = useState(initial.camera);
  const [kioskStation, setKioskStation] = useState(initial.kioskStation);
  const [hearing, setHearing] = useState(initial.speech.hearing);
  const [voice, setVoice] = useState(initial.speech.voice);
  const [saveConvos, setSaveConvos] = useState(initial.saveConversations);
  const [confidence, setConfidence] = useState(String(initial.thresholds.sttConfidence));
  const [repromptS, setRepromptS] = useState(String(initial.thresholds.repromptMs / 1000));
  const [resetS, setResetS] = useState(String(initial.thresholds.resetMs / 1000));
  const [maxQ, setMaxQ] = useState(String(initial.thresholds.maxQuestions));
  const [mods, setMods] = useState<Record<string, string>>(
    Object.fromEntries(KEYED.map((k) => [k.id, toggleValue(initial.modules[k.id]?.enabled)])),
  );
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [isOverridden, setIsOverridden] = useState(overridden);
  const router = useRouter();

  const toggleLang = (code: Lang) =>
    setLanguages((l) => (l.includes(code) ? l.filter((x) => x !== code) : [...l, code]));

  async function call(method: "POST" | "DELETE", body?: unknown) {
    setBusy(true);
    setMsg(null);
    try {
      const res = await fetch("/api/admin/config", {
        method,
        headers: { "Content-Type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      const data = await res.json().catch(() => ({}));
      if (res.status === 401) {
        window.location.reload(); // signed out: back to the sign-in page
        return;
      }
      if (!res.ok) {
        setMsg({ ok: false, text: data.message ?? "Could not save. Nothing was changed." });
        return;
      }
      setIsOverridden(method === "POST");
      router.refresh(); // the settings table above shows the new values
      setMsg({ ok: true, text: method === "POST" ? "Saved. It applies from the next customer." : "Back to the defaults. It applies from the next customer." });
      if (method === "DELETE" && data.config) {
        const c = data.config as AppConfig;
        setPack(c.activePack);
        setLanguages(c.languages);
        setTurnMode(c.turnMode);
        setHandsFree(c.handsFree);
        setCamera(c.camera);
        setKioskStation(c.kioskStation);
        setHearing(c.speech.hearing);
        setVoice(c.speech.voice);
        setSaveConvos(c.saveConversations);
        setPrompts(Object.fromEntries(assistants.map((a) => [a.id, shownPrompt(a, c)])));
        setWebOn(Object.fromEntries(assistants.map((a) => [a.id, shownWeb(a, c)])));
        setConfidence(String(c.thresholds.sttConfidence));
        setRepromptS(String(c.thresholds.repromptMs / 1000));
        setResetS(String(c.thresholds.resetMs / 1000));
        setMaxQ(String(c.thresholds.maxQuestions));
        setMods(Object.fromEntries(KEYED.map((k) => [k.id, toggleValue(c.modules[k.id]?.enabled)])));
      }
    } catch {
      setMsg({ ok: false, text: "Could not reach the server. Nothing was changed." });
    } finally {
      setBusy(false);
    }
  }

  const save = (e: React.FormEvent) => {
    e.preventDefault();
    // Send only what differs from what was shown, so an untouched setting keeps following the defaults file.
    const patch: Record<string, unknown> = {};
    if (pack !== initial.activePack) patch.activePack = pack;
    if (languages.join() !== initial.languages.join()) patch.languages = languages;
    if (turnMode !== initial.turnMode) patch.turnMode = turnMode;
    if (handsFree !== initial.handsFree) patch.handsFree = handsFree;
    if (camera !== initial.camera) patch.camera = camera;
    if (kioskStation !== initial.kioskStation) patch.kioskStation = kioskStation;
    if (hearing !== initial.speech.hearing || voice !== initial.speech.voice) patch.speech = { hearing, voice };
    if (saveConvos !== initial.saveConversations) patch.saveConversations = saveConvos;
    const roles: Record<string, { prompt?: string; web?: boolean }> = {};
    for (const a of assistants) {
      const change: { prompt?: string; web?: boolean } = {};
      const text = prompts[a.id].trim();
      if (text !== shownPrompt(a, initial)) change.prompt = text === a.prompt ? "" : text; // "" = back to the pack's own prompt
      if (a.webSources.length > 0 && webOn[a.id] !== shownWeb(a, initial)) change.web = webOn[a.id];
      if (Object.keys(change).length) roles[a.id] = change;
    }
    if (Object.keys(roles).length) patch.roles = roles;
    const t = initial.thresholds;
    const thresholds: Record<string, number> = {};
    if (Number(confidence) !== t.sttConfidence || confidence.trim() === "") thresholds.sttConfidence = Number(confidence);
    if (Math.round(Number(repromptS) * 1000) !== t.repromptMs || repromptS.trim() === "") thresholds.repromptMs = Math.round(Number(repromptS) * 1000);
    if (Math.round(Number(resetS) * 1000) !== t.resetMs || resetS.trim() === "") thresholds.resetMs = Math.round(Number(resetS) * 1000);
    if (Number(maxQ) !== t.maxQuestions || maxQ.trim() === "") thresholds.maxQuestions = Number(maxQ);
    if (Object.keys(thresholds).length) patch.thresholds = thresholds;
    const modules = Object.fromEntries(
      KEYED.filter((k) => mods[k.id] !== toggleValue(initial.modules[k.id]?.enabled)).map((k) => [k.id, { enabled: fromToggle(mods[k.id]) }]),
    );
    if (Object.keys(modules).length) patch.modules = modules;
    if (Object.keys(patch).length === 0) {
      setMsg({ ok: true, text: "Nothing changed." });
      return;
    }
    void call("POST", patch);
  };

  return (
    <section className="rounded-[18px] border-[1.5px] border-[#D5D8DE] p-6" aria-labelledby="edit-title">
      <h2 id="edit-title" className="text-[13px] font-semibold uppercase tracking-wider text-[#5B6270]">
        Change settings
      </h2>
      <p className={hint}>
        Checked before saving; a wrong value is refused and nothing changes. Applies from the next customer, with no restart.
        {isOverridden ? " Some settings now differ from the defaults." : " Nothing is changed from the defaults."}
      </p>

      <form onSubmit={save} className="mt-5 grid gap-6 md:grid-cols-2">
        <div>
          <label htmlFor="pack" className={label}>
            Active assistant
          </label>
          <select id="pack" value={pack} onChange={(e) => setPack(e.target.value as typeof pack)} className={`${field} w-full`}>
            {(assistants.length ? assistants : [{ id: "ticketing", name: "Ticketing" }, { id: "tv-retail", name: "TV retail" }]).map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>
          <p className={hint}>Each assistant is an add-on pack with its own data, tools and manner (below). A shopper already in a session keeps the one they started with.</p>
        </div>

        <fieldset>
          <legend className={label}>Languages offered</legend>
          {LANGUAGES.map((l) => (
            <div key={l.code} className="mb-1.5">
              <label className="flex items-center gap-2 text-[15px]">
                <input type="checkbox" checked={languages.includes(l.code)} onChange={() => toggleLang(l.code)} className="h-5 w-5" />
                {l.label}
                {l.draft && <span className="rounded-md border border-[#111111] px-1.5 text-xs font-semibold uppercase">draft</span>}
              </label>
              {l.draft && languages.includes(l.code) && <p className={hint}>{l.draft}</p>}
            </div>
          ))}
        </fieldset>

        <div>
          <label htmlFor="conf" className={label}>
            Ask to confirm below this speech confidence (0 to 1)
          </label>
          <input id="conf" inputMode="decimal" value={confidence} onChange={(e) => setConfidence(e.target.value)} className={`${field} w-32`} />
          <p className={hint}>Higher asks more often. 0.7 is the default.</p>
        </div>

        <div>
          <label htmlFor="maxq" className={label}>
            Most questions before showing buttons
          </label>
          <input id="maxq" inputMode="numeric" value={maxQ} onChange={(e) => setMaxQ(e.target.value)} className={`${field} w-32`} />
        </div>

        <div>
          <label htmlFor="rep" className={label}>
            Ask again after (seconds of silence)
          </label>
          <input id="rep" inputMode="numeric" value={repromptS} onChange={(e) => setRepromptS(e.target.value)} className={`${field} w-32`} />
        </div>

        <div>
          <label htmlFor="reset" className={label}>
            Clear the session after (seconds of silence)
          </label>
          <input id="reset" inputMode="numeric" value={resetS} onChange={(e) => setResetS(e.target.value)} className={`${field} w-32`} />
          <p className={hint}>Must be longer than the time above.</p>
        </div>

        {stations.length > 0 && (
          <div>
            <label htmlFor="station" className={label}>
              Station of the demo kiosk
            </label>
            <select id="station" value={kioskStation} onChange={(e) => setKioskStation(e.target.value)} className={`${field} w-full`}>
              {stations.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
            <p className={hint}>Routes and fares are worked out from here. A shop's counter sets its own, on its Counters page.</p>
          </div>
        )}

        {assistants.length > 0 && (
          <fieldset className="md:col-span-2">
            <legend className={label}>Assistant roles (live voice with open conversation, Tier 1)</legend>
            <p className={hint}>
              The manner of each assistant, in your words. It shapes how the assistant talks and sells; it can never change a price, a fare, a stock
              level or the safety checks, which come from the store and are not part of this text. Leave it as it is to keep the pack's own.
            </p>
            <div className="mt-3 grid gap-4">
              {assistants.map((a) => (
                <div key={a.id} className="rounded-xl bg-[#F4F5F7] p-4">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-[15px] font-semibold">{a.name}</span>
                    <span className="rounded-md border border-[#111111] px-1.5 text-xs font-semibold uppercase">{a.role === "sales" ? "Sales agent" : "Guide"}</span>
                    {a.id === pack && <span className="rounded-md bg-[#111111] px-1.5 text-xs font-semibold uppercase text-white">Active</span>}
                  </div>
                  <p className="mt-1 text-sm text-[#5B6270]">{a.summary}</p>
                  <p className="mt-1 text-sm text-[#5B6270]">Tools: {a.tools.map((t) => TOOL_NOTE[t] ?? t).join("; ") || "none"}.</p>
                  <label htmlFor={`prompt-${a.id}`} className={`${label} mt-3`}>
                    How it behaves
                  </label>
                  <textarea
                    id={`prompt-${a.id}`}
                    value={prompts[a.id]}
                    maxLength={800}
                    rows={5}
                    onChange={(e) => setPrompts((p) => ({ ...p, [a.id]: e.target.value }))}
                    className="w-full rounded-xl border-[1.5px] border-[#D5D8DE] bg-white p-3 text-[15px]"
                  />
                  <div className="mt-1 flex flex-wrap items-center justify-between gap-2">
                    <span className="text-sm text-[#5B6270]">{prompts[a.id].length} / 800</span>
                    <button
                      type="button"
                      disabled={prompts[a.id].trim() === a.prompt}
                      onClick={() => setPrompts((p) => ({ ...p, [a.id]: a.prompt }))}
                      className="h-9 rounded-lg border-[1.5px] border-[#111111] px-3 text-sm font-semibold disabled:opacity-40"
                    >
                      Use the default
                    </button>
                  </div>
                  {a.webSources.length > 0 && (
                    <label className="mt-3 flex items-start gap-2 text-[15px]">
                      <input
                        type="checkbox"
                        checked={webOn[a.id]}
                        onChange={(e) => setWebOn((w) => ({ ...w, [a.id]: e.target.checked }))}
                        className="mt-0.5 h-5 w-5"
                      />
                      <span>
                        <span className="font-semibold">May look terms up on trusted websites</span>
                        <span className="block text-sm text-[#5B6270]">
                          Only these sources count, and the answer names the site: {a.webSources.join(", ")}. Prices and offers always come from the store, never the web. Searches through OpenRouter when that is set up (a small charge per lookup), otherwise needs a Gemini plan that includes Google Search.
                        </span>
                      </span>
                    </label>
                  )}
                </div>
              ))}
            </div>
          </fieldset>
        )}

        <fieldset className="md:col-span-2">
          <legend className={label}>Speech providers (live voice, Tier 1)</legend>
          <div className="grid gap-4 md:grid-cols-2">
            <div>
              <label htmlFor="hearing" className={label}>
                Hearing (speech to text)
              </label>
              <select id="hearing" value={hearing} onChange={(e) => setHearing(e.target.value as typeof hearing)} className={`${field} w-full`}>
                <option value="sarvam">Sarvam for every language (default)</option>
                <option value="auto">Mixed: Deepgram for English, Sarvam for Hindi, Tamil and Auto language</option>
                <option value="deepgram">Deepgram for every language</option>
              </select>
              <p className={hint}>
                Sarvam is built for Indian languages and detects the language itself (needed for Auto); your store names are passed to it as key terms. Deepgram is faster to tune for English and gives a confidence score. A missing key falls back to the other provider.
              </p>
            </div>
            <div>
              <label htmlFor="voice" className={label}>
                Voice (text to speech)
              </label>
              <select id="voice" value={voice} onChange={(e) => setVoice(e.target.value as typeof voice)} className={`${field} w-full`}>
                <option value="sarvam">Sarvam for every language: one voice for all (default)</option>
                <option value="auto">Mixed: Deepgram for English, Sarvam for Hindi and Tamil</option>
                <option value="deepgram">Deepgram for English only</option>
              </select>
              <p className={hint}>
                Deepgram has no Hindi or Tamil voices. "Sarvam for every language" keeps the same voice when the customer switches language. Gemini (if open conversation is on) is the backup.
              </p>
            </div>
          </div>
        </fieldset>

        <fieldset className="md:col-span-2">
          <legend className={label}>Kiosk behaviour</legend>
          <label className="mb-2 flex items-start gap-2 text-[15px]">
            <input type="checkbox" checked={handsFree} onChange={(e) => setHandsFree(e.target.checked)} className="mt-0.5 h-5 w-5" />
            <span>
              <span className="font-semibold">Keep listening (hands-free)</span>
              <span className="block text-sm text-[#5B6270]">After the first tap on the microphone the kiosk listens again by itself after each answer, so customers just talk.</span>
            </span>
          </label>
          <label className="mb-2 flex items-start gap-2 text-[15px]">
            <input type="checkbox" checked={camera} onChange={(e) => setCamera(e.target.checked)} className="mt-0.5 h-5 w-5" />
            <span>
              <span className="font-semibold">Camera presence</span>
              <span className="block text-sm text-[#5B6270]">Greets a customer who stops and starts over when they leave. The video stays in the counter's browser. Tell customers a camera is in use.</span>
            </span>
          </label>
          <label className="flex items-start gap-2 text-[15px]">
            <input type="checkbox" checked={saveConvos} onChange={(e) => setSaveConvos(e.target.checked)} className="mt-0.5 h-5 w-5" />
            <span>
              <span className="font-semibold">Save conversations</span>
              <span className="block text-sm text-[#5B6270]">Keeps what customers say (phone numbers and emails hidden) for the Conversations page. Switch off to stop recording.</span>
            </span>
          </label>
        </fieldset>

        <div>
          <label htmlFor="turn" className={label}>
            Turn mode (live voice only)
          </label>
          <select id="turn" value={turnMode} onChange={(e) => setTurnMode(e.target.value as typeof turnMode)} className={`${field} w-48`}>
            <option value="manual">Tap to speak</option>
            <option value="stt">Detect end of speech</option>
          </select>
        </div>

        <fieldset className="md:col-span-2">
          <legend className={label}>Optional features (they also need their keys)</legend>
          <div className="grid gap-3 md:grid-cols-2">
            {KEYED.map((k) => (
              <div key={k.id} className="flex items-start justify-between gap-3 rounded-xl bg-[#F4F5F7] p-3">
                <div>
                  <label htmlFor={k.id} className="text-[15px] font-semibold">
                    {k.label}
                  </label>
                  <p className="text-sm text-[#5B6270]">{k.note}</p>
                </div>
                <select
                  id={k.id}
                  value={mods[k.id]}
                  onChange={(e) => setMods((m) => ({ ...m, [k.id]: e.target.value }))}
                  className={`${field} shrink-0`}
                >
                  <option value="auto">Auto (on with keys)</option>
                  <option value="on">On</option>
                  <option value="off">Off</option>
                </select>
              </div>
            ))}
          </div>
        </fieldset>

        <div className="flex flex-wrap items-center gap-3 md:col-span-2">
          <button type="submit" disabled={busy} className="h-12 rounded-xl bg-[#111111] px-6 text-base font-semibold text-white disabled:opacity-40">
            {busy ? "Saving..." : "Save settings"}
          </button>
          <button
            type="button"
            disabled={busy || !isOverridden}
            onClick={() => void call("DELETE")}
            className="h-12 rounded-xl border-[1.5px] border-[#111111] px-6 text-base font-semibold disabled:opacity-40"
          >
            Back to defaults
          </button>
          {msg && (
            <p role={msg.ok ? "status" : "alert"} className={`max-w-full whitespace-pre-wrap rounded-lg p-3 text-sm font-medium ${msg.ok ? "bg-[#EAF5EC]" : "bg-[#FBEAEA]"}`}>
              {msg.text}
            </p>
          )}
        </div>
      </form>
    </section>
  );
}
