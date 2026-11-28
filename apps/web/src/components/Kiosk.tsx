"use client";

import { useEffect, useRef, useState } from "react";
import type { LangCode, TurnResult } from "@/core/types";

/**
 * PART 2 (Customer Experience) grows this into the full kiosk (see PLAN.md section 8).
 * Today it is a minimal shell proving the loop: typed box -> /api/turn -> subtitles.
 */
const LANGS: { code: LangCode; label: string }[] = [
  { code: "en", label: "English" },
  { code: "hi", label: "हिन्दी" },
  { code: "hinglish", label: "Hinglish" },
];

type Health = { ok: boolean; keys: { sarvam: boolean; llm: boolean; livekit: boolean } };

export default function Kiosk() {
  const [lang, setLang] = useState<LangCode>("en");
  const [text, setText] = useState("");
  const [result, setResult] = useState<TurnResult | null>(null);
  const [health, setHealth] = useState<Health | null>(null);
  const sessionId = useRef(`s_${Math.random().toString(36).slice(2, 10)}`);

  useEffect(() => {
    fetch("/api/health")
      .then((r) => r.json())
      .then(setHealth)
      .catch(() => setHealth(null));
  }, []);

  async function send(input: string) {
    const res = await fetch("/api/turn", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        sessionId: sessionId.current,
        lang,
        source: "typed",
        text: input,
      }),
    });
    setResult(await res.json());
    setText("");
  }

  return (
    <main className="mx-auto flex min-h-screen max-w-2xl flex-col gap-6 p-6">
      <header>
        <h1 className="text-3xl font-bold">Flowstate AIVA</h1>
        <p className="text-slate-600">Voice-first counter assistant (kiosk shell)</p>
      </header>

      <section aria-label="Language" className="flex flex-wrap gap-2">
        {LANGS.map((l) => (
          <button
            key={l.code}
            onClick={() => setLang(l.code)}
            className={`min-h-12 rounded-xl px-5 text-lg font-medium ${
              lang === l.code ? "bg-blue-600 text-white" : "bg-white ring-1 ring-slate-300"
            }`}
          >
            {l.label}
          </button>
        ))}
      </section>

      <section className="rounded-2xl bg-white p-5 shadow-sm ring-1 ring-slate-200" aria-live="polite">
        <p className="text-sm uppercase tracking-wide text-slate-500">Assistant</p>
        <p className="mt-1 text-xl">
          {result?.reply.text ?? "Hello! Tell me where you want to go, or type below."}
        </p>
        <p className="mt-2 text-sm text-slate-500">State: {result?.view.state ?? "IDLE"}</p>
      </section>

      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (text.trim()) void send(text);
        }}
      >
        <input
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="Type here (works without a microphone)"
          className="min-h-12 flex-1 rounded-xl px-4 text-lg ring-1 ring-slate-300"
        />
        <button className="min-h-12 rounded-xl bg-blue-600 px-6 text-lg font-medium text-white">
          Send
        </button>
      </form>

      <footer className="text-sm text-slate-500">
        Optional keys:{" "}
        {health
          ? `Sarvam ${health.keys.sarvam ? "set" : "key not set"} · LLM ${
              health.keys.llm ? "set" : "key not set"
            } · LiveKit ${health.keys.livekit ? "set" : "key not set"}`
          : "checking…"}
        . The app works without any of them.
      </footer>
    </main>
  );
}
