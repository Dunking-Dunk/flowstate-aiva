"use client";

import { AivaMark, AivaWordmark } from "@/components/AivaLogo";
import { accentVars, type Brand } from "@/core/brand";
import type { Capture } from "@/core/dataPolicy";
import ContactCard from "./kiosk/ContactCard";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CircleCheckBig, Lock, Mic, RotateCcw, SendHorizontal, Square, UserRound } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import type { Expression } from "@/core/providers";
import type { LangCode, TurnInput, TurnResult } from "@/core/types";
import { BrowserSTT } from "@/modules/stt/browser";
import { BrowserTTS } from "@/modules/tts/browser";
import { FaceStage, type FaceActivity, type FaceSource } from "./kiosk/FaceStage";
import { strings } from "./kiosk/i18n";
import { SetupModal, type SetupConfig, type SetupInfo } from "./kiosk/SetupModal";
import {
  BillScreen,
  PrintReceipt,
  BrowseScreen,
  RouteCardView,
  CompareScreen,
  ConfirmScreen,
  HandoffScreen,
  OrderBar,
  LanguagePicker,
  PayScreen,
  PromptScreen,
  RecoveryScreen,
  samplesFor,
  Steps,
  SuggestionCards,
  type Tap,
} from "./kiosk/screens";
import { TAP, scanTap } from "./kiosk/taps";
import { SeatScreen } from "./kiosk/SeatScreen";
import { useScanner } from "./kiosk/useScanner";
import { LiveVoice, type Heard, type LiveHandlers } from "./kiosk/liveVoice";
import { engineMode, sendTurn } from "./kiosk/transport";
import { usePresence } from "@/modules/vision/usePresence";
import { avatarCues, EMPTY_SCENE, Gaze, gestureFor, type Scene } from "@/modules/avatar/director";
import { presenceMessage, presenceSender } from "@/modules/vision/people";
import { PRESENCE, worthKeeping } from "@/modules/vision/presence";
import { IdleScreen, OnOffer, useAttract } from "./kiosk/IdleScreen";
import { StaffPanel, useDevices } from "./kiosk/StaffPanel";
import { Backdrop } from "./kiosk/Backdrop";
import { PresenceStrip } from "./kiosk/PresenceStrip";
import { JudgeView } from "./kiosk/JudgeView";
import { useFitToScreen } from "./kiosk/useFitToScreen";
import { useIdleClock } from "./kiosk/useIdleClock";

/**
 * PART 2 (Customer Experience): the kiosk. Renders whatever the brain returns over
 * /api/turn (or the stub with ?stub=1). Landscape tablets put the face in a left column;
 * portrait kiosks put it in a band across the top. Tier 1 will pass a live video stream
 * as `faceSource`; until then the drawn face fills the same frame.
 */

type Health = {
  ok: boolean;
  keys: { sarvam: boolean; llm: boolean; livekit: boolean };
  /** Which tier is on and which keys are not set, by name (for the person setting up the kiosk). */
  tier?: 0 | 1;
  setup?: SetupInfo["setup"] & { line: string; attention: boolean };
};

/** What the store has chosen in the admin (GET /api/config). Read at load and for every new customer. */
type KioskConfig = SetupConfig & { activePack: string; shopName?: string; consentText?: string; capture?: Capture; brand?: Brand; screen?: Record<string, Partial<Record<"greetingTitle" | "greetingSub" | "greetingSubOne", string>>>; demo?: boolean; languages: LangCode[]; handsFree?: boolean; camera?: boolean; faceStill?: boolean; avatar?: "photoreal" | "character" | "drawn"; thresholds: { repromptMs: number; resetMs: number }; preview?: { name: string }; offers?: { pack: string; name: string }[] };
const DEFAULT_LANGUAGES: LangCode[] = ["en", "hi", "hinglish"];

const newSessionId = () => `s_${Math.random().toString(36).slice(2, 10)}`;

