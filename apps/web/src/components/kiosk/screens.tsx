"use client";

import { useEffect, useRef, useState } from "react";
import {
  BellRing,
  CheckCircle2,
  ChevronRight,
  CircleDot,
  Clock,
  Delete,
  MapPin,
  Mail,
  Minus,
  Pencil,
  Phone,
  Plus,
  Printer,
  ShoppingBag,
  Sparkles,
  MessageCircle,
  UserRound,
  Users,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { QrCode } from "./QrCode";
import type { CartLine, Card, FlowState, LangCode, ViewModel } from "@/core/types";
import { languageName, type Strings } from "./i18n";
import { TAP, lineTap, emailTap, phoneTap } from "./taps";

/**
 * Kiosk screens (tasks 2.3, 2.4, 2.7b). They only render the ViewModel and send taps;
 * prices, fares and what happens next come from the brain. Built on shadcn/ui (components/ui) with touch-sized controls.
 */

export type Tap = (kind: "option" | "chip" | "button", value: string) => void;

const inr = (n: number) => `₹${n.toLocaleString("en-IN")}`;

const panel = "rounded-3xl border border-border bg-card shadow-[0_1px_2px_rgba(15,23,42,0.05),0_12px_32px_-18px_rgba(15,23,42,0.25)]";
const eyebrow = "text-sm font-semibold uppercase tracking-wider text-muted-foreground portrait:text-lg";
/** A whole card that is pressed. */
const pressable = "transition hover:-translate-y-0.5 hover:border-primary/60 active:translate-y-0 active:scale-[0.995] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-primary/40";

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
  if (langs.length + (autoAvailable ? 1 : 0) < 2) return null; // one language is not a choice
  const one = (on: boolean) =>
    cn(
      "rounded-full font-semibold transition",
      large ? "h-12 px-7 text-xl portrait:h-[72px] portrait:px-10 portrait:text-3xl" : "h-10 px-4 text-[15px] portrait:h-12 portrait:text-lg",
      on ? "bg-card text-foreground shadow-[0_2px_8px_rgba(15,23,42,0.18)]" : "text-muted-foreground hover:text-foreground",
    );
  const group = (
    <div className={cn("inline-flex w-fit gap-1 rounded-full bg-muted p-1", large && "gap-1.5 p-1.5")} role="group" aria-label="Language">
      {autoAvailable && (
        <button type="button" onClick={onAuto} aria-pressed={auto} className={one(auto)}>
          Auto
        </button>
      )}
      {langs.map((l) => (
        <button type="button" key={l.code} onClick={() => onLang(l.code)} aria-pressed={!auto && lang === l.code} className={one(!auto && lang === l.code)}>
          {!large && l.code === "en" ? "EN" : l.label}
        </button>
      ))}
    </div>
  );
  if (!large) return group;
  return (
    <div className="flex flex-col gap-2.5">
      <span className={eyebrow}>Language</span>
      {group}
    </div>
  );
}

