"use client";

import { useEffect, useRef } from "react";
import type { Expression } from "@/core/providers";
import { MouthDriver } from "./mouthDriver";
import type { Activity } from "./ProceduralCharacter";

/**
 * The 3D counter assistant (the default face in both tiers): TalkingHead (met4citizen/TalkingHead, MIT) showing a rigged girl avatar
 * (public/avatars/brunette.glb, from that project's examples) with blinking, eye contact, head movement and moods, all drawn in the browser.
 *
 * The voice is played by the page (LiveKit's audio element, or the browser's speech), NOT by TalkingHead, so its own speech engine is
 * unused. Instead its mouth blend shapes are set every frame from the voice (see MouthDriver): the mouth cannot drift from the sound,
 * and nothing is added to the delay. If anything fails to load, `onUnavailable` is called and the page falls back to a simpler character.
 */
type Props = {
  expression: Expression;
  activity: Activity;
  audio?: MediaStream | null;
  synthetic?: boolean;
  onUnavailable?: () => void;
  label?: string;
};

const BASE = "/talkinghead";
const AVATAR_URL = "/avatars/brunette.glb";

/** TalkingHead imports "three" and "three/addons/...": map those names to the copies in public/vendor/three (see scripts/vendor-three.mjs). */
function ensureImportMap(): void {
  if (document.querySelector('script[type="importmap"][data-aiva]')) return;
  const s = document.createElement("script");
  s.type = "importmap";
  s.dataset.aiva = "1";
  s.textContent = JSON.stringify({ imports: { three: "/vendor/three/three.module.js", "three/addons/": "/vendor/three/addons/" } });
  document.head.appendChild(s);
}

type Head = {
  showAvatar(o: Record<string, unknown>, onprogress?: unknown): Promise<void>;
  setView(view: string, opt?: Record<string, number>): void;
  setMood(m: string): void;
  makeEyeContact(ms: number): void;
  lookAt(x: number | null, y: number | null, ms: number): void;
  lookAtCamera(ms: number): void;
  dispose?(): void;
  stop?(): void;
  mtAvatar?: Record<string, { realtime?: number | null; needsUpdate?: boolean }>;
};

export function TalkingHeadAvatar({ expression, activity, audio = null, synthetic = false, onUnavailable, label = "Assistant" }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const live = useRef({ expression, activity, synthetic });
  const driver = useRef<MouthDriver | null>(null);
  const headRef = useRef<Head | null>(null);
  live.current = { expression, activity, synthetic };

  useEffect(() => {
    driver.current?.setAudio(audio);
  }, [audio]);

  // the flow's states: moods, eye contact, a thoughtful look
  useEffect(() => {
    const head = headRef.current;
    if (!head) return;
    try {
      head.setMood(expression === "happy" ? "happy" : expression === "sorry" ? "sad" : "neutral");
      if (activity === "listening") head.makeEyeContact(4000);
      else if (activity === "thinking") head.lookAt(window.innerWidth * 0.78, window.innerHeight * 0.12, 1800);
      else head.lookAtCamera(1500);
    } catch {
      /* a mood is never worth a crash */
    }
  }, [expression, activity]);

  useEffect(() => {
    const el = host.current;
    if (!el) return;
    let dead = false;
    let raf = 0;
    let head: Head | null = null;
    const mouth = new MouthDriver();
    driver.current = mouth;
    mouth.setAudio(audio);

    (async () => {
      try {
        ensureImportMap();
        const url = `${BASE}/talkinghead.mjs`;
        const mod = (await import(/* webpackIgnore: true */ url)) as { TalkingHead: new (node: HTMLElement, opt: Record<string, unknown>) => Head };
        if (dead) return;
        head = new mod.TalkingHead(el, {
          lipsyncModules: ["en"],
          lipsyncLang: "en",
          cameraView: "upper",
          cameraRotateEnable: false,
          cameraPanEnable: false,
          cameraZoomEnable: false,
          modelPixelRatio: Math.min(window.devicePixelRatio || 1, 2),
          modelFPS: 30,
          avatarMood: "neutral",
          avatarMute: true, // the page plays the voice; TalkingHead's own speech engine is not used
          avatarIdleEyeContact: 0.35,
          avatarIdleHeadMove: 0.6,
          avatarSpeakingEyeContact: 0.6,
          avatarSpeakingHeadMove: 0.5,
          lightAmbientIntensity: 2.2,
          lightDirectIntensity: 24,
        });
        await head.showAvatar({ url: AVATAR_URL, body: "F", avatarMood: "neutral", lipsyncLang: "en" });
        if (dead) {
          head.dispose?.();
          return;
        }
        headRef.current = head;
        if (process.env.NODE_ENV !== "production") (window as unknown as { __aivaHead?: Head }).__aivaHead = head; // for tuning the framing in development
        head.setView("upper", { cameraDistance: -0.75, cameraX: 0, cameraY: 0.03 }); // head and shoulders, centred (the constructor's camera options are applied before the layout is known)
      } catch (e) {
        console.warn("3D assistant (TalkingHead) unavailable, using the simpler character:", e);
        if (!dead) onUnavailable?.();
        return;
      }

      // the voice -> the mouth, every frame
      const names = ["jawOpen", "viseme_aa", "viseme_E", "viseme_I", "viseme_O", "viseme_U", "mouthFunnel"] as const;
      const set = (name: string, v: number | null) => {
        const m = head?.mtAvatar?.[name];
        if (m) Object.assign(m, { realtime: v, needsUpdate: true });
      };
      let driving = false;
      let last = performance.now();
      const tick = (now: number) => {
        raf = requestAnimationFrame(tick);
        const dt = Math.min(0.05, (now - last) / 1000);
        last = now;
        const { activity: act, synthetic: syn } = live.current;
        const { open, wide } = mouth.step(dt, act === "speaking", syn);
        if (open > 0.03) {
          driving = true;
          set("jawOpen", open * 0.6);
          set("viseme_aa", open * (0.55 + 0.45 * (1 - wide)));
          set("viseme_E", open * wide * 0.55);
          set("viseme_I", open * wide * 0.35);
          set("viseme_O", open * (1 - wide) * 0.4);
          set("viseme_U", open * (1 - wide) * 0.15);
          set("mouthFunnel", open * (1 - wide) * 0.25);
        } else if (driving) {
          driving = false; // hand the mouth back to TalkingHead's own idle behaviour
          for (const n of names) set(n, null);
        }
      };
      raf = requestAnimationFrame(tick);
    })();

    return () => {
      dead = true;
      cancelAnimationFrame(raf);
      mouth.dispose();
      driver.current = null;
      headRef.current = null;
      try {
        head?.stop?.();
        head?.dispose?.();
      } catch {
        /* already gone */
      }
      el.replaceChildren();
    };
    // built once; props flow through refs
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return <div ref={host} role="img" aria-label={`${label}, ${expression}`} className="absolute inset-0" />;
}
