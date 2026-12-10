"use client";

import { useEffect, useRef, useState } from "react";
import { QrCode } from "./QrCode";
import type { CartLine, Card, LangCode, ViewModel } from "@/core/types";
import { languageName, type Strings } from "./i18n";
import { TAP, lineTap, emailTap, phoneTap } from "./taps";

/**
 * Kiosk screens (tasks 2.3, 2.4, 2.7b). They only render the ViewModel and send taps;
 * prices, fares and what happens next come from the brain.
 */

export type Tap = (kind: "option" | "chip" | "button", value: string) => void;

const inr = (n: number) => `₹${n.toLocaleString("en-IN")}`;

const primary =
  "rounded-2xl bg-blue-600 font-semibold text-white hover:bg-blue-700 active:bg-blue-800 disabled:opacity-50";
const secondary = "rounded-2xl border-[1.5px] border-neutral-900 bg-white font-semibold text-neutral-900 hover:bg-gray-50";
const quiet = "rounded-2xl bg-gray-100 font-semibold text-neutral-900 hover:bg-gray-200";
const eyebrow = "text-sm font-semibold uppercase tracking-wider text-gray-500";

const SAMPLES: Record<string, Record<"en" | "hi" | "hinglish", string[]>> = {
  "chennai-metro": {
    en: ["Two tickets to Egmore", "One ticket to the Airport"],
    hi: ["एग्मोर के लिए दो टिकट", "एयरपोर्ट का एक टिकट"],
    hinglish: ["Do ticket chahiye, Egmore tak", "Ek ticket Airport ka"],
  },
  ticketing: {
    en: ["Two tickets to Central", "One ticket to Airport"],
    hi: ["सेंट्रल के लिए दो टिकट", "एयरपोर्ट का एक टिकट"],
    hinglish: ["Do ticket chahiye, Central tak", "Ek ticket Airport ka"],
  },
  "home-appliances": {
    en: ["A fridge under 30 thousand", "I need a mixer grinder"],
    hi: ["30 हज़ार तक का फ्रिज", "मुझे मिक्सर चाहिए"],
    hinglish: ["30 hazaar tak ka fridge", "Mujhe mixer grinder chahiye"],
  },
  "tv-retail": {
    en: ["I want a 55 inch TV under 50k", "50 inch TV for cricket"],
    hi: ["55 इंच का टीवी, बजट 50 हज़ार", "क्रिकेट के लिए 50 इंच"],
    hinglish: ["55 inch ka TV chahiye, budget pachas hazaar", "Cricket ke liye 50 inch TV"],
  },
};

/** Example sentences for the greeting. A vertical with none of its own (a new kind of shop) shows no examples rather than another shop's. */
export function samplesFor(pack: string, lang: LangCode): string[] {
  const l = lang === "hi" || lang === "hinglish" ? lang : "en";
  return SAMPLES[pack]?.[l] ?? [];
}

const ALL_LANGUAGES: { code: LangCode; label: string }[] = [
  { code: "en", label: "English" },
  { code: "hi", label: "हिन्दी" },
  { code: "hinglish", label: "Hinglish" },
  { code: "ta", label: "தமிழ்" },
  { code: "thanglish", label: "Thanglish" },
];

/** `allowed` is the languages the store has switched on (settings); without it the three reviewed ones show. */
export function LanguagePicker({
  lang,
  onLang,
  large,
  allowed = ["en", "hi", "hinglish"],
  auto = false,
  autoAvailable = false,
  onAuto,
}: {
  lang: LangCode;
  onLang: (l: LangCode) => void;
  large?: boolean;
  allowed?: LangCode[];
  /** Auto: the agent detects the customer's language. Offered only when it can (Tier 1 with a Sarvam key). */
  auto?: boolean;
  autoAvailable?: boolean;
  onAuto?: () => void;
}) {
  const langs = ALL_LANGUAGES.filter((l) => allowed.includes(l.code));
  if (large) {
    return (
      <div className="flex flex-col gap-2.5">
        <span className="text-sm font-semibold uppercase tracking-[0.14em] text-slate-500 portrait:text-lg">Language</span>
        <div className="inline-flex w-fit gap-1.5 rounded-full bg-slate-200/70 p-1.5" role="group" aria-label="Language">
          {autoAvailable && (
            <button
              onClick={onAuto}
              aria-pressed={auto}
              className={`h-12 rounded-full px-7 text-xl font-semibold transition portrait:h-[72px] portrait:px-10 portrait:text-3xl ${
                auto ? "bg-white text-slate-900 shadow-[0_2px_8px_rgba(15,23,42,0.18)]" : "text-slate-600 hover:text-slate-900"
              }`}
            >
              Auto
            </button>
          )}
          {langs.map((l) => (
            <button
              key={l.code}
              onClick={() => onLang(l.code)}
              aria-pressed={!auto && lang === l.code}
              className={`h-12 rounded-full px-7 text-xl font-semibold transition portrait:h-[72px] portrait:px-10 portrait:text-3xl ${
                !auto && lang === l.code ? "bg-white text-slate-900 shadow-[0_2px_8px_rgba(15,23,42,0.18)]" : "text-slate-600 hover:text-slate-900"
              }`}
            >
              {l.label}
            </button>
          ))}
        </div>
      </div>
    );
  }
  return (
    <div className="flex gap-1 rounded-full bg-slate-200/70 p-1" role="group" aria-label="Language">
      {autoAvailable && (
        <button
          onClick={onAuto}
          aria-pressed={auto}
          className={`h-10 rounded-full px-4 text-[15px] font-semibold portrait:h-12 portrait:text-lg ${
            auto ? "bg-white text-slate-900 shadow-[0_1px_4px_rgba(15,23,42,0.2)]" : "text-slate-600"
          }`}
        >
          Auto
        </button>
      )}
      {langs.map((l) => (
        <button
          key={l.code}
          onClick={() => onLang(l.code)}
          aria-pressed={!auto && lang === l.code}
          className={`h-10 rounded-full px-4 text-[15px] font-semibold portrait:h-12 portrait:text-lg ${
            !auto && lang === l.code ? "bg-white text-slate-900 shadow-[0_1px_4px_rgba(15,23,42,0.2)]" : "text-slate-600"
          }`}
        >
          {l.code === "en" ? "EN" : l.label}
        </button>
      ))}
    </div>
  );
}