export default function Kiosk({ faceSource = { kind: "drawn" } }: { faceSource?: FaceSource }) {
  const [lang, setLang] = useState<LangCode>("en");
  // Auto language (Tier 1 with Sarvam): the agent detects which language the customer speaks and the screen follows. The customer can
  // still pick a language by hand, which turns auto off for that customer.
  const [autoLang, setAutoLang] = useState(false);
  const autoTouched = useRef(false);
  const autoLangRef = useRef(false);
  const roomLang = useRef<string | null>(null);
  const allowedRef = useRef<LangCode[]>(DEFAULT_LANGUAGES);
  const [result, setResult] = useState<TurnResult | null>(null);
  const [heard, setHeard] = useState("");
  const [partial, setPartial] = useState("");
  const [listening, setListening] = useState(false);
  /** The customer's voice is being heard (live voice): the silence timer waits. */
  const [talking, setTalking] = useState(false);
  const talkTimer = useRef<number | undefined>(undefined);
  const heardTalking = useCallback((on: boolean) => {
    window.clearTimeout(talkTimer.current);
    if (on) setTalking(true);
    // Off: the words arrive a moment after the voice stops. On: not believed for ever, or a noisy room would keep a visit open.
    talkTimer.current = window.setTimeout(() => setTalking(false), on ? 30_000 : 2_000);
  }, []);
  const [speaking, setSpeaking] = useState(false);
  const [thinking, setThinking] = useState(false);
  const [micBlocked, setMicBlocked] = useState(false);
  const [orderId, setOrderId] = useState<string>();
  const [contactDone, setContactDone] = useState<string>(); // the order whose name and number were given or passed over
  const [typed, setTyped] = useState("");
  const [poke, setPoke] = useState(0);
  const [customerActs, setCustomerActs] = useState(0);
  const [health, setHealth] = useState<Health | null>(null);
  const [showSetup, setShowSetup] = useState(true); // the setup note: on every load of the demo page (a named shop's customers never see it unasked), and again from the Help button
  const [pack, setPack] = useState<string>("ticketing");
  const [stubMode, setStubMode] = useState(false);
  const [micNotice, setMicNotice] = useState<"noSpeech" | "network" | null>(null);
  const [cfg, setCfg] = useState<KioskConfig | null>(null);
  /** The first answer from /api/config has come (or failed): until then the screen shows nothing that belongs to one shop, so a paired counter never flashes the demo. */
  const [configTried, setConfigTried] = useState(false);
  /** Hands-free: after the customer taps the microphone once, it listens again by itself after every answer. */
  const [keepListening, setKeepListening] = useState(false);
  const liveOnRef = useRef(false);
  const wantMicRef = useRef(false);
  const noSpeechRuns = useRef(0);
  const handsFree = cfg?.handsFree ?? true;
  /** Camera presence. The store's setting, or ?camera=1 / ?camera=0 on the address for trying it out. */
  const [cameraParam, setCameraParam] = useState<string | null>(null);
  useEffect(() => setCameraParam(new URLSearchParams(window.location.search).get("camera")), []);
  const [devices, setDevices] = useDevices();
  const [staffPanel, setStaffPanel] = useState(false);
  const holdLogo = useRef<number | undefined>(undefined);
  const presence = usePresence(cameraParam === "1" || (cameraParam !== "0" && !!cfg?.camera), devices.camera);
  /** This visitor has been dealt with (greeted, or had already started): one greeting a visit. */
  const greeted = useRef(false);
  const wasPresent = useRef(false);
  /** They have left the picture with an order begun: it is held for a moment in case they come back. */
  const [steppedAway, setSteppedAway] = useState(false);
  /** The panel that shows who the camera sees and why a sentence was acted on or ignored. */
  const [judge, setJudge] = useState(false);
  const [verdicts, setVerdicts] = useState<Heard[]>([]);
  useEffect(() => {
    if (new URLSearchParams(window.location.search).get("judge") === "1") setJudge(true);
    const onKey = (e: KeyboardEvent) => {
      const typing = e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement;
      if (e.key === "Escape") setStaffPanel(false);
      if (typing || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key.toLowerCase() === "j") setJudge((on) => !on);
      if (e.key.toLowerCase() === "s") setStaffPanel((on) => !on);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  /** Live voice (Tier 1): the customer's room with the voice agent. Idle until the microphone is tapped and the room connects. */
  const live = useMemo(() => new LiveVoice(), []);
  useEffect(() => {
    live.micId = devices.mic;
  }, [live, devices.mic]);
  const [liveOn, setLiveOn] = useState(false);
  /** Between the microphone tap and the agent being ready to listen: the screen says so instead of "Listening", and speech is not lost to it. */
  const [connecting, setConnecting] = useState(false);
  useEffect(() => {
    liveOnRef.current = liveOn;
    wantMicRef.current = keepListening;
  }, [liveOn, keepListening]);
  /** The talking-face video from the agent. Null (the default, and whenever it drops) means the drawn face. */
  const [faceStream, setFaceStream] = useState<MediaStream | null>(null);
  const [agentAudio, setAgentAudio] = useState<MediaStream | null>(null);
  const [webgl, setWebgl] = useState(false); // the 3D character needs WebGL; without it the drawn face stays
  const [browserTalking, setBrowserTalking] = useState(false);
  useEffect(() => {
    try {
      const c = document.createElement("canvas");
      setWebgl(!!(c.getContext("webgl2") || c.getContext("webgl")));
    } catch {
      setWebgl(false);
    }
  }, []);
  const agentSpeaking = useRef(false);
  const browserSpeaking = useRef(false);
  const liveWatchdog = useRef<number | undefined>(undefined);
  const sessionId = useRef(newSessionId());
  const stt = useMemo(() => new BrowserSTT(), []);
  const tts = useMemo(() => new BrowserTTS(), []);
  const lastPartialSent = useRef(0);
  const turnSeq = useRef(0);
  const appliedSeq = useRef(0);
  // The shop's own words (empty means the standard ones) laid over the built-in screen text.
  const own = Object.fromEntries(Object.entries(cfg?.screen?.[lang] ?? {}).filter(([, v]) => typeof v === "string" && v.trim()));
  const t = { ...strings(lang), ...own };
  const fit = useFitToScreen();
  const [frame, setFrame] = useState<HTMLDivElement | null>(null); // pop-ups are drawn inside it, at its scale

  const loadConfig = useCallback(() => {
    fetch("/api/config")
      .then(async (r) => {
        if (r.status === 401 && (await r.json().catch(() => null))?.error === "kiosk_unpaired") {
          window.location.href = "/pair"; // this device is not (or no longer) a paired counter
          return null;
        }
        return r.ok ? r.json() : null;
      })
      .then((c: KioskConfig | null) => {
        if (!c) return; // keep what the screen has; the built-in defaults still work
        setCfg(c);
        if (c.shopName) setShowSetup(false);
        if (!engineMode().stub) setPack(c.activePack); // the brain sells the configured pack, so the screen must show it
        setLang((l) => (c.languages.includes(l) ? l : (c.languages[0] ?? "en")));
      })
      .catch(() => {})
      .finally(() => setConfigTried(true));
  }, []);

  useEffect(() => {
    setPack(engineMode().pack);
    loadConfig();
    setStubMode(engineMode().stub);
    tts.onSpeaking = (on) => {
      browserSpeaking.current = on;
      setBrowserTalking(on);
      setSpeaking(on || agentSpeaking.current);
      // In a live room the microphone stays open; while the browser voice reads a reply (Hindi, Tamil) the agent could hear the kiosk
      // itself, so mute it for the length of the reply and open it again after, unless the customer had turned it off.
      if (liveOnRef.current) void live.setMic(!on && wantMicRef.current);
      // The browser's own recogniser would take the kiosk's voice for the customer's (a tap, typing or the "still there?" prompt
      // can speak while it listens): close it and drop what it heard. Hands-free opens it again when the reply ends.
      else if (on) {
        stt.abort();
        setListening(false);
        setPartial("");
      }
    };
    stt.onEnd = () => setListening(false);
    stt.onError = (f) => {
      setListening(false);
      if (f === "not-allowed" || f === "unsupported") setMicBlocked(true);
      else if (f === "no-speech") {
        setMicNotice("noSpeech");
        // Two silences in a row: stop re-opening the microphone until the customer taps it again.
        if (++noSpeechRuns.current >= 2) setKeepListening(false);
      } else if (f === "network") {
        setMicNotice("network");
        setKeepListening(false); // do not loop on a failing connection
      }
    };
    void stt.available().then((ok) => setMicBlocked(ok !== true));
    fetch("/api/health")
      .then((r) => r.json())
      .then(setHealth)
      .catch(() => setHealth(null));
  }, [stt, tts, loadConfig]);

  // The kiosk stays open for days and the agent restarts: keep what we know about live voice and auto language fresh.
  useEffect(() => {
    const healthTimer = window.setInterval(() => {
      if (document.hidden) return;
      fetch("/api/health")
        .then((r) => r.json())
        .then((h) => h && setHealth(h))
        .catch(() => {});
    }, 20000);
    return () => window.clearInterval(healthTimer);
  }, []);

  /** Shows an answer from the brain. `speak` is false when the voice agent is already speaking it. */
  const applyTurn = useCallback(
    (r: TurnResult, speak: boolean) => {
      setPartial(""); // a live caption heard before this answer must not stay on screen over it
      setResult(r);
      for (const e of r.events) if (e.type === "order.created") setOrderId(e.orderId);
      if (speak && r.reply.text) void tts.speak(r.reply.text, { lang: r.reply.lang });
    },
    [tts],
  );

  const send = useCallback(
    async (input: Omit<TurnInput, "sessionId" | "lang">) => {
      const full: TurnInput = { sessionId: sessionId.current, lang, ...input };
      // With a live room, typed text, taps and the silence timers go through the agent, so its reply is spoken and logged
      // like speech. The answer comes back through the room (onTurn). If the room cannot take it, the direct road below is used.
      if (live.connected && !input.partial && !input.pack) { // starting with a picked service goes straight to the server, which records the pick
        try {
          setThinking(true);
          await live.send({ lang, ...input });
          window.clearTimeout(liveWatchdog.current);
          // No answer from the room in time (the agent may be gone): clear "thinking" and ask the brain directly, so the customer
          // is never left looking at a silent screen. The answer arriving through the room clears this (onTurn).
          const sid = full.sessionId;
          liveWatchdog.current = window.setTimeout(() => {
            setThinking(false);
            if (sid !== sessionId.current) return;
            void sendTurn(full)
              .then((r) => sid === sessionId.current && applyTurn(r, true))
              .catch(() => {});
          }, 22000); // longer than the agent's slowest answer (14 s of model tool calls plus wording), or both would answer
          return;
        } catch {
          // fall through to the direct road
        }
      }
      const seq = ++turnSeq.current;
      if (!input.partial) setThinking(true);
      try {
        const r = await sendTurn(full);
        // Drop replies that arrive after a newer one, or after the session was reset.
        if (full.sessionId !== sessionId.current || seq < appliedSeq.current) return;
        appliedSeq.current = seq;
        applyTurn(r, !input.partial);
      } catch {
        // Engine unreachable: keep the screen; the customer can retry or call staff.
      } finally {
        if (!input.partial) setThinking(false);
      }
    },
    [lang, live, applyTurn],
  );

  // The voice library (livekit-client) is large and only needed at the first tap: fetch it while the screen is idle, so that tap does not wait for it.
  const liveKeys = !!health?.keys.livekit;
  useEffect(() => {
    if (!liveKeys) return;
    const warm = () => void import("livekit-client").catch(() => {});
    const idle = (window as { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number }).requestIdleCallback;
    if (typeof idle === "function") {
      const id = idle.call(window, warm, { timeout: 3000 });
      return () => (window as { cancelIdleCallback?: (id: number) => void }).cancelIdleCallback?.(id);
    }
    const id = window.setTimeout(warm, 1500);
    return () => window.clearTimeout(id);
  }, [liveKeys]);

  const autoAvailable = !!(health?.keys.livekit && health?.keys.sarvam);
  useEffect(() => {
    autoLangRef.current = autoLang;
    allowedRef.current = cfg?.languages ?? DEFAULT_LANGUAGES;
  }, [autoLang, cfg]);
  // Auto is the default whenever the agent can detect languages, until the customer picks one by hand.
  useEffect(() => {
    if (autoAvailable && !autoTouched.current) setAutoLang(true);
  }, [autoAvailable]);
  const pickLang = useCallback((l: LangCode) => {
    autoTouched.current = true;
    setAutoLang(false);
    setLang(l);
  }, []);
  const pickAuto = useCallback(() => {
    autoTouched.current = true;
    setAutoLang(true);
  }, []);

  const { forgetFaces } = presence;
  const resetSession = useCallback(() => {
    forgetFaces(); // nobody's face outlives their visit
    stt.abort(); // discard words already heard so they can't reach the next session
    void live.disconnect(); // the next customer gets a new room
    setLiveOn(false);
    setConnecting(false);
    setFaceStream(null);
    window.clearTimeout(liveWatchdog.current);
    setListening(false);
    tts.stop();
    setSteppedAway(false);
    setThinking(false); // an answer still on its way will never arrive: the room has gone
    window.clearTimeout(talkTimer.current);
    setTalking(false);
    sessionId.current = newSessionId();
    setResult(null);
    setVerdicts([]);
    setHeard("");
    setPartial("");
    setOrderId(undefined);
    setTyped("");
    setKeepListening(false); // the next customer taps the microphone to begin
    noSpeechRuns.current = 0;
    autoTouched.current = false; // the next customer starts in auto again
    setAutoLang(autoAvailable);
    loadConfig(); // a change made in the admin applies to the next customer
  }, [stt, tts, live, loadConfig, autoAvailable, forgetFaces]);

  /** What the customer typed on the screen about their order. It goes to the app only: the model never hears it. */
  const saveContact = useCallback(
    async (contact: { name: string; phone: string }) => {
      const res = await fetch("/api/kiosk/contact", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ sessionId: sessionId.current, orderId, ...contact }) }).catch(() => null);
      if (res?.ok) setContactDone(orderId);
      return !!res?.ok;
    },
    [orderId],
  );

  const onTap: Tap = useCallback(
    (kind, value) => {
      setCustomerActs((n) => n + 1);
      if (kind === "button" && value === TAP.restart) {
        void send({ source: "tap", tap: { kind, value } }).then(resetSession);
        return;
      }
      void send({ source: "tap", tap: { kind, value } });
    },
    [send, resetSession],
  );

  // A barcode scanner works wherever the screen is; the engine ignores a code at a counter without barcodes.
  useScanner((code) => onTap("button", scanTap(code)));

  const sayText = useCallback(
    (text: string, source: "voice" | "typed", sttConfidence?: number) => {
      if (!text.trim()) return;
      setCustomerActs((n) => n + 1);
      if (source === "voice") noSpeechRuns.current = 0;
      setHeard(text.trim());
      setPartial("");
      void send({ source, text: text.trim(), sttConfidence });
    },
    [send],
  );

  const startListening = useCallback(() => {
    setPartial("");
    setMicNotice(null);
    setListening(true);
    stt.start({
      lang,
      onPartial: (text) => {
        setPartial(text);
        const now = Date.now();
        if (now - lastPartialSent.current > 600) {
          lastPartialSent.current = now;
          void send({ source: "voice", text, partial: true });
        }
      },
      onFinal: (r) => sayText(r.text, "voice", r.confidence),
    });
  }, [lang, send, sayText, stt]);

  /** What the voice agent tells us while a room is open. */
  const liveHandlers = useMemo<LiveHandlers>(
    () => ({
      onTurn: (r, spoken) => {
        if (r.sessionId !== sessionId.current) return; // an answer for a customer who has gone
        window.clearTimeout(liveWatchdog.current);
        setThinking(false);
        applyTurn(r, !spoken); // English is spoken by the agent; the browser voice reads the other languages
      },
      onCaption: (text, final) => {
        setPartial(final ? "" : text);
        if (final) {
          setHeard(text);
          setCustomerActs((n) => n + 1);
        }
      },
      onState: (s) => {
        agentSpeaking.current = s === "speaking";
        setSpeaking(agentSpeaking.current || browserSpeaking.current);
        if (s === "thinking" || s === "speaking") setPartial("");
        if (s === "thinking") setThinking(true);
        else if (s === "listening") setThinking(false);
        else if (s === "error") {
          // The agent could not get an answer from the brain: stop "thinking" and tell the customer, who can tap or retry.
          setThinking(false);
          setMicNotice("network");
        }
      },
      onVideo: (stream) => setFaceStream(stream),
      onAudio: (stream) => setAgentAudio(stream),
      onHeard: (h) => {
        setVerdicts((all) => [h, ...all].slice(0, 4));
        if (h.action === "ignored") setPartial(""); // not the customer's: no live words stay on the screen
      },
      onTalking: heardTalking,
      onLanguage: (l) => {
        // The agent heard another language: follow it, if the store has that language switched on.
        if (autoLangRef.current && (allowedRef.current as string[]).includes(l)) setLang(l as LangCode);
      },
      onDropped: () => {
        // The room dropped mid-session: back to browser speech (Tier 0); the screen and the conversation stay.
        setLiveOn(false);
        setListening(false);
        heardTalking(false);
        setMicNotice("network");
      },
    }),
    [applyTurn, heardTalking],
  );

  /** Try live voice; on any failure fall back to the browser's own speech recognition (Tier 0). */
  const startLive = useCallback(async (micAfter?: Promise<unknown>, listenIfNot = !micAfter): Promise<boolean> => {
    setMicNotice(null);
    setConnecting(true);
    const want = autoLang ? "auto" : lang;
    const r = await live.connect(sessionId.current, want, liveHandlers, micAfter);
    if (r.ok) roomLang.current = want;
    if (!r.ok && r.reason === "cancelled") return false; // the session was reset, or a newer connect took over: not a failure to recover from
    setConnecting(false);
    if (r.ok) {
      setLiveOn(true);
      setListening(true);
      setKeepListening(true);
      noSpeechRuns.current = 0;
      return true;
    }
    setLiveOn(false);
    if (r.reason === "mic_denied") {
      setMicBlocked(true);
      return false;
    }
    setKeepListening(true);
    if (listenIfNot) startListening(); // after a greeting, hands-free opens the browser's microphone once the greeting has ended
    return false;
  }, [live, lang, autoLang, liveHandlers, startListening]); // autoLang must be here: without it the connection kept asking for a fixed language

  const toggleMic = useCallback(() => {
    if (connecting) return; // the room is still opening: a second tap must not start another
    if (liveOn) {
      // In a live room the microphone stays open between answers; the button mutes and unmutes it.
      const next = !listening;
      void live.setMic(next);
      setListening(next);
      setKeepListening(next);
      return;
    }
    if (listening) {
      setKeepListening(false); // the customer turned it off: stay off until they tap again
      stt.stop();
      return;
    }
    tts.stop(); // tapping while it talks interrupts it
    noSpeechRuns.current = 0;
    if (health?.keys.livekit) {
      // A photo face that appears and says nothing looks broken: at the start of a visit it says hello, as when the camera greets.
      const hello = cfg?.avatar === "photoreal" && !result && !greeted.current;
      if (hello) greeted.current = true;
      const visit = sessionId.current;
      void startLive().then((ok) => (ok && hello && visit === sessionId.current ? send({ source: "tap", system: "greet" }) : undefined));
      return;
    }
    setKeepListening(true);
    startListening();
  }, [connecting, liveOn, listening, live, health, startLive, startListening, stt, tts, cfg?.avatar, result, send]);

  // A fixed language needs its own room (the agent hears in one language per room). In auto mode the agent follows the customer inside
  // one room, so a language it detected does not restart anything.
  useEffect(() => {
    if (!liveOn) return;
    if (roomLang.current === (autoLang ? "auto" : lang)) return;
    void live.disconnect();
    setLiveOn(false);
    setListening(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lang, autoLang]);

  useEffect(() => () => void live.disconnect(), [live]);

  // Tell the voice agent who the camera sees, while there is a room to tell.
  const { subscribe } = presence;
  useEffect(() => {
    const send = presenceSender((m) => live.sendPresence(m));
    return subscribe((frame, now) => send(presenceMessage(frame.people, frame.camera), now));
  }, [subscribe, live]);

  // The agent's talking-face video when there is one, else what the page was given (the drawn face by default).
  const face: FaceSource = faceStream
    ? { kind: "live", stream: faceStream }
    : cfg?.faceStill
      ? { kind: "still", url: "/api/avatar/poster" }
      : faceSource.kind === "drawn" && webgl && cfg?.avatar !== "drawn"
        ? { kind: "character", audio: agentAudio } // the default: the 3D character, with no server and no delay
        : faceSource;

  const view = result?.view;
  const state = view?.state ?? "IDLE";
  const staff = view?.banner === "staff_requested";
  // Staff called from the welcome screen gets the handoff screen too, with its way back.
  const onGreeting = (!result || state === "IDLE") && !staff;

  // A payment being made on the customer's phone: ask now and then whether it arrived, and do not give up on someone for looking away from this screen.
  const awaitingPayment = state === "PAY" && view?.pay?.method === "stripe";
  const [payTooLong, setPayTooLong] = useState(false);
  const holdForPayment = awaitingPayment && !payTooLong;
  const sendRef = useRef<((input: Omit<TurnInput, "sessionId" | "lang">) => Promise<void>) | null>(null);
  useEffect(() => {
    sendRef.current = send;
  }, [send]);
  useEffect(() => {
    setPayTooLong(false);
    if (!awaitingPayment) return;
    const sid = sessionId.current;
    let asking = false;
    let toldAt = 0;
    const every = window.setInterval(async () => {
      if (asking || Date.now() - toldAt < 15_000) return;
      asking = true;
      const r = (await fetch(`/api/pay/status?sessionId=${encodeURIComponent(sid)}`).then((x) => (x.ok ? x.json() : null)).catch(() => null)) as { state?: string } | null;
      asking = false;
      if (sid !== sessionId.current || !r || !["paid", "expired", "failed"].includes(r.state ?? "")) return;
      toldAt = Date.now();
      void sendRef.current?.({ source: "tap", system: "payment_check" }); // the engine asks the provider itself before believing it
    }, 3_000);
    const limit = window.setTimeout(() => setPayTooLong(true), 5 * 60_000);
    return () => {
      window.clearInterval(every);
      window.clearTimeout(limit);
    };
  }, [awaitingPayment]);

  // A last safety net: if "speaking" stays on far longer than any reply could take, the browser lost its end event.
  // Clear it so listening and the idle timer carry on.
  useEffect(() => {
    if (!speaking) return;
    const id = window.setTimeout(() => {
      browserSpeaking.current = false;
      agentSpeaking.current = false;
      tts.stop();
      setSpeaking(false);
    }, 45_000);
    return () => window.clearTimeout(id);
  }, [speaking, tts]);

  // Hands-free: once the assistant has finished talking, listen again without another tap. A short wait first, so
  // the microphone does not pick up the end of the assistant's own voice.
  useEffect(() => {
    if (liveOn || !handsFree || !keepListening || listening || speaking || thinking || micBlocked || staff || state === "END") return;
    const id = window.setTimeout(startListening, 600);
    return () => window.clearTimeout(id);
  }, [liveOn, handsFree, keepListening, listening, speaking, thinking, micBlocked, staff, state, startListening]);

  // The character's body: a gesture for what has just changed on screen, and eyes on whoever is at the kiosk.
  const scene = useRef<Scene>(EMPTY_SCENE);
  useEffect(() => {
    const now: Scene = {
      present: presence.present,
      state,
      total: view?.total ?? 0,
      products: view?.cards.map((c) => c.id).join(",") ?? "",
      missed: !!view?.options?.length,
      staff,
    };
    const gesture = gestureFor(scene.current, now);
    scene.current = now;
    if (gesture) avatarCues.send({ gesture });
  }, [presence.present, state, view, staff]);

  useEffect(() => {
    const gaze = new Gaze();
    return subscribe((frame, now) => {
      const look = gaze.update(frame.people, now);
      if (look) avatarCues.send({ look });
    });
  }, [subscribe]);

  // Nobody there, camera watching: a small wave now and then.
  useEffect(() => {
    if (presence.status !== "on" || presence.present) return;
    const id = window.setInterval(() => avatarCues.send({ gesture: { name: "handup", seconds: 2 } }), 40_000);
    return () => window.clearInterval(id);
  }, [presence.status, presence.present]);

  // Camera presence: greet someone who has stopped and open the microphone for them; clear everything when they have gone.
  // With a live voice the agent says the hello, so one voice is heard from the first word; without it the browser's voice does.
  useEffect(() => {
    if (!presence.present || greeted.current || showSetup || !configTried || !health) return;
    greeted.current = true;
    if (result || listening || connecting || liveOn) return; // they have already started by tapping or typing
    const visit = sessionId.current;
    // The greeting's words are the screen's, which has no Tamil yet: read English text with an English voice.
    const sayHello = () => tts.speak(t.greetingTitle, { lang: lang === "ta" || lang === "thanglish" ? "en" : lang });
    const listenAfter = (spoken: Promise<unknown>) => {
      if (handsFree) setKeepListening(true); // hands-free opens the microphone when the greeting ends
      else void spoken.then(() => visit === sessionId.current && startListening());
    };
    noSpeechRuns.current = 0;
    if (micBlocked) {
      void sayHello();
      return;
    }
    if (health.keys.livekit) {
      void startLive(undefined, false).then((ok) => {
        if (visit !== sessionId.current) return; // they have gone
        if (ok) return void send({ source: "tap", system: "greet" });
        listenAfter(sayHello()); // no room: the browser's voice, as without live voice
      });
      return;
    }
    listenAfter(sayHello());
  }, [presence.present, showSetup, configTried, health, result, listening, connecting, liveOn, micBlocked, handsFree, lang, t, tts, startLive, startListening, send]);

  /** A visit that got somewhere is logged as ended, the same way as the silence timer ends it. */
  const endVisit = useRef(() => {});
  useEffect(() => {
    endVisit.current = () => {
      if (result && state !== "END") void send({ source: "tap", system: "idle_30s" }).finally(resetSession);
      else resetSession();
    };
  }, [result, state, send, resetSession]);

  useEffect(() => {
    const was = wasPresent.current;
    wasPresent.current = presence.present;
    if (presence.present) return setSteppedAway(false); // back in time: carry on where they were
    if (!was) return;
    greeted.current = false;
    if (presence.status !== "on") return; // the camera stopped or failed: that is not the customer leaving
    if (worthKeeping(view)) setSteppedAway(true);
    else endVisit.current();
  }, [presence.present, presence.status, view]);

  useEffect(() => {
    if (!steppedAway || holdForPayment) return;
    const id = window.setTimeout(() => endVisit.current(), PRESENCE.returnMs);
    return () => window.clearTimeout(id);
  }, [steppedAway, holdForPayment]);

  // Thank-you screen returns to the greeting by itself.
  useEffect(() => {
    if (state !== "END") return;
    const id = window.setTimeout(resetSession, 6000);
    return () => window.clearTimeout(id);
  }, [state, resetSession]);

  const secondsLeft = useIdleClock({
    active: !onGreeting && state !== "END" && !staff,
    // While hands-free keeps the microphone open, "listening" must not stop the idle clock (speech itself restarts it).
    // reading Help is not leaving; and while an order is held for someone who stepped away, that hold decides when it ends
    paused: steppedAway || holdForPayment || talking || (handsFree && keepListening ? false : listening) || speaking || thinking || showSetup,
    activityKey: `${customerActs}|${partial}|${typed}|${poke}`,
    repromptMs: cfg?.thresholds.repromptMs,
    resetMs: cfg?.thresholds.resetMs,
    // "Are you still there?" is only a question when the camera cannot answer it.
    onIdle8s: () => {
      if (!presence.present) void send({ source: "tap", system: "idle_8s" });
    },
    onIdle30s: () => {
      // Someone the camera can still see is reading or thinking, not gone: start the wait again.
      if (presence.present) setPoke((n) => n + 1);
      else void send({ source: "tap", system: "idle_30s" }).then(resetSession);
    },
  });

  // "Are you still there?" answers a silence. Once the customer speaks, taps or types, it is out of date, even while the reply to that is still coming.
  const [repromptAt, setRepromptAt] = useState<number | null>(null);
  const reprompting = view?.banner === "reprompt";
  useEffect(() => {
    setRepromptAt((at) => (reprompting ? (at ?? customerActs) : null));
  }, [reprompting, customerActs]);
  const repromptShown = reprompting && repromptAt === customerActs;

  const activity: FaceActivity = listening ? "listening" : speaking ? "speaking" : thinking ? "thinking" : "idle";
  const expression: Expression = view?.options?.length
    ? "sorry"
    : state === "BILL" || state === "END"
      ? "happy"
      : listening
        ? "listening"
        : "neutral";
  const caption = result?.reply.text ?? t.greetingTitle;
  const modeLine = liveOn ? t.liveVoice : t.browserVoice;

  const setupNote = showSetup && health?.setup && health.tier !== undefined && cfg && (
    <SetupModal container={frame} info={{ tier: health.tier, setup: health.setup }} config={cfg} onClose={() => setShowSetup(false)} />
  );
  // Nobody there: with the camera, a few seconds after the last person left; without it, after a minute untouched.
  const [attract, wake] = useAttract(
    onGreeting && !presence.present && !listening && !connecting && !speaking && !showSetup && !staffPanel && !typed && configTried,
    presence.status === "on" ? 5_000 : 60_000,
  );
  const panel = staffPanel && (
    <StaffPanel
      container={frame}
      devices={devices}
      onDevices={setDevices}
      judge={judge}
      onJudge={() => setJudge((on) => !on)}
      onReset={() => {
        greeted.current = false;
        resetSession();
        setStaffPanel(false);
      }}
      onClose={() => setStaffPanel(false)}
    />
  );
  const cameraNote = presence.status === "on" && (
    <span role="status" className="flex items-center gap-2 whitespace-nowrap text-sm text-slate-500">
      <span className={`h-2.5 w-2.5 rounded-full ${presence.present ? "bg-emerald-500" : "bg-amber-400"}`} aria-hidden="true" />
      {presence.present ? t.cameraSees : t.cameraWatching}
    </span>
  );
  const strip = (
    // Newest first, so this is whom the voice agent last called the customer. Null until it says.
    <PresenceStrip presence={presence} customerId={verdicts.find((h) => h.role === "orderer" && h.from)?.from ?? null} listening={listening} t={t} />
  );
  const judgeView = judge && <JudgeView presence={presence} heard={verdicts} onClose={() => setJudge(false)} />;
  const stopPreview = () => void fetch("/api/kiosk/preview", { method: "DELETE" }).finally(() => window.location.reload());
  const header = (
    <>
    {cfg?.preview && (
      <div role="status" className="flex shrink-0 items-center justify-center gap-4 bg-amber-300 px-6 py-1.5 text-[15px] font-semibold text-slate-900">
        <span>Preview of {cfg.preview.name}. Nothing here is recorded.</span>
        <button type="button" onClick={stopPreview} className="underline">Stop preview</button>
      </div>
    )}
    <header className="flex shrink-0 items-start justify-between gap-4 px-6 pt-3 portrait:pt-5">
      <div className="flex items-center gap-3 rounded-[22px] bg-white/80 py-2 pl-2 pr-4 shadow-sm backdrop-blur">
        <span
          onPointerDown={() => (holdLogo.current = window.setTimeout(() => setStaffPanel(true), 1500))}
          onPointerUp={() => window.clearTimeout(holdLogo.current)}
          onPointerLeave={() => window.clearTimeout(holdLogo.current)}
          onContextMenu={(e) => e.preventDefault()}
        >
        {cfg?.brand?.logo ? (
          // eslint-disable-next-line @next/next/no-img-element -- the shop's own upload, served by this app
          <img src={cfg.brand.logo} alt="" className="h-11 w-11 rounded-xl bg-white object-contain portrait:h-14 portrait:w-14" />
        ) : (
          <AivaMark className="h-11 w-11 shadow-[0_8px_20px_-8px_rgba(37,99,235,0.7)] portrait:h-14 portrait:w-14" />
        )}
        </span>
        <div className="flex flex-col leading-tight">
          <AivaWordmark className="my-1 h-[19px] self-start portrait:h-[26px]" />
          <span className="text-[15px] text-slate-500 portrait:text-xl">{cfg?.shopName ?? (!configTried ? "" : pack === "chennai-metro" ? "Chennai Metro" : pack === "ticketing" ? "Demo City Metro" : pack === "tv-retail" ? "Demo Electronics" : pack.replace(/-/g, " ").replace(/^./, (c) => c.toUpperCase()))}</span>
        </div>
        {configTried && cfg?.demo !== false && (
          <span className="ml-1 rounded-full bg-amber-100 px-3 py-1 text-xs font-semibold uppercase tracking-wider text-amber-800 portrait:text-sm">
            {t.demoData}
          </span>
        )}
        {stubMode && (
          <span className="rounded-md bg-neutral-900 px-2 py-1 text-xs font-semibold uppercase tracking-wider text-white portrait:text-sm">
            {t.stubBadge}
          </span>
        )}
      </div>
      <div className="flex items-center gap-2 rounded-full bg-white/80 p-1.5 shadow-sm backdrop-blur">
        {cameraNote}
        {!onGreeting && <LanguagePicker lang={lang} onLang={pickLang} auto={autoLang} autoAvailable={autoAvailable} onAuto={pickAuto} allowed={cfg?.languages ?? DEFAULT_LANGUAGES} />}
        <Button type="button" variant="ghost" size="pill" onClick={() => setShowSetup(true)}>
          Help
        </Button>
        {/* A new tab, so the customer's screen stays as it is. The admin asks for its own password. */}
        <Button asChild variant="ghost" size="pill">
          <a href="/admin" target="_blank" rel="noreferrer">
            Admin
          </a>
        </Button>
        <Button type="button" variant="outline" size="pill" onClick={() => onTap("button", TAP.staff)}>
          <UserRound aria-hidden="true" />
          {t.callStaff}
        </Button>
      </div>
    </header>
    </>
  );

  const micButton = (
    <button
      onClick={toggleMic}
      disabled={micBlocked}
      aria-label={connecting ? t.connecting : listening ? t.listening : t.tapToSpeak}
      className={`flex shrink-0 items-center justify-center rounded-full bg-gradient-to-b from-primary/85 to-primary shadow-[0_14px_30px_-10px_rgba(37,99,235,0.7)] transition disabled:bg-none disabled:bg-gray-300 disabled:shadow-none ${
        listening ? "ring-8 ring-primary/25" : ""
      } h-[76px] w-[76px] portrait:h-28 portrait:w-28`}
    >
      {listening ? <Square aria-hidden="true" className="h-7 w-7 fill-white text-white" /> : <Mic aria-hidden="true" className="h-8 w-8 text-white" />}
    </button>
  );

  const typeBox = (dock: boolean) => (
    <form
      className={cn("flex min-w-0 items-end gap-3", dock ? "flex-1" : "w-full shrink-0")}
      onSubmit={(e) => {
        e.preventDefault();
        sayText(typed, "typed");
        setTyped("");
      }}
    >
      <label className="flex min-w-0 flex-1 flex-col gap-1">
        <span
          className={cn("truncate text-sm portrait:text-lg", micBlocked || micNotice ? "font-semibold text-primary" : "text-slate-600", dock && "w-fit max-w-full rounded-full bg-white/80 px-3 backdrop-blur")}
        >
          {micBlocked
            ? t.micBlocked
            : micNotice === "network"
              ? t.micNetwork
              : micNotice === "noSpeech"
                ? t.micNoSpeech
                : dock && heard
                  ? `${t.youSaid}: “${heard}”`
                  : t.orType}
        </span>
        <Input
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
          placeholder={t.typeHere}
          aria-label={t.orType}
          className="h-14 w-full min-w-0 rounded-2xl bg-card px-5 text-lg shadow-sm focus-visible:ring-2 portrait:h-16 portrait:text-[22px] md:text-lg portrait:md:text-[22px]"
        />
      </label>
      <Button type="submit" size="touch" aria-label={t.send} className={cn("h-14 text-[17px] portrait:h-16 portrait:text-xl", dock ? "w-14 px-0 portrait:w-20" : "px-6")}>
        <SendHorizontal aria-hidden="true" />
        {!dock && t.send}
      </Button>
    </form>
  );

  const v = view!;
  let screen: React.ReactNode = null;
  if (onGreeting) screen = null;
  else if (staff) screen = <HandoffScreen view={v} t={t} lang={lang} lastHeard={heard} onTap={onTap} />;
  else if (v.options?.length) screen = <RecoveryScreen view={v} t={t} heard={heard} onTap={onTap} />;
  else if (state === "COMPARE") screen = <CompareScreen view={v} t={t} onTap={onTap} />;
  else if (state === "SEATS" && v.seats) screen = <SeatScreen view={v} t={t} onTap={onTap} />;
  else if (state === "UPSELL" || state === "CONFIRM") screen = <ConfirmScreen view={v} t={t} onTap={onTap} />;
  else if (state === "PAY") screen = <PayScreen view={v} t={t} orderId={orderId} onTap={onTap} />;
  else if (state === "BILL") screen = <BillScreen view={v} t={t} orderId={orderId} onTap={onTap} />;
  else if (state === "END")
    screen = (
      <div className="flex flex-1 flex-col items-center justify-center gap-6">
        <CircleCheckBig aria-hidden="true" className="h-28 w-28 text-emerald-600 portrait:h-40 portrait:w-40" />
        <h1 className="m-0 text-6xl font-bold portrait:text-8xl">{t.thanks}</h1>
      </div>
    );
  else if (v.cards.length === 0 && state === "DISCOVER")
    screen = <PromptScreen view={v} t={t} text={result?.reply.text ?? ""} samples={configTried ? samplesFor(pack, lang) : []} onTap={onTap} onSay={(s) => sayText(s, "typed")} />;
  else screen = <BrowseScreen view={v} t={t} onTap={onTap} />;

  // One screen for every step, so the 3D character stays loaded: she has the room, and what there is to
  // choose floats beside her (under her on a standing screen).
  return (
    <>
      {setupNote}
      {judgeView}
      {panel}
      {/* The screen is zoomed to a fixed design size (useFitToScreen), so the compact spacing follows landscape, not the window's height. */}
      <div ref={setFrame} style={{ ...fit, ...accentVars(cfg?.brand?.accent) }} className="kiosk relative overflow-hidden bg-slate-100 text-foreground print:hidden">
        <Backdrop pack={pack} />
        <div className="absolute inset-x-0 top-0 z-20">{header}</div>
        <div
          // On a standing screen the card takes only the height this step needs, and she gets the rest.
          style={{ "--card-h": onGreeting ? "900px" : staff ? "1070px" : state === "SEATS" || state === "PAY" || state === "COMPARE" ? "980px" : "860px" } as React.CSSProperties}
          className="relative grid h-full min-h-0 landscape:grid-cols-[minmax(0,1fr)_664px] landscape:grid-rows-[minmax(0,1fr)_104px] portrait:grid-cols-[minmax(0,1fr)] portrait:grid-rows-[minmax(0,1fr)_var(--card-h)_176px]"
        >
          <section aria-label={t.aiAssistant} className="relative flex min-h-0 min-w-0 flex-col landscape:pt-[68px] portrait:pt-[112px]">
            <FaceStage
              scene
              source={face}
              expression={expression}
              activity={activity}
              caption={onGreeting && !listening && !result ? "" : caption}
              heardLive={partial}
              synthetic={browserTalking}
              onCharacterUnavailable={() => setWebgl(false)}
              t={t}
              className="min-h-0 flex-1"
            />
            <div className="absolute left-6 max-w-[300px] landscape:top-[128px] portrait:top-[176px] portrait:max-w-[420px]">{strip}</div>
            {/* Over her caption, so it never hides anything there is to press. */}
            {(!onGreeting && (repromptShown || (secondsLeft !== null && !presence.present))) && (
              <div
                role="status"
                className={`absolute inset-x-6 bottom-1 z-10 flex items-center justify-between gap-3 rounded-2xl px-5 py-3 text-lg font-medium shadow-lg portrait:text-2xl ${
                  secondsLeft !== null && !presence.present ? "bg-neutral-900 text-white" : "bg-primary/10 text-primary"
                }`}
              >
                <span>{secondsLeft !== null && !presence.present ? t.resetIn(secondsLeft) : t.stillThere}</span>
                {secondsLeft !== null && !presence.present && (
                  <Button type="button" variant="secondary" size="pill" onClick={() => setPoke((n) => n + 1)}>
                    {t.imHere}
                  </Button>
                )}
              </div>
            )}
          </section>

          <div className="relative flex min-h-0 min-w-0 flex-col overflow-hidden rounded-[32px] border border-white/70 bg-white/85 shadow-[0_30px_80px_-30px_rgba(15,23,42,0.55)] backdrop-blur-xl landscape:row-span-2 landscape:mb-5 landscape:mr-6 landscape:mt-[92px] portrait:mx-6">
            {onGreeting ? (
              attract ? (
                <div className="flex h-full flex-col p-8 portrait:p-10">
                  <IdleScreen t={t} onWake={wake} />
                </div>
              ) : (
                /* If it does not fit it scrolls from the top rather than losing the headline. */
                <main className="flex h-full w-full flex-col gap-8 overflow-y-auto px-8 py-5 [justify-content:safe_center] landscape:gap-4 portrait:px-10 portrait:py-8">
              <div className="flex flex-col gap-3">
                <h1 className="m-0 text-[52px] font-extrabold leading-[1.05] tracking-tight portrait:text-7xl landscape:text-[40px]">{t.greetingTitle}</h1>
                <p className="m-0 text-xl text-slate-500 portrait:text-3xl">{(cfg?.languages ?? DEFAULT_LANGUAGES).length > 1 || autoAvailable ? t.greetingSub : t.greetingSubOne}</p>
                {cfg?.consentText && <p className="m-0 max-w-[60ch] text-base text-slate-500 portrait:text-2xl">{cfg.consentText}</p>}
              </div>
              <LanguagePicker lang={lang} onLang={pickLang} auto={autoLang} autoAvailable={autoAvailable} onAuto={pickAuto} large allowed={cfg?.languages ?? DEFAULT_LANGUAGES} />
              <div className="relative">
                {!listening && !micBlocked && (
                  <span className="pointer-events-none absolute inset-0 animate-pulse rounded-full bg-primary/25 blur-xl" aria-hidden="true" />
                )}
                <button
                  onClick={toggleMic}
                  disabled={micBlocked}
                  className="relative flex h-24 w-full items-center justify-center gap-5 rounded-full bg-gradient-to-b from-primary/85 to-primary text-[28px] font-semibold text-white shadow-[0_20px_44px_-14px_rgba(37,99,235,0.75)] transition active:scale-[0.99] disabled:bg-none disabled:bg-gray-300 disabled:shadow-none portrait:h-40 portrait:text-[42px]"
                >
                  <span className="flex h-16 w-16 items-center justify-center rounded-full bg-white portrait:h-24 portrait:w-24">
                    {listening ? <Square aria-hidden="true" className="h-7 w-7 fill-primary text-primary" /> : <Mic aria-hidden="true" className="h-8 w-8 text-primary portrait:h-12 portrait:w-12" />}
                  </span>
                  {connecting ? t.connecting : listening ? t.listening : t.tapToSpeak}
                </button>
              </div>
              {cfg?.offers && (
                <div className="grid grid-cols-2 gap-4 portrait:grid-cols-1" role="group" aria-label={t.tapOne}>
                  {cfg.offers.map((o) => (
                    <button
                      key={o.pack}
                      onClick={() => {
                        setPack(o.pack);
                        setCustomerActs((n) => n + 1);
                        void send({ source: "tap", tap: { kind: "button", value: TAP.start }, pack: o.pack });
                      }}
                      className="min-h-[88px] rounded-3xl border-[1.5px] border-neutral-900 bg-white px-6 text-2xl font-bold hover:bg-gray-50 portrait:min-h-[120px] portrait:text-4xl"
                    >
                      {o.name}
                    </button>
                  ))}
                </div>
              )}
              {configTried && samplesFor(pack, lang).length === 0 ? (
                <OnOffer t={t} onSay={(s) => sayText(s, "typed")} />
              ) : (
                <SuggestionCards samples={configTried ? samplesFor(pack, lang) : []} label={t.trySaying} onSay={(s) => sayText(s, "typed")} />
              )}
              {typeBox(false)}
                </main>
              )
            ) : (
              <div className="flex min-h-0 flex-1 flex-col">
                <main className="flex min-h-0 flex-1 flex-col overflow-y-auto px-7 py-6 portrait:px-10 portrait:py-8">
                  {/* keyed by what is on screen, so a change the assistant makes (new tickets, a route, the confirmation) eases in */}
                  <div
                    key={`${staff ? "staff" : state}|${v.options?.map((o) => o.id).join(",") ?? ""}|${v.cards.map((c) => c.id).join(",")}|${v.route ? v.route.to : ""}`}
                    className="screen-in flex flex-1 flex-col"
                  >
                    {!staff && <Steps state={state} t={t} />}
                    {v.route && !staff && <RouteCardView route={v.route} />}
                    {screen}
                  </div>
                </main>
                {/* The order so far sits under the scrolling part, never on top of the buttons that part holds. */}
                {v.several && !staff && v.cart.length > 0 && (state === "DISCOVER" || state === "BROWSE" || state === "COMPARE") && (
                  <div className="shrink-0 px-5 pb-4 portrait:px-8 portrait:pb-6">
                    <OrderBar view={v} t={t} onTap={onTap} />
                  </div>
                )}
              </div>
            )}
          </div>

          <div className="relative flex min-w-0 flex-col justify-end gap-2 px-6 pb-4 landscape:col-start-1">
            {onGreeting ? (
              <>
                {health?.setup?.attention && (
                  <p role="status" className="m-0 truncate rounded-xl bg-amber-50/95 px-3 py-1.5 text-sm text-amber-900 portrait:text-lg">
                    <span className="font-semibold">{health.setup.summary}</span> {health.setup.line}
                  </p>
                )}
                <footer className="flex flex-col gap-0.5 rounded-2xl bg-white/75 px-4 py-2 text-[13px] text-slate-600 backdrop-blur portrait:text-lg">
                  <span className="flex items-center gap-2">
                    <Lock aria-hidden="true" className="h-4 w-4 shrink-0" />
                    {t.privacy.replace("30", String(Math.round((cfg?.thresholds.resetMs ?? 30_000) / 1000)))}
                  </span>
                  <span className="flex items-center gap-2">
                    <span className={`mx-1 h-2 w-2 shrink-0 rounded-full ${liveOn ? "bg-emerald-500" : "bg-slate-400"}`} aria-hidden="true" />
                    {modeLine}
                  </span>
                </footer>
              </>
            ) : (
              <>
                {!staff && state !== "END" && (
                  <footer className="flex min-w-0 items-end gap-3">
                    {micButton}
                    {typeBox(true)}
                    <Button type="button" variant="secondary" size="pill" onClick={() => onTap("button", TAP.restart)} className="h-14 shrink-0 bg-white/90 portrait:h-16">
                      <RotateCcw aria-hidden="true" />
                      {t.startOver}
                    </Button>
                  </footer>
                )}
              </>
            )}
          </div>
        </div>
        {cfg?.capture && orderId && contactDone !== orderId && !staff && (state === "PAY" || state === "BILL") && (
          <ContactCard key={orderId} t={t} ask={cfg.capture} note={cfg.consentText ?? ""} onSave={saveContact} onSkip={() => setContactDone(orderId)} onActivity={() => setCustomerActs((n) => n + 1)} />
        )}
      </div>
      {state === "BILL" && view && <PrintReceipt view={view} t={t} orderId={orderId} />}
    </>
  );
}