/** A few things to say, as tappable cards (bigger and clearer than small chips). */
export function SuggestionCards({ samples, label, onSay }: { samples: string[]; label: string; onSay: (s: string) => void }) {
  if (!samples.length) return null;
  return (
    <div className="flex flex-col gap-3">
      <span className={eyebrow}>{label}</span>
      <div className="grid gap-3 sm:grid-cols-2">
        {samples.map((s) => (
          <button
            type="button"
            key={s}
            onClick={() => onSay(s)}
            className={cn(panel, pressable, "flex min-h-[76px] items-center gap-4 rounded-2xl px-5 py-3 text-left portrait:min-h-[112px] portrait:gap-6 portrait:px-8")}
          >
            <span aria-hidden="true" className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary portrait:h-16 portrait:w-16">
              <MessageCircle className="h-5 w-5 portrait:h-8 portrait:w-8" />
            </span>
            <span className="text-lg font-medium leading-snug portrait:text-3xl">{s}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

const STEP_OF: Partial<Record<FlowState, number>> = { DISCOVER: 0, BROWSE: 0, COMPARE: 0, SEATS: 0, UPSELL: 1, CONFIRM: 1, PAY: 2, BILL: 3 };

/** Where the customer is in the purchase, so they know how much is left. */
export function Steps({ state, t }: { state: FlowState; t: Strings }) {
  const at = STEP_OF[state];
  if (at === undefined) return null;
  const names = [t.stepChoose, t.stepReview, t.stepPay, t.stepReceipt];
  return (
    <ol className="m-0 mb-4 flex shrink-0 list-none items-center gap-2 p-0 portrait:mb-7 portrait:gap-3" aria-label={t.stepsLabel}>
      {names.map((name, i) => (
        <li key={name} aria-current={i === at ? "step" : undefined} className="flex flex-1 flex-col gap-1.5">
          <span aria-hidden="true" className={cn("h-1.5 rounded-full portrait:h-2", i <= at ? "bg-primary" : "bg-muted")} />
          <span className={cn("text-sm portrait:text-lg", i === at ? "font-semibold text-foreground" : "text-muted-foreground")}>{name}</span>
        </li>
      ))}
    </ol>
  );
}

/** A small picture for what the detail is about, so the row reads at a glance. */
function ChipIcon({ slot }: { slot: string }) {
  const Icon = slot === "destination" ? MapPin : slot === "passengers" ? Users : slot === "date_time" ? Clock : CircleDot;
  return <Icon aria-hidden="true" className="h-5 w-5 shrink-0 text-primary portrait:h-7 portrait:w-7" />;
}

export function Chips({ view, t, onTap }: { view: ViewModel; t: Strings; onTap: Tap }) {
  if (!view.chips.length) return null;
  return (
    <div className="flex flex-col gap-2">
      <span className={eyebrow}>{t.details}</span>
      <div className="flex flex-wrap gap-2">
        {view.chips.map((c) => (
          <button
            type="button"
            key={c.slot}
            onClick={() => onTap("chip", c.slot)}
            className="group flex min-h-[48px] items-center gap-2.5 rounded-full border border-border bg-card py-1.5 pl-3.5 pr-4 text-left transition hover:border-primary/60 active:scale-[0.98] portrait:min-h-[72px] portrait:gap-3.5 portrait:px-6"
          >
            <ChipIcon slot={c.slot} />
            <span className="text-[15px] text-muted-foreground portrait:text-xl">{c.label}</span>
            <strong className="text-lg font-semibold portrait:text-2xl">{c.value}</strong>
            <Pencil aria-hidden="true" className="h-4 w-4 text-muted-foreground/50 group-hover:text-primary" />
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
    <section aria-label="Route" className={cn(panel, "mb-5 p-6 portrait:p-8")}>
      <div className="flex items-center justify-between gap-4">
        <h2 className="m-0 text-2xl font-semibold portrait:text-4xl">
          {route.from} <span aria-hidden="true">→</span> {route.to}
        </h2>
        <span className="text-3xl font-bold tabular-nums portrait:text-5xl">{inr(route.fare)}</span>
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
  return <img src={src} alt="" className={cn("shrink-0 rounded-2xl bg-muted object-contain", className)} />;
}

/** One product on its own, when the shop wrote or pictured something about it: large, with its selling points. */
function ProductFocus({ card, t, onTap }: { card: Card; t: Strings; onTap: Tap }) {
  return (
    <section className={cn(panel, "flex flex-col gap-3 p-5 portrait:gap-4 portrait:p-9")}>
      <div className="flex gap-6 portrait:flex-col">
        {card.picture && <Picture src={card.picture} className="h-56 w-56 portrait:h-[420px] portrait:w-full" />}
        <div className="flex min-w-0 flex-1 flex-col gap-3">
          {card.goodFor && (
            <span className="flex w-fit items-center gap-1.5 rounded-full bg-primary/10 px-3 py-1 text-[15px] font-semibold text-primary portrait:text-xl">
              <Sparkles aria-hidden="true" className="h-4 w-4" />
              {card.goodFor}
            </span>
          )}
          <h2 className="m-0 text-3xl font-bold leading-tight portrait:text-5xl">{card.title}</h2>
          {card.price !== undefined && <span className="text-4xl font-bold tabular-nums tracking-tight portrait:text-6xl">{inr(card.price)}</span>}
          {card.points && (
            <ul className="m-0 flex list-none flex-col gap-1.5 p-0 text-lg leading-snug portrait:text-2xl">
              {card.points.map((p) => (
                <li key={p} className="flex items-start gap-2.5">
                  <CheckCircle2 aria-hidden="true" className="mt-1 h-5 w-5 shrink-0 text-primary" />
                  {p}
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
      {card.description && <p className="m-0 text-lg leading-relaxed text-muted-foreground portrait:text-2xl">{card.description}</p>}
      {card.subtitle && <p className="m-0 text-[15px] leading-relaxed text-muted-foreground portrait:text-xl">{card.subtitle}</p>}
      {/* Held in view: a long description scrolls behind it. */}
      <Button size="touch" onClick={() => onTap("option", card.id)} className="sticky -bottom-3 z-10 shadow-lg landscape:h-14">
        {t.choose} {card.title}
      </Button>
    </section>
  );
}

export function BrowseScreen({ view, t, onTap }: { view: ViewModel; t: Strings; onTap: Tap }) {
  const [only] = view.cards;
  if (view.cards.length === 1 && only && (only.picture || only.points || only.description))
    return (
      <div className="flex flex-col gap-5">
        <Chips view={view} t={t} onTap={onTap} />
        <ProductFocus card={only} t={t} onTap={onTap} />
      </div>
    );
  return (
    <div className="flex flex-col gap-5">
      <Chips view={view} t={t} onTap={onTap} />
      {view.cards.length > 0 && <h2 className={cn("m-0", eyebrow)}>{t.tapOne}</h2>}
      {view.cards.length > MANY && (
        // A long list (all the stations): compact tiles, many at once, instead of one tall row each.
        <div className="grid grid-cols-2 gap-3 landscape:xl:grid-cols-3 portrait:grid-cols-3">
          {view.cards.map((c) => (
            <button
              type="button"
              key={c.id}
              onClick={() => onTap("option", c.id)}
              className={cn(panel, pressable, "flex min-h-[76px] flex-col justify-center gap-0.5 rounded-2xl px-4 py-3 text-left portrait:min-h-[104px] portrait:px-5")}
            >
              <span className="text-lg font-semibold leading-snug portrait:text-2xl">{c.title}</span>
              {c.price !== undefined && <span className="text-[15px] font-medium text-muted-foreground portrait:text-xl">{inr(c.price)}</span>}
            </button>
          ))}
        </div>
      )}
      {view.cards.length > 0 && view.cards.length <= MANY && (
        <ul className="m-0 flex list-none flex-col gap-3 p-0 portrait:gap-4">
          {view.cards.map((c) => (
            <li key={c.id}>
              <button
                type="button"
                onClick={() => onTap("option", c.id)}
                className={cn(panel, pressable, "group flex w-full min-h-[100px] items-center gap-5 px-5 py-3 text-left portrait:min-h-[148px] portrait:gap-7 portrait:px-8 portrait:py-4")}
              >
                {c.picture && <Picture src={c.picture} className="h-20 w-20 portrait:h-32 portrait:w-32" />}
                <span className="flex min-w-0 flex-1 flex-col gap-1">
                  {c.badges?.[0] && (
                    <span className="w-fit rounded-full bg-primary/10 px-2.5 py-0.5 text-xs font-semibold uppercase tracking-wider text-primary portrait:text-base">
                      {c.badges[0]}
                    </span>
                  )}
                  <span className="text-2xl font-semibold leading-snug portrait:text-4xl">{c.title}</span>
                  {c.subtitle && <span className="text-[16px] leading-snug text-muted-foreground portrait:text-2xl">{c.subtitle}</span>}
                </span>
                {c.price !== undefined && <span className="shrink-0 text-3xl font-bold tabular-nums tracking-tight portrait:text-5xl">{inr(c.price)}</span>}
                <span aria-hidden="true" className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-muted text-muted-foreground transition group-hover:bg-primary group-hover:text-primary-foreground portrait:h-14 portrait:w-14">
                  <ChevronRight className="h-6 w-6" />
                </span>
              </button>
            </li>
          ))}
        </ul>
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
      <h2 className="m-0 text-4xl font-bold leading-tight tracking-tight portrait:text-6xl">{text}</h2>
      {view.ask?.length ? (
        <div className="flex flex-col gap-3">
          <span className={eyebrow}>{t.tapOne}</span>
          <div className="grid grid-cols-3 gap-3 portrait:grid-cols-1">
            {view.ask.map((o) => (
              <button
                type="button"
                key={o.id}
                onClick={() => onTap("option", o.id)}
                className={cn(panel, pressable, "flex min-h-[88px] items-center justify-center rounded-2xl px-5 py-3 text-center text-2xl font-semibold portrait:min-h-[120px] portrait:text-4xl")}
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
          <p className="m-0 text-lg text-muted-foreground portrait:text-2xl">
            {t.iHeard}: “{heard}”
          </p>
        )}
      </div>
      <div className="grid grid-cols-2 gap-3 portrait:grid-cols-1">
        {(view.options ?? []).map((o, i) => (
          <button
            type="button"
            key={o.id}
            onClick={() => onTap("option", o.id)}
            className={cn(panel, pressable, "flex min-h-[88px] items-center justify-between gap-3 rounded-2xl px-6 text-left text-2xl font-semibold portrait:min-h-[120px] portrait:text-4xl", i === 0 && "border-2 border-primary")}
          >
            {o.label}
            <ChevronRight aria-hidden="true" className="h-6 w-6 shrink-0 text-muted-foreground" />
          </button>
        ))}
      </div>
      <div className="mt-auto flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-muted px-6 py-4">
        <span className="text-lg portrait:text-2xl">{t.noneOfThese}</span>
        <Button size="pill" onClick={() => onTap("button", TAP.staff)}>
          <UserRound aria-hidden="true" />
          {t.callStaff}
        </Button>
      </div>
    </div>
  );
}

const stepper = "h-10 w-10 rounded-full portrait:h-16 portrait:w-16 [&_svg]:size-5 portrait:[&_svg]:size-7";

/** One line of an order of several products, with its own less, more and remove. */
function EditableLine({ line, t, onTap }: { line: CartLine; t: Strings; onTap: Tap }) {
  const key = line.key ?? line.id;
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xl portrait:text-2xl">
      {line.picture && <Picture src={line.picture} className="h-14 w-14 portrait:h-24 portrait:w-24" />}
      <span className="min-w-40 flex-1 leading-snug">{line.label}</span>
      <span className="flex items-center gap-2">
        <Button type="button" variant="outline" size="icon" aria-label={`${t.oneLess}: ${line.label}`} onClick={() => onTap("button", lineTap("less", key))} className={stepper}>
          <Minus aria-hidden="true" />
        </Button>
        <span className="w-8 text-center font-semibold tabular-nums">{line.qty}</span>
        <Button type="button" variant="outline" size="icon" aria-label={`${t.oneMore}: ${line.label}`} onClick={() => onTap("button", lineTap("more", key))} className={stepper}>
          <Plus aria-hidden="true" />
        </Button>
      </span>
      <span className="min-w-24 text-right font-semibold tabular-nums">{inr(line.unitPrice * line.qty)}</span>
      <Button type="button" variant="ghost" onClick={() => onTap("button", lineTap("remove", key))} className="h-10 px-2 text-base text-muted-foreground portrait:h-16 portrait:text-xl">
        {t.removeLine}
      </Button>
    </div>
  );
}

/** Under the choices, while an order of several products is being put together: what is in it, and the way to finish. */
export function OrderBar({ view, t, onTap }: { view: ViewModel; t: Strings; onTap: Tap }) {
  return (
    <section aria-label={t.order} className={cn(panel, "flex shrink-0 flex-wrap items-center gap-3 rounded-2xl border-primary/40 px-4 py-3 shadow-lg")}>
      <h2 className={cn("m-0 flex items-center gap-2", eyebrow)}>
        <ShoppingBag aria-hidden="true" className="h-5 w-5" />
        {t.order}
      </h2>
      <ul className="m-0 flex min-w-0 flex-1 list-none flex-wrap gap-2 p-0">
        {view.cart.map((l) => (
          <li key={l.key ?? l.id} className="flex items-center gap-1 rounded-full bg-muted py-1 pl-4 pr-1 text-base portrait:text-xl">
            <span>
              {l.qty > 1 ? `${l.qty} × ` : ""}
              {l.label}
            </span>
            <button
              type="button"
              aria-label={`${t.removeLine}: ${l.label}`}
              onClick={() => onTap("button", lineTap("remove", l.key ?? l.id))}
              className="flex h-8 w-8 items-center justify-center rounded-full text-muted-foreground hover:bg-background hover:text-foreground portrait:h-12 portrait:w-12"
            >
              <X aria-hidden="true" className="h-4 w-4" />
            </button>
          </li>
        ))}
      </ul>
      <Button size="touch" onClick={() => onTap("button", TAP.checkout)} className="h-14 text-lg">
        {t.thatsAll} · {inr(view.total)}
      </Button>
    </section>
  );
}

function CartSummary({ cart, totalValue, t, onTap }: { cart: CartLine[]; totalValue: number; t: Strings; onTap?: Tap }) {
  return (
    <section className={cn(panel, "flex flex-col gap-3 p-5 portrait:gap-4 portrait:p-8")}>
      <h2 className={cn("m-0 flex items-center gap-2", eyebrow)}>
        <ShoppingBag aria-hidden="true" className="h-5 w-5" />
        {t.order}
      </h2>
      {cart.map((l) =>
        onTap ? (
          <EditableLine key={l.key ?? l.id} line={l} t={t} onTap={onTap} />
        ) : (
          <div key={l.key ?? l.id} className="flex items-center justify-between gap-4 text-xl portrait:text-2xl">
            {l.picture && <Picture src={l.picture} className="h-16 w-16 portrait:h-24 portrait:w-24" />}
            <span className="min-w-0 flex-1">
              {l.label}
              {l.qty > 1 ? ` × ${l.qty}` : ""}
            </span>
            <span className="tabular-nums">{inr(l.unitPrice * l.qty)}</span>
          </div>
        ),
      )}
      <div className="flex items-baseline justify-between border-t border-dashed border-border pt-4">
        <span className="text-xl font-semibold portrait:text-3xl">{t.total}</span>
        <span className="text-4xl font-bold tabular-nums portrait:text-6xl">{inr(totalValue)}</span>
      </div>
    </section>
  );
}

export function ConfirmScreen({ view, t, onTap }: { view: ViewModel; t: Strings; onTap: Tap }) {
  const offer = view.state === "UPSELL" ? view.cards[0] : undefined;
  return (
    <div className="mx-auto flex w-full max-w-[760px] flex-1 flex-col gap-3 portrait:max-w-none portrait:gap-4">
      <Chips view={view} t={t} onTap={onTap} />
      <CartSummary cart={view.cart} totalValue={view.total} t={t} onTap={view.several ? onTap : undefined} />
      {offer && (
        <section className="flex flex-col gap-3 rounded-3xl border-2 border-dashed border-primary/50 bg-primary/5 p-4 portrait:p-8">
          <h2 className={cn("m-0 flex items-center gap-2 !text-primary", eyebrow)}>
            <Sparkles aria-hidden="true" className="h-5 w-5" />
            {t.oneAddOn}
          </h2>
          <div className="flex items-center gap-4">
            {offer.picture && <Picture src={offer.picture} className="h-20 w-20 portrait:h-28 portrait:w-28" />}
            <div className="min-w-0 flex-1">
              <p className="m-0 text-2xl font-semibold portrait:text-3xl">{offer.title}</p>
              {offer.subtitle && <p className="m-0 text-[17px] leading-snug text-muted-foreground portrait:text-xl">{offer.subtitle}</p>}
            </div>
          </div>
          <div className="flex gap-3">
            <Button size="touch" onClick={() => onTap("button", TAP.addonYes)} className="flex-1 landscape:h-14">
              <Plus aria-hidden="true" />
              {t.add} +{inr(offer.price ?? 0)}
            </Button>
            <Button size="touch" variant="outline" onClick={() => onTap("button", TAP.addonNo)} className="flex-1 landscape:h-14">
              {t.noThanks}
            </Button>
          </div>
        </section>
      )}
      {view.state === "UPSELL" && (
        <Button size="touch" variant="ghost" onClick={() => onTap("button", TAP.back)} className="self-start landscape:h-12">
          {view.several ? t.addMore : t.noChange}
        </Button>
      )}
      {view.state === "CONFIRM" && (
        // Held at the bottom of the screen: a long order scrolls behind, and paying is never out of sight.
        <div className="sticky -bottom-6 z-10 mt-auto flex flex-col gap-3 bg-background/95 py-3 portrait:-bottom-8">
          <div className="flex gap-3 portrait:flex-col">
            <Button size="touch" onClick={() => onTap("button", TAP.yes)} className="h-20 flex-[2] text-2xl portrait:h-28 portrait:flex-none portrait:text-4xl">
              {t.yesPay} {inr(view.total)}
              <ChevronRight aria-hidden="true" />
            </Button>
            <Button size="touch" variant="outline" onClick={() => onTap("button", TAP.no)} className="h-20 flex-1 portrait:h-24 portrait:flex-none">
              {view.several ? t.addMore : t.noChange}
            </Button>
          </div>
          <p className="m-0 text-center text-[15px] text-muted-foreground portrait:text-xl">{t.clearYes}</p>
        </div>
      )}
    </div>
  );
}

export function CompareScreen({ view, t, onTap }: { view: ViewModel; t: Strings; onTap: Tap }) {
  const cmp = view.compare;
  if (!cmp) return <BrowseScreen view={view} t={t} onTap={onTap} />;
  return (
    <div className="flex flex-1 flex-col gap-3 portrait:gap-5">
      <Chips view={view} t={t} onTap={onTap} />
      <div className={cn(panel, "overflow-hidden")}>
        <table className="w-full border-collapse text-lg portrait:text-2xl">
          <thead>
            <tr className="bg-muted/60">
              <th scope="col" className="w-1/4" />
              {cmp.columns.map((c) => (
                <th key={c} scope="col" className="px-4 py-3 text-left text-2xl font-bold leading-snug portrait:py-4 portrait:text-3xl">
                  {c}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {cmp.rows.map((r) => (
              <tr key={r.label} className="border-t border-border">
                <th scope="row" className="px-5 py-2 text-left font-medium text-muted-foreground portrait:py-3.5">
                  {r.label}
                </th>
                {r.values.map((v, i) => (
                  <td key={i} className="px-4 py-2 portrait:py-3.5">
                    {v}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {cmp.reason && (
        <p className="m-0 flex items-start gap-3 rounded-2xl bg-primary/5 p-4 text-lg portrait:text-2xl">
          <Sparkles aria-hidden="true" className="mt-1 h-5 w-5 shrink-0 text-primary" />
          {cmp.reason}
        </p>
      )}
      {/* Held in view: choosing is never below the fold. */}
      {/* The choices share the width; calling staff is a quieter line under them, so no button is squeezed into three lines. */}
      <div className="sticky -bottom-6 z-10 mt-auto grid grid-cols-[repeat(auto-fit,minmax(200px,1fr))] gap-3 bg-background/95 py-2 portrait:-bottom-8">
        {view.cards.map((c, i) => (
          <Button size="touch" variant={i === 0 ? "default" : "outline"} key={c.id} onClick={() => onTap("option", c.id)} className="h-auto min-h-16 whitespace-normal py-3 leading-snug portrait:min-h-24">
            {t.choose} {c.title}
          </Button>
        ))}
        <Button size="touch" variant="ghost" onClick={() => onTap("button", TAP.staff)} className="col-span-full h-12 text-base text-muted-foreground">
          {t.holdCallStaff}
        </Button>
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
    <Button size="touch" variant="outline" onClick={() => onTap("button", TAP.back)} className="landscape:h-14">
      {t.back}
    </Button>
  );
  const pill = (text: string, practice: boolean) => (
    <div className={cn("flex min-h-11 items-center gap-2.5 rounded-full px-5 py-2 text-base font-semibold portrait:min-h-14 portrait:text-xl", practice ? "bg-amber-100 text-amber-900" : "bg-primary/10 text-primary")}>{text}</div>
  );
  const actions = "mt-auto flex gap-3 portrait:w-full portrait:flex-col";
  const card = cn(panel, "flex flex-col items-center gap-2 p-5 portrait:gap-3 portrait:p-8");
  const amount = <span className="text-4xl font-bold tabular-nums portrait:text-6xl">{inr(view.total)}</span>;
  if (method === "counter") {
    return (
      <div className="flex flex-1 flex-col items-center gap-6">
        {pill(t.payAtCounter, false)}
        <div className={card}>
          <span className="font-mono text-5xl font-bold portrait:text-7xl">{orderId}</span>
          {amount}
          <span className="max-w-[320px] text-center text-muted-foreground portrait:max-w-[480px] portrait:text-2xl">{t.showOrderNumber}</span>
        </div>
        <div className={actions}>
          <Button size="touch" onClick={() => onTap("button", TAP.atCounter)} className="landscape:h-14">
            {t.gotIt}
          </Button>
          {back}
        </div>
      </div>
    );
  }
  const ref = view.paymentQr;
  if (!ref) return <div className="flex flex-1 items-center justify-center text-2xl text-muted-foreground portrait:text-4xl">{t.payNotReady}</div>;
  const real = method === "stripe";
  const code = (size: number) => (real ? <QrCode text={ref} size={size} label={t.scanToPay} /> : <DemoQr size={size} />);
  return (
    <div className="flex flex-1 flex-col items-center gap-3 portrait:gap-5">
      {pill(!real ? t.demoNoMoney : view.pay?.test ? t.testPayment : t.scanToPay, !real || !!view.pay?.test)}
      <div className={card}>
        {amount}
        <div className="rounded-2xl border border-border bg-white p-3">
          <div className="portrait:hidden">{code(176)}</div>
          <div className="hidden portrait:block">{code(320)}</div>
        </div>
        <span className="max-w-[280px] break-all text-center font-mono text-xs text-muted-foreground portrait:max-w-[420px] portrait:text-base">
          {orderId}
          {real ? "" : ` · ${ref}`}
        </span>
        {real && (
          <span role="status" className="flex items-center gap-2 text-muted-foreground portrait:text-2xl">
            <span aria-hidden="true" className="h-2.5 w-2.5 animate-pulse rounded-full bg-primary" />
            {t.waitingPayment}
          </span>
        )}
      </div>
      <div className={actions}>
        {!real && (
          <Button size="touch" onClick={() => onTap("button", TAP.paySuccess)} className="landscape:h-14">
            {t.simulatePay}
          </Button>
        )}
        {back}
      </div>
    </div>
  );
}

const key = "h-[52px] rounded-xl text-2xl font-semibold portrait:h-16 portrait:text-3xl";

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
  const paid = !view.receipt?.free && !view.receipt?.unpaid;
  return (
    <div className="grid flex-1 grid-cols-2 gap-5">
      <section className={cn(panel, "flex flex-col gap-3 p-6 text-[17px] portrait:gap-3 portrait:p-5 portrait:text-xl")}>
        <div className="flex items-center gap-3">
          {paid && <CheckCircle2 aria-hidden="true" className="h-9 w-9 shrink-0 text-emerald-600" />}
          <div className="min-w-0 flex-1">
            <h2 className="m-0 text-2xl font-bold portrait:text-4xl">{t.receipt}</h2>
            <span className="text-sm text-muted-foreground portrait:text-lg">{t.sampleReceipt}</span>
          </div>
          {orderId && <span className="font-mono text-sm text-muted-foreground portrait:text-lg">{orderId}</span>}
        </div>
        {view.cart.map((l) => (
          <div key={l.key ?? l.id} className="flex items-center justify-between gap-3 border-t border-dashed border-border pt-3">
            {l.picture && <Picture src={l.picture} className="h-12 w-12 portrait:h-16 portrait:w-16" />}
            <span className="min-w-0 flex-1">
              {l.label}
              {l.qty > 1 ? ` × ${l.qty}` : ""}
            </span>
            <span className="tabular-nums">{inr(l.unitPrice * l.qty)}</span>
          </div>
        ))}
        <div className="flex justify-between text-sm text-muted-foreground portrait:text-lg">
          <span>{t.gstin}</span>
          <span>00AAAAA0000A0Z0</span>
        </div>
        <div className="flex justify-between border-t border-dashed border-border pt-3 text-2xl font-bold portrait:text-4xl">
          <span>{view.receipt?.free ? t.nothingToPay : view.receipt?.unpaid ? t.toBePaid : t.totalPaid}</span>
          <span className="tabular-nums">{inr(view.total)}</span>
        </div>
        {view.receipt?.url && (
          <div className="flex items-center gap-4 rounded-2xl bg-muted p-3">
            <QrCode text={view.receipt.url} size={110} label={t.receiptOnPhone} />
            <span className="text-base text-muted-foreground portrait:text-xl">{t.receiptOnPhone}</span>
          </div>
        )}
        <Button variant="outline" size="touch" onClick={() => window.print()} className="mt-auto h-14 text-lg portrait:h-16 portrait:text-2xl">
          <Printer aria-hidden="true" />
          {t.print}
        </Button>
      </section>

      <section className="flex flex-col gap-3 rounded-3xl bg-muted p-6 portrait:p-5">
        {view.receipt?.failed && (
          <p role="alert" className="m-0 rounded-xl bg-destructive/10 p-3 font-semibold text-destructive portrait:text-xl">
            {t.sendFailed}
          </p>
        )}
        {byEmail && view.receipt?.email ? (
          <EmailPad t={t} onSend={(address) => onTap("button", emailTap(address))} onSkip={() => onTap("button", TAP.skipBill)} />
        ) : view.receipt?.noPhone ? (
          <Button size="touch" onClick={() => onTap("button", TAP.done)}>
            {t.gotIt}
          </Button>
        ) : (
          <>
            <label className="flex flex-col gap-1.5">
              <span className="text-[15px] font-semibold portrait:text-xl">{t.phoneOptional}</span>
              <input
                readOnly
                value={masked}
                aria-label={t.phoneOptional}
                className="h-14 rounded-xl border-2 border-primary bg-card px-4 text-2xl font-semibold tabular-nums tracking-widest portrait:h-16 portrait:text-4xl"
              />
            </label>
            <div className="grid grid-cols-3 gap-2">
              {["1", "2", "3", "4", "5", "6", "7", "8", "9"].map((d) => (
                <Button key={d} variant="outline" onClick={() => press(d)} className={key}>
                  {d}
                </Button>
              ))}
              <Button variant="ghost" onClick={() => setDigits("")} className={cn(key, "text-base portrait:text-xl")}>
                {t.clear}
              </Button>
              <Button variant="outline" onClick={() => press("0")} className={key}>
                0
              </Button>
              <Button variant="ghost" onClick={() => setDigits((v) => v.slice(0, -1))} aria-label={t.deleteDigit} className={cn(key, "[&_svg]:size-7")}>
                <Delete aria-hidden="true" />
              </Button>
            </div>
            <div className="flex gap-2">
              <Button size="touch" disabled={digits.length !== 10} onClick={() => onTap("button", phoneTap(digits))} className="h-14 flex-[2] text-lg portrait:h-20">
                {t.sendReceipt}
              </Button>
              <Button size="touch" variant="outline" onClick={() => onTap("button", TAP.skipBill)} className="h-14 flex-1 text-lg portrait:h-20">
                {t.skip}
              </Button>
            </div>
          </>
        )}
        {view.receipt?.email && (
          <Button variant="ghost" size="pill" onClick={() => setByEmail((v) => !v)}>
            {byEmail ? <Phone aria-hidden="true" /> : <Mail aria-hidden="true" />}
            {byEmail ? t.phoneReceipt : t.emailReceipt}
          </Button>
        )}
        {(!view.receipt?.noPhone || (byEmail && view.receipt?.email)) && (
          <span className="text-sm text-muted-foreground portrait:text-lg">{view.receipt?.whatsapp || view.receipt?.sms || (byEmail && view.receipt?.email) ? t.sendingReal : t.sendingSimulated}</span>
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
  const cap = "h-11 min-w-0 flex-1 rounded-lg px-0 text-lg font-semibold portrait:h-16 portrait:text-2xl";
  return (
    <>
      <label className="flex flex-col gap-1.5">
        <span className="text-[15px] font-semibold portrait:text-xl">{t.yourEmail}</span>
        <input readOnly value={text} aria-label={t.yourEmail} className="h-14 rounded-xl border-2 border-primary bg-card px-4 text-xl font-semibold portrait:h-20 portrait:text-3xl" />
      </label>
      {["1234567890", "qwertyuiop", "asdfghjkl", "zxcvbnm._-"].map((row) => (
        <div key={row} className="flex gap-1">
          {[...row].map((c) => (
            <Button key={c} variant="outline" onClick={() => add(c)} className={cap}>
              {c}
            </Button>
          ))}
        </div>
      ))}
      <div className="flex gap-1">
        <Button variant="outline" onClick={() => add("@")} className={cap}>
          @
        </Button>
        <Button variant="outline" onClick={() => add("@gmail.com")} className={cn(cap, "flex-[3]")}>
          @gmail.com
        </Button>
        <Button variant="outline" onClick={() => add(".com")} className={cn(cap, "flex-[2]")}>
          .com
        </Button>
        <Button variant="outline" onClick={() => setText((v) => v.slice(0, -1))} aria-label={t.deleteDigit} className={cn(cap, "flex-[2]")}>
          <Delete aria-hidden="true" />
        </Button>
      </div>
      <div className="flex gap-2">
        <Button size="touch" disabled={!good} onClick={() => onSend(text)} className="h-14 flex-[2] text-lg portrait:h-20">
          {t.sendReceipt}
        </Button>
        <Button size="touch" variant="outline" onClick={onSkip} className="h-14 flex-1 text-lg portrait:h-20">
          {t.skip}
        </Button>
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
    <div className="flex flex-1 gap-10 landscape:items-center portrait:flex-col">
      <div className="flex flex-1 flex-col gap-5">
        <span aria-hidden="true" className="flex h-20 w-20 items-center justify-center rounded-full bg-primary/10 text-primary portrait:h-28 portrait:w-28">
          <BellRing className="h-10 w-10 portrait:h-14 portrait:w-14" />
        </span>
        <h1 className="m-0 text-5xl font-bold leading-tight tracking-tight portrait:text-7xl">{t.staffComing}</h1>
        <p className="m-0 text-xl leading-relaxed text-muted-foreground portrait:text-3xl">{t.staffWait}</p>
        <div className="flex gap-3 portrait:flex-col">
          <Button size="touch" onClick={() => onTap("button", TAP.staffCancel)}>
            {t.continueAssistant}
          </Button>
          <Button size="touch" variant="outline" onClick={() => onTap("button", TAP.restart)}>
            {t.startOver}
          </Button>
        </div>
      </div>
      <section className={cn(panel, "flex w-[400px] flex-col gap-3 p-7 text-lg portrait:w-full portrait:text-2xl")}>
        <h2 className={cn("m-0", eyebrow)}>{t.forStaff}</h2>
        <div className="flex justify-between gap-3">
          <span className="text-muted-foreground">{t.language}</span>
          <span className="font-semibold">{languageName(lang)}</span>
        </div>
        {view.chips.map((c) => (
          <div key={c.slot} className="flex justify-between gap-3">
            <span className="text-muted-foreground">{c.label}</span>
            <span className="font-semibold">{c.value}</span>
          </div>
        ))}
        <div className="flex justify-between gap-3">
          <span className="text-muted-foreground">{t.stepReached}</span>
          <span className="font-semibold">{view.state}</span>
        </div>
        {lastHeard && (
          <div className="flex flex-col gap-1.5 border-t border-border pt-3">
            <span className="text-muted-foreground">{t.customerSaid}</span>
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