/** A few things to say, as tappable cards (bigger and clearer than small chips). */
export function SuggestionCards({ samples, label, onSay }: { samples: string[]; label: string; onSay: (s: string) => void }) {
  return (
    <div className="flex flex-col gap-3">
      <span className="text-sm font-semibold uppercase tracking-[0.14em] text-slate-500 portrait:text-lg">{label}</span>
      <div className="grid gap-3 sm:grid-cols-2">
        {samples.map((s) => (
          <button
            key={s}
            onClick={() => onSay(s)}
            className="group flex min-h-[76px] items-center gap-4 rounded-2xl bg-white px-5 py-3 text-left shadow-[0_1px_2px_rgba(15,23,42,0.06),0_8px_24px_-12px_rgba(15,23,42,0.18)] ring-1 ring-slate-900/5 transition hover:-translate-y-0.5 hover:ring-blue-300 active:translate-y-0 portrait:min-h-[112px] portrait:gap-6 portrait:px-8"
          >
            <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-blue-50 text-blue-600 portrait:h-16 portrait:w-16">
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M21 12a8 8 0 0 1-11.5 7.2L4 20l1-4.6A8 8 0 1 1 21 12z" />
              </svg>
            </span>
            <span className="text-lg font-medium leading-snug text-slate-900 portrait:text-3xl">{s}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

/** A small picture for what the detail is about, so the row reads at a glance. */
function ChipIcon({ slot }: { slot: string }) {
  const common = { width: 20, height: 20, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 2, strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": true } as const;
  if (slot === "destination")
    return (
      <svg {...common}>
        <path d="M12 21s7-6.2 7-11a7 7 0 1 0-14 0c0 4.8 7 11 7 11z" />
        <circle cx="12" cy="10" r="2.5" />
      </svg>
    );
  if (slot === "passengers")
    return (
      <svg {...common}>
        <circle cx="9" cy="8" r="3.2" />
        <path d="M3 20c0-3.3 2.7-6 6-6s6 2.7 6 6" />
        <path d="M16 5.2a3.2 3.2 0 0 1 0 5.6M18 14.4c1.8.8 3 2.6 3 5.6" />
      </svg>
    );
  if (slot === "date_time")
    return (
      <svg {...common}>
        <circle cx="12" cy="12" r="8.5" />
        <path d="M12 7.5V12l3 2" />
      </svg>
    );
  return (
    <svg {...common}>
      <circle cx="12" cy="12" r="3" />
    </svg>
  );
}

export function Chips({ view, t, onTap }: { view: ViewModel; t: Strings; onTap: Tap }) {
  if (!view.chips.length) return null;
  return (
    <div className="flex flex-col gap-3">
      <span className={eyebrow}>{t.details}</span>
      <div className="flex flex-wrap gap-2.5">
        {view.chips.map((c) => (
          <button
            key={c.slot}
            onClick={() => onTap("chip", c.slot)}
            className="group flex min-h-[60px] items-center gap-3 rounded-2xl bg-white py-2 pl-3 pr-4 text-left shadow-[0_1px_2px_rgba(15,23,42,0.06)] ring-1 ring-slate-900/10 transition hover:ring-blue-300 active:scale-[0.98] portrait:min-h-[84px] portrait:gap-4 portrait:pl-4"
          >
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-blue-50 text-blue-600 portrait:h-14 portrait:w-14 [&>svg]:portrait:h-7 [&>svg]:portrait:w-7">
              <ChipIcon slot={c.slot} />
            </span>
            <span className="flex flex-col leading-tight">
              <span className="text-[13px] font-medium text-slate-500 portrait:text-lg">{c.label}</span>
              <strong className="text-xl font-semibold text-slate-900 portrait:text-3xl">{c.value}</strong>
            </span>
            <svg className="ml-1 text-slate-300 transition group-hover:text-blue-500" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
              <path d="M4 20h4L19 9l-4-4L4 16z" />
            </svg>
          </button>
        ))}
      </div>
    </div>
  );
}

const LINE_COLOUR: Record<string, string> = { blue: "bg-blue-600", green: "bg-emerald-600", yellow: "bg-amber-400" };

/** How to get there by metro: from, to, each leg on its line's colour, and the fare. The facts come from the metro data, never from the model. */
export function RouteCardView({ route }: { route: NonNullable<ViewModel["route"]> }) {
  return (
    <section aria-label="Route" className="mb-5 rounded-3xl bg-white p-6 shadow-[0_1px_2px_rgba(15,23,42,0.06),0_10px_28px_-14px_rgba(15,23,42,0.22)] ring-1 ring-slate-900/10 portrait:p-8">
      <div className="flex items-center justify-between gap-4">
        <h2 className="m-0 text-2xl font-semibold portrait:text-4xl">
          {route.from} <span aria-hidden="true">→</span> {route.to}
        </h2>
        <span className="text-3xl font-bold portrait:text-5xl">{inr(route.fare)}</span>
      </div>
      <ol className="m-0 mt-4 flex list-none flex-col gap-3 p-0">
        {route.steps.map((s, i) => (
          <li key={i} className="flex items-start gap-3 text-lg portrait:text-2xl">
            <span className={`mt-2 h-3 w-3 shrink-0 rounded-full ${LINE_COLOUR[s.line] ?? "bg-slate-400"}`} aria-hidden="true" />
            <span>{s.text}</span>
          </li>
        ))}
      </ol>
    </section>
  );
}

/** More cards than this are shown as a grid of small tiles (the station list), fewer as big choice cards (the tickets). */
const MANY = 6;

/** A product's picture. They are the shop's own files, already small, so they are shown as they are. */
function Picture({ src, className }: { src: string; className: string }) {
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={src} alt="" className={`shrink-0 rounded-2xl bg-slate-50 object-contain ${className}`} />;
}

/** One product on its own, when the shop wrote or pictured something about it: large, with its selling points. */
function ProductFocus({ card, t, onTap }: { card: Card; t: Strings; onTap: Tap }) {
  return (
    <section className="flex flex-col gap-4 rounded-3xl bg-white p-6 shadow-[0_1px_2px_rgba(15,23,42,0.06),0_10px_28px_-14px_rgba(15,23,42,0.22)] ring-1 ring-slate-900/10 portrait:p-9">
      <div className="flex gap-6 portrait:flex-col">
        {card.picture && <Picture src={card.picture} className="h-64 w-64 portrait:h-[420px] portrait:w-full" />}
        <div className="flex min-w-0 flex-1 flex-col gap-3">
          <h2 className="m-0 text-3xl font-bold leading-tight portrait:text-5xl">{card.title}</h2>
          {card.price !== undefined && <span className="text-4xl font-bold tracking-tight portrait:text-6xl">{inr(card.price)}</span>}
          {card.goodFor && <span className="w-fit rounded-full bg-blue-50 px-3 py-1 text-[15px] font-semibold text-blue-700 portrait:text-xl">{card.goodFor}</span>}
          {card.points && (
            <ul className="m-0 list-disc pl-5 text-lg leading-relaxed portrait:text-2xl">
              {card.points.map((p) => (
                <li key={p}>{p}</li>
              ))}
            </ul>
          )}
        </div>
      </div>
      {card.description && <p className="m-0 text-lg leading-relaxed text-slate-600 portrait:text-2xl">{card.description}</p>}
      {card.subtitle && <p className="m-0 text-[15px] leading-relaxed text-slate-500 portrait:text-xl">{card.subtitle}</p>}
      <button onClick={() => onTap("option", card.id)} className={`${primary} h-16 text-xl portrait:h-24 portrait:text-3xl`}>
        {t.choose} {card.title}
      </button>
    </section>
  );
}

export function BrowseScreen({ view, t, onTap }: { view: ViewModel; t: Strings; onTap: Tap }) {
  const [only] = view.cards;
  if (view.cards.length === 1 && only && (only.picture || only.points || only.description))
    return (
      <div className="flex flex-col gap-6">
        <Chips view={view} t={t} onTap={onTap} />
        <ProductFocus card={only} t={t} onTap={onTap} />
      </div>
    );
  return (
    <div className="flex flex-col gap-6">
      <Chips view={view} t={t} onTap={onTap} />
      {view.cards.length > MANY && (
        // A long list (all the stations): compact tiles, many at once, instead of one tall row each.
        <div className="grid grid-cols-2 gap-3 landscape:xl:grid-cols-3 portrait:grid-cols-3">
          {view.cards.map((c) => (
            <button
              key={c.id}
              onClick={() => onTap("option", c.id)}
              className="flex min-h-[76px] flex-col justify-center gap-0.5 rounded-2xl bg-white px-4 py-3 text-left shadow-[0_1px_2px_rgba(15,23,42,0.06)] ring-1 ring-slate-900/10 transition hover:-translate-y-0.5 hover:ring-blue-400 active:translate-y-0 portrait:min-h-[104px] portrait:px-5"
            >
              <span className="text-lg font-semibold leading-snug portrait:text-2xl">{c.title}</span>
              {c.price !== undefined && <span className="text-[15px] font-medium text-slate-500 portrait:text-xl">{inr(c.price)}</span>}
            </button>
          ))}
        </div>
      )}
      {view.cards.length > 0 && view.cards.length <= MANY && (
        <div className="flex flex-col gap-4" role="list">
          {view.cards.map((c, i) => (
            <button
              key={c.id}
              role="listitem"
              onClick={() => onTap("option", c.id)}
              className={`group flex min-h-[116px] items-center gap-5 rounded-3xl bg-white px-6 py-4 text-left shadow-[0_1px_2px_rgba(15,23,42,0.06),0_10px_28px_-14px_rgba(15,23,42,0.22)] transition hover:-translate-y-0.5 hover:ring-blue-500 active:translate-y-0 portrait:min-h-[148px] portrait:gap-7 portrait:px-9 ${
                i === 0 ? "ring-2 ring-blue-600" : "ring-1 ring-slate-900/10"
              }`}
            >
              <span
                aria-hidden="true"
                className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full border-2 transition portrait:h-14 portrait:w-14 ${
                  i === 0 ? "border-blue-600 bg-blue-600 text-white" : "border-slate-300 text-transparent group-hover:border-blue-500 group-hover:text-blue-500"
                }`}
              >
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M5 12.5l4.5 4.5L19 7.5" />
                </svg>
              </span>
              {c.picture && <Picture src={c.picture} className="h-24 w-24 portrait:h-32 portrait:w-32" />}
              <span className="flex min-w-0 flex-1 flex-col gap-1">
                {c.badges?.[0] && (
                  <span
                    className={`w-fit rounded-full px-2.5 py-0.5 text-[12px] font-semibold uppercase tracking-wider portrait:text-base ${
                      i === 0 ? "bg-blue-50 text-blue-700" : "bg-slate-100 text-slate-600"
                    }`}
                  >
                    {c.badges[0]}
                  </span>
                )}
                <span className="text-2xl font-semibold leading-snug portrait:text-4xl">{c.title}</span>
                {c.subtitle && <span className="text-[16px] leading-snug text-slate-500 portrait:text-2xl">{c.subtitle}</span>}
              </span>
              {c.price !== undefined && <span className="shrink-0 text-4xl font-bold tracking-tight portrait:text-6xl">{inr(c.price)}</span>}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/**
 * What the screen shows while the assistant is still asking (nothing to choose yet): its question, large, and a few
 * things to say. Without it the main area was blank after a greeting, so the kiosk looked stuck.
 */
export function PromptScreen({
  view,
  t,
  text,
  samples,
  onTap,
  onSay,
}: {
  view: ViewModel;
  t: Strings;
  text: string;
  samples: string[];
  onTap: Tap;
  onSay: (s: string) => void;
}) {
  return (
    <div className="flex flex-col gap-6">
      <Chips view={view} t={t} onTap={onTap} />
      <h2 className="m-0 text-4xl font-bold leading-tight portrait:text-6xl">{text}</h2>
      {view.ask?.length ? (
        <div className="flex flex-col gap-3">
          <span className={eyebrow}>{t.tapOne}</span>
          <div className="grid grid-cols-3 gap-3 portrait:grid-cols-1">
            {view.ask.map((o) => (
              <button
                key={o.id}
                onClick={() => onTap("option", o.id)}
                className="flex min-h-[88px] items-center justify-center rounded-2xl border-[1.5px] border-gray-300 bg-white px-5 py-3 text-center text-2xl font-semibold hover:border-blue-600 portrait:min-h-[120px] portrait:text-4xl"
              >
                {o.label}
              </button>
            ))}
          </div>
        </div>
      ) : (
        <SuggestionCards samples={samples} label={t.trySaying} onSay={onSay} />
      )}
    </div>
  );
}

export function RecoveryScreen({ view, t, heard, onTap }: { view: ViewModel; t: Strings; heard: string; onTap: Tap }) {
  return (
    <div className="flex flex-1 flex-col gap-6">
      <div className="flex flex-col gap-1">
        <h2 className="m-0 text-3xl font-bold portrait:text-5xl">{t.didYouMean}</h2>
        {heard && (
          <p className="m-0 text-lg text-gray-500 portrait:text-2xl">
            {t.iHeard}: “{heard}”
          </p>
        )}
      </div>
      <div className="grid grid-cols-2 gap-3 portrait:grid-cols-1">
        {(view.options ?? []).map((o, i) => (
          <button
            key={o.id}
            onClick={() => onTap("option", o.id)}
            className={`flex h-[88px] items-center rounded-2xl bg-white px-6 text-2xl font-semibold portrait:h-[120px] portrait:text-4xl ${
              i === 0 ? "border-2 border-blue-600" : "border-[1.5px] border-gray-300"
            }`}
          >
            {o.label}
          </button>
        ))}
      </div>
      <div className="mt-auto flex items-center justify-between rounded-2xl bg-gray-100 px-6 py-5">
        <span className="text-lg portrait:text-2xl">{t.noneOfThese}</span>
        <button onClick={() => onTap("button", TAP.staff)} className="h-14 rounded-full bg-neutral-900 px-6 text-lg font-semibold text-white">
          {t.callStaff}
        </button>
      </div>
    </div>
  );
}

const stepper = "flex h-10 w-10 items-center justify-center rounded-full border-[1.5px] border-gray-300 bg-white text-xl font-semibold portrait:h-16 portrait:w-16 portrait:text-3xl";

/** One line of an order of several products, with its own less, more and remove. */
function EditableLine({ line, t, onTap }: { line: CartLine; t: Strings; onTap: Tap }) {
  const key = line.key ?? line.id;
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-xl portrait:text-2xl">
      {line.picture && <Picture src={line.picture} className="h-16 w-16 portrait:h-24 portrait:w-24" />}
      <span className="min-w-0 flex-1">{line.label}</span>
      <span className="font-semibold">{inr(line.unitPrice * line.qty)}</span>
      <span className="flex w-full items-center gap-2">
        <button aria-label={`${t.oneLess}: ${line.label}`} onClick={() => onTap("button", lineTap("less", key))} className={stepper}>
          −
        </button>
        <span className="w-8 text-center font-semibold">{line.qty}</span>
        <button aria-label={`${t.oneMore}: ${line.label}`} onClick={() => onTap("button", lineTap("more", key))} className={stepper}>
          +
        </button>
        <button onClick={() => onTap("button", lineTap("remove", key))} className="ml-auto h-10 px-3 text-base font-medium text-gray-600 underline portrait:h-16 portrait:text-xl">
          {t.removeLine}
        </button>
      </span>
    </div>
  );
}

/** Under the choices, while an order of several products is being put together: what is in it, and the way to finish. */
export function OrderBar({ view, t, onTap }: { view: ViewModel; t: Strings; onTap: Tap }) {
  return (
    <section aria-label={t.order} className="mt-5 flex shrink-0 flex-wrap items-center gap-3 rounded-2xl bg-white px-5 py-4 ring-1 ring-slate-900/10">
      <h2 className={`m-0 ${eyebrow}`}>{t.order}</h2>
      <ul className="m-0 flex min-w-0 flex-1 list-none flex-wrap gap-2 p-0">
        {view.cart.map((l) => (
          <li key={l.key ?? l.id} className="flex items-center gap-1 rounded-full bg-gray-100 py-1 pl-4 pr-1 text-base portrait:text-xl">
            <span>
              {l.qty > 1 ? `${l.qty} × ` : ""}
              {l.label}
            </span>
            <button aria-label={`${t.removeLine}: ${l.label}`} onClick={() => onTap("button", lineTap("remove", l.key ?? l.id))} className="h-8 w-8 rounded-full text-xl leading-none text-gray-600 portrait:h-12 portrait:w-12">
              ×
            </button>
          </li>
        ))}
      </ul>
      <button onClick={() => onTap("button", TAP.checkout)} className={`${primary} h-14 px-7 text-lg portrait:h-20 portrait:text-2xl`}>
        {t.thatsAll} · {inr(view.total)}
      </button>
    </section>
  );
}

function CartSummary({ cart, totalValue, t, onTap }: { cart: CartLine[]; totalValue: number; t: Strings; onTap?: Tap }) {
  return (
    <section className="flex flex-col gap-4 rounded-2xl border-[1.5px] border-gray-300 p-6">
      <h2 className={`m-0 ${eyebrow}`}>{t.order}</h2>
      {cart.map((l) =>
        onTap ? (
          <EditableLine key={l.key ?? l.id} line={l} t={t} onTap={onTap} />
        ) : (
          <div key={l.key ?? l.id} className="flex items-center justify-between gap-3 text-xl portrait:text-2xl">
            {l.picture && <Picture src={l.picture} className="h-16 w-16 portrait:h-24 portrait:w-24" />}
            <span className="min-w-0 flex-1">
              {l.label}
              {l.qty > 1 ? ` × ${l.qty}` : ""}
            </span>
            <span>{inr(l.unitPrice * l.qty)}</span>
          </div>
        ),
      )}
      <div className="flex items-baseline justify-between border-t border-gray-200 pt-4">
        <span className="text-xl font-semibold">{t.total}</span>
        <span className="text-4xl font-bold portrait:text-6xl">{inr(totalValue)}</span>
      </div>
    </section>
  );
}

export function ConfirmScreen({ view, t, onTap }: { view: ViewModel; t: Strings; onTap: Tap }) {
  const offer = view.state === "UPSELL" ? view.cards[0] : undefined;
  return (
    <div className="flex flex-1 flex-col gap-5">
      <Chips view={view} t={t} onTap={onTap} />
      <div className="grid grid-cols-2 gap-5 portrait:grid-cols-1">
        <CartSummary cart={view.cart} totalValue={view.total} t={t} onTap={view.several ? onTap : undefined} />
        {offer && (
          <section className="flex flex-col gap-3 rounded-2xl bg-gray-100 p-6">
            <h2 className={`m-0 ${eyebrow}`}>{t.oneAddOn}</h2>
            <span className="text-2xl font-semibold portrait:text-3xl">{offer.title}</span>
            {offer.subtitle && <span className="text-[17px] leading-snug text-gray-500 portrait:text-xl">{offer.subtitle}</span>}
            <div className="mt-auto flex gap-2.5">
              <button onClick={() => onTap("button", TAP.addonYes)} className={`${secondary} h-14 flex-1 text-lg`}>
                {t.add} +{inr(offer.price ?? 0)}
              </button>
              <button onClick={() => onTap("button", TAP.addonNo)} className="h-14 flex-1 rounded-2xl border-[1.5px] border-gray-300 text-lg font-semibold">
                {t.noThanks}
              </button>
            </div>
          </section>
        )}
      </div>
      {view.state === "CONFIRM" && (
        <>
          <div className="mt-auto flex gap-3 portrait:flex-col">
            <button onClick={() => onTap("button", TAP.yes)} className={`${primary} h-20 flex-[2] text-2xl portrait:h-28 portrait:flex-none portrait:text-4xl`}>
              {t.yesPay} {inr(view.total)}
            </button>
            <button onClick={() => onTap("button", TAP.no)} className={`${secondary} h-20 flex-1 text-xl portrait:h-24 portrait:flex-none portrait:text-3xl`}>
              {view.several ? t.addMore : t.noChange}
            </button>
          </div>
          <p className="m-0 text-[15px] text-gray-500 portrait:text-center portrait:text-xl">{t.clearYes}</p>
        </>
      )}
    </div>
  );
}

export function CompareScreen({ view, t, onTap }: { view: ViewModel; t: Strings; onTap: Tap }) {
  const cmp = view.compare;
  if (!cmp) return <BrowseScreen view={view} t={t} onTap={onTap} />;
  return (
    <div className="flex flex-1 flex-col gap-5">
      <Chips view={view} t={t} onTap={onTap} />
      <table className="w-full border-collapse text-lg portrait:text-2xl">
        <thead>
          <tr>
            <th scope="col" className="w-1/3" />
            {cmp.columns.map((c) => (
              <th key={c} scope="col" className="px-4 pb-3 text-left text-2xl font-bold portrait:text-3xl">
                {c}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {cmp.rows.map((r) => (
            <tr key={r.label} className="border-t border-gray-200">
              <th scope="row" className="py-3.5 text-left font-medium text-gray-500">
                {r.label}
              </th>
              {r.values.map((v, i) => (
                <td key={i} className="px-4 py-3.5">
                  {v}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      {cmp.reason && <p className="m-0 text-lg text-gray-600 portrait:text-2xl">{cmp.reason}</p>}
      <div className="mt-auto flex gap-3 portrait:flex-wrap">
        {view.cards.map((c, i) => (
          <button
            key={c.id}
            onClick={() => onTap("option", c.id)}
            className={`${i === 0 ? primary : secondary} h-16 flex-1 text-xl portrait:h-24 portrait:text-2xl`}
          >
            {t.choose} {c.title}
          </button>
        ))}
        <button onClick={() => onTap("button", TAP.staff)} className={`${quiet} h-16 px-5 text-lg portrait:h-20 portrait:w-full`}>
          {t.holdCallStaff}
        </button>
      </div>
    </div>
  );
}

/** Not a real QR: a fixed pattern labelled DEMO, so nobody can try to pay it. */
function DemoQr({ size }: { size: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 29 29" role="img" aria-label="Demo QR placeholder, cannot be paid">
      <rect width="29" height="29" fill="#FFFFFF" />
      <path fill="#171717" d="M1 1h7v7H1zM2 2v5h5V2zM3 3h3v3H3zM21 1h7v7h-7zM22 2v5h5V2zM23 3h3v3h-3zM1 21h7v7H1zM2 22v5h5v-5zM3 23h3v3H3z" />
      <path
        fill="#171717"
        d="M10 1h1v2h-1zM12 2h2v1h-2zM15 1h1v3h-1zM17 2h2v2h-2zM10 5h2v2h-2zM13 5h1v3h-1zM16 6h3v1h-3zM10 9h3v1h-3zM14 9h1v2h-1zM17 9h2v1h-2zM20 9h1v3h-1zM23 10h3v1h-3zM1 10h2v1H1zM4 10h1v2H4zM6 11h2v1H6zM2 13h3v1H2zM7 13h2v2H7zM11 12h2v2h-2zM15 12h3v1h-3zM22 13h2v2h-2zM26 12h2v1h-2zM1 16h1v2H1zM4 16h3v1H4zM9 16h2v1H9zM13 15h1v3h-1zM16 16h2v2h-2zM20 15h1v1h-1zM24 16h3v1h-3zM10 19h3v1h-3zM15 19h1v2h-1zM18 19h3v1h-3zM23 19h1v3h-1zM26 19h2v2h-2zM10 22h1v3h-1zM12 23h3v1h-3zM17 22h2v2h-2zM21 23h1v1h-1zM25 23h3v1h-3zM11 26h2v2h-2zM15 26h3v1h-3zM20 26h2v2h-2zM24 26h1v2h-1zM27 26h1v1h-1z"
      />
    </svg>
  );
}

export function PayScreen({ view, t, orderId, onTap }: { view: ViewModel; t: Strings; orderId?: string; onTap: Tap }) {
  // The demo's code is a fixed picture that cannot be scanned, so nobody can try to pay it. A real payment page is drawn as a real QR code.
  const method = view.pay?.method ?? "demo";
  const back = (
    <button onClick={() => onTap("button", TAP.back)} className={`${secondary} h-16 px-7 text-xl portrait:h-24 portrait:text-3xl`}>
      {t.back}
    </button>
  );
  const pill = (text: string) => <div className="flex h-11 items-center gap-2.5 rounded-full bg-neutral-900 px-5 text-base font-semibold text-white portrait:h-14 portrait:text-xl">{text}</div>;
  const actions = "mt-auto flex gap-3 portrait:w-full portrait:flex-col";
  const card = "flex flex-col items-center gap-3 rounded-3xl border-[1.5px] border-gray-300 p-6 portrait:p-10";
  const amount = <span className="text-3xl font-bold portrait:text-6xl">{inr(view.total)}</span>;
  if (method === "counter") {
    return (
      <div className="flex flex-1 flex-col items-center gap-6">
        {pill(t.payAtCounter)}
        <div className={card}>
          <span className="font-mono text-5xl font-bold portrait:text-7xl">{orderId}</span>
          {amount}
          <span className="max-w-[320px] text-center text-gray-600 portrait:max-w-[480px] portrait:text-2xl">{t.showOrderNumber}</span>
        </div>
        <div className={actions}>
          <button onClick={() => onTap("button", TAP.atCounter)} className={`${primary} h-16 px-9 text-xl portrait:h-28 portrait:text-3xl`}>
            {t.gotIt}
          </button>
          {back}
        </div>
      </div>
    );
  }
  const ref = view.paymentQr;
  if (!ref) return <div className="flex flex-1 items-center justify-center text-2xl text-gray-500 portrait:text-4xl">{t.payNotReady}</div>;
  const real = method === "stripe";
  const code = (size: number) => (real ? <QrCode text={ref} size={size} label={t.scanToPay} /> : <DemoQr size={size} />);
  return (
    <div className="flex flex-1 flex-col items-center gap-6">
      {pill(!real ? t.demoNoMoney : view.pay?.test ? t.testPayment : t.scanToPay)}
      <div className={card}>
        <div className="portrait:hidden">{code(240)}</div>
        <div className="hidden portrait:block">{code(420)}</div>
        {amount}
        <span className="max-w-[280px] break-all text-center font-mono text-xs text-gray-500 portrait:max-w-[420px] portrait:text-base">
          {orderId}
          {real ? "" : ` · ${ref}`}
        </span>
        {real && <span role="status" className="text-gray-600 portrait:text-2xl">{t.waitingPayment}</span>}
      </div>
      <div className={actions}>
        {!real && (
          <button onClick={() => onTap("button", TAP.paySuccess)} className={`${primary} h-16 px-9 text-xl portrait:h-28 portrait:text-3xl`}>
            {t.simulatePay}
          </button>
        )}
        {back}
      </div>
    </div>
  );
}

export function BillScreen({ view, t, orderId, onTap }: { view: ViewModel; t: Strings; orderId?: string; onTap: Tap }) {
  const [digits, setDigits] = useState("");
  const [byEmail, setByEmail] = useState(false);
  const masked = digits.length <= 4 ? digits : digits.slice(0, 2) + "•".repeat(digits.length - 4) + digits.slice(-2);
  const press = (d: string) => setDigits((v) => (v.length < 10 ? v + d : v));
  // A counter with a receipt printer prints each order once, as soon as its receipt is on screen.
  const autoPrint = view.receipt?.autoPrint === true;
  const printed = useRef<string>(undefined);
  useEffect(() => {
    if (!autoPrint || !orderId || printed.current === orderId) return;
    const timer = setTimeout(() => {
      printed.current = orderId;
      window.print();
    }, 700);
    return () => clearTimeout(timer);
  }, [autoPrint, orderId]);
  return (
    <div className="grid flex-1 grid-cols-2 gap-5 portrait:grid-cols-1">
      <section className="flex flex-col gap-3 rounded-2xl border-[1.5px] border-gray-300 p-6 text-[17px] portrait:text-2xl">
        <div className="flex items-baseline justify-between">
          <h2 className="m-0 text-2xl font-bold">{t.receipt}</h2>
          {orderId && <span className="text-sm text-gray-500 portrait:text-lg">{orderId}</span>}
        </div>
        <span className="text-sm text-gray-500 portrait:text-lg">{t.sampleReceipt}</span>
        {view.cart.map((l) => (
          <div key={l.key ?? l.id} className="flex items-center justify-between gap-3 border-t border-gray-200 pt-3">
            {l.picture && <Picture src={l.picture} className="h-12 w-12 portrait:h-16 portrait:w-16" />}
            <span className="min-w-0 flex-1">
              {l.label}
              {l.qty > 1 ? ` × ${l.qty}` : ""}
            </span>
            <span>{inr(l.unitPrice * l.qty)}</span>
          </div>
        ))}
        <div className="flex justify-between text-gray-500">
          <span>{t.gstin}</span>
          <span>00AAAAA0000A0Z0</span>
        </div>
        <div className="flex justify-between border-t border-gray-200 pt-3 text-2xl font-bold">
          <span>{view.receipt?.free ? t.nothingToPay : view.receipt?.unpaid ? t.toBePaid : t.totalPaid}</span>
          <span>{inr(view.total)}</span>
        </div>
        {view.receipt?.url && (
          <div className="flex items-center gap-4">
            <QrCode text={view.receipt.url} size={120} label={t.receiptOnPhone} />
            <span className="text-base text-gray-600 portrait:text-xl">{t.receiptOnPhone}</span>
          </div>
        )}
        <button onClick={() => window.print()} className={`${secondary} mt-auto h-14 text-lg`}>
          {t.print}
        </button>
      </section>

      <section className="flex flex-col gap-3 rounded-2xl bg-gray-100 p-6">
        {view.receipt?.failed && <p role="alert" className="font-semibold text-red-700 portrait:text-xl">{t.sendFailed}</p>}
        {byEmail && view.receipt?.email ? (
          <EmailPad t={t} onSend={(address) => onTap("button", emailTap(address))} onSkip={() => onTap("button", TAP.skipBill)} />
        ) : view.receipt?.noPhone ? (
          <button onClick={() => onTap("button", TAP.done)} className={`${primary} h-14 text-lg portrait:h-20 portrait:text-2xl`}>{t.gotIt}</button>
        ) : (
          <>
        <label className="flex flex-col gap-1.5">
          <span className="text-[15px] font-semibold text-gray-600 portrait:text-xl">{t.phoneOptional}</span>
          <input
            readOnly
            value={masked}
            aria-label={t.phoneOptional}
            className="h-14 rounded-xl border-2 border-blue-600 bg-white px-4 text-2xl font-semibold tracking-widest portrait:h-20 portrait:text-4xl"
          />
        </label>
        <div className="grid grid-cols-3 gap-2">
          {["1", "2", "3", "4", "5", "6", "7", "8", "9"].map((d) => (
            <button key={d} onClick={() => press(d)} className="h-[52px] rounded-xl bg-white text-2xl font-semibold portrait:h-20 portrait:text-3xl">
              {d}
            </button>
          ))}
          <button onClick={() => setDigits("")} className="h-[52px] rounded-xl text-base font-semibold portrait:h-20 portrait:text-xl">
            {t.clear}
          </button>
          <button onClick={() => press("0")} className="h-[52px] rounded-xl bg-white text-2xl font-semibold portrait:h-20 portrait:text-3xl">
            0
          </button>
          <button
            onClick={() => setDigits((v) => v.slice(0, -1))}
            aria-label={t.deleteDigit}
            className="flex h-[52px] items-center justify-center rounded-xl portrait:h-20"
          >
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="#171717" strokeWidth="2" aria-hidden="true">
              <path d="M21 5H9l-6 7 6 7h12z" />
              <path d="M13 9l5 6M18 9l-5 6" />
            </svg>
          </button>
        </div>
        <div className="flex gap-2">
          <button
            disabled={digits.length !== 10}
            onClick={() => onTap("button", phoneTap(digits))}
            className={`${primary} h-14 flex-[2] text-lg portrait:h-20 portrait:text-2xl`}
          >
            {t.sendReceipt}
          </button>
          <button onClick={() => onTap("button", TAP.skipBill)} className={`${secondary} h-14 flex-1 text-lg portrait:h-20 portrait:text-2xl`}>
            {t.skip}
          </button>
        </div>
          </>
        )}
        {view.receipt?.email && (
          <button onClick={() => setByEmail((v) => !v)} className={`${secondary} h-12 text-lg portrait:h-16 portrait:text-xl`}>
            {byEmail ? t.phoneReceipt : t.emailReceipt}
          </button>
        )}
        {(!view.receipt?.noPhone || (byEmail && view.receipt?.email)) && (
          <span className="text-sm text-gray-500 portrait:text-lg">{view.receipt?.whatsapp || view.receipt?.sms || (byEmail && view.receipt?.email) ? t.sendingReal : t.sendingSimulated}</span>
        )}
      </section>
    </div>
  );
}

/** A small keyboard on the screen for an email address: a counter has no keyboard of its own. */
function EmailPad({ t, onSend, onSkip }: { t: Strings; onSend: (address: string) => void; onSkip: () => void }) {
  const [text, setText] = useState("");
  const add = (c: string) => setText((v) => (v.length + c.length <= 80 ? v + c : v));
  const good = /^[^\s@]+@[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}$/.test(text);
  const key = "h-11 min-w-0 flex-1 rounded-lg bg-white text-lg font-semibold portrait:h-16 portrait:text-2xl";
  return (
    <>
      <label className="flex flex-col gap-1.5">
        <span className="text-[15px] font-semibold text-gray-600 portrait:text-xl">{t.yourEmail}</span>
        <input readOnly value={text} aria-label={t.yourEmail} className="h-14 rounded-xl border-2 border-blue-600 bg-white px-4 text-xl font-semibold portrait:h-20 portrait:text-3xl" />
      </label>
      {["1234567890", "qwertyuiop", "asdfghjkl", "zxcvbnm._-"].map((row) => (
        <div key={row} className="flex gap-1">
          {[...row].map((c) => <button key={c} onClick={() => add(c)} className={key}>{c}</button>)}
        </div>
      ))}
      <div className="flex gap-1">
        <button onClick={() => add("@")} className={key}>@</button>
        <button onClick={() => add("@gmail.com")} className={`${key} !flex-[3]`}>@gmail.com</button>
        <button onClick={() => add(".com")} className={`${key} !flex-[2]`}>.com</button>
        <button onClick={() => setText((v) => v.slice(0, -1))} aria-label={t.deleteDigit} className={`${key} !flex-[2]`}>⌫</button>
      </div>
      <div className="flex gap-2">
        <button disabled={!good} onClick={() => onSend(text)} className={`${primary} h-14 flex-[2] text-lg portrait:h-20 portrait:text-2xl`}>{t.sendReceipt}</button>
        <button onClick={onSkip} className={`${secondary} h-14 flex-1 text-lg portrait:h-20 portrait:text-2xl`}>{t.skip}</button>
      </div>
    </>
  );
}

export function HandoffScreen({
  view,
  t,
  lang,
  lastHeard,
  onTap,
}: {
  view: ViewModel;
  t: Strings;
  lang: LangCode;
  lastHeard: string;
  onTap: Tap;
}) {
  return (
    <div className="flex flex-1 gap-12 landscape:items-center portrait:flex-col">
      <div className="flex flex-1 flex-col gap-5">
        <h1 className="m-0 text-5xl font-bold leading-tight tracking-tight portrait:text-7xl">{t.staffComing}</h1>
        <p className="m-0 text-xl leading-relaxed text-gray-600 portrait:text-3xl">{t.staffWait}</p>
        <div className="flex gap-3 portrait:flex-col">
          <button onClick={() => onTap("button", TAP.staffCancel)} className={`${primary} h-16 px-7 text-xl portrait:h-28 portrait:text-3xl`}>
            {t.continueAssistant}
          </button>
          <button onClick={() => onTap("button", TAP.restart)} className={`${secondary} h-16 px-6 text-xl portrait:h-24 portrait:text-3xl`}>
            {t.startOver}
          </button>
        </div>
      </div>
      <section className="flex w-[420px] flex-col gap-3 rounded-3xl border-[1.5px] border-gray-300 p-7 text-lg portrait:w-full portrait:text-2xl">
        <h2 className={`m-0 ${eyebrow}`}>{t.forStaff}</h2>
        <div className="flex justify-between">
          <span className="text-gray-500">{t.language}</span>
          <span className="font-semibold">{languageName(lang)}</span>
        </div>
        {view.chips.map((c) => (
          <div key={c.slot} className="flex justify-between">
            <span className="text-gray-500">{c.label}</span>
            <span className="font-semibold">{c.value}</span>
          </div>
        ))}
        <div className="flex justify-between">
          <span className="text-gray-500">{t.stepReached}</span>
          <span className="font-semibold">{view.state}</span>
        </div>
        {lastHeard && (
          <div className="flex flex-col gap-1.5 border-t border-gray-200 pt-3">
            <span className="text-gray-500">{t.customerSaid}</span>
            <span className="italic">“{lastHeard}”</span>
          </div>
        )}
      </section>
    </div>
  );
}

/** Print-only receipt (hidden on screen). The kiosk itself is hidden when printing. */
export function PrintReceipt({ view, t, orderId }: { view: ViewModel; t: Strings; orderId?: string }) {
  return (
    <section className="hidden p-8 text-base text-black print:block">
      <h1 className="m-0 text-2xl font-bold">{t.receipt}</h1>
      <p className="m-0 mt-1 text-sm">
        {orderId ? `${orderId} · ` : ""}
        {t.sampleReceipt}
      </p>
      <table className="mt-4 w-full max-w-md border-collapse">
        <tbody>
          {view.cart.map((l) => (
            <tr key={l.key ?? l.id} className="border-t border-black">
              <td className="py-2">
                {l.label}
                {l.qty > 1 ? ` × ${l.qty}` : ""}
              </td>
              <td className="py-2 text-right">{inr(l.unitPrice * l.qty)}</td>
            </tr>
          ))}
          <tr className="border-t border-black">
            <td className="py-2">{t.gstin}</td>
            <td className="py-2 text-right">00AAAAA0000A0Z0</td>
          </tr>
          <tr className="border-t-2 border-black font-bold">
            <td className="py-2">{view.receipt?.free ? t.nothingToPay : view.receipt?.unpaid ? t.toBePaid : t.totalPaid}</td>
            <td className="py-2 text-right">{inr(view.total)}</td>
          </tr>
        </tbody>
      </table>
    </section>
  );
}
