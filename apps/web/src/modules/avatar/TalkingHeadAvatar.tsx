"use client";

import { useEffect, useRef } from "react";
import type { Expression } from "@/core/providers";
import { avatarCues, type Gesture } from "./director";
import { MouthDriver } from "./mouthDriver";
import type { Activity } from "./ProceduralCharacter";

/**
 * The 3D counter assistant (the default face in both tiers): TalkingHead (met4citizen/TalkingHead, MIT) showing a rigged girl avatar
 * (one of FACES below, from that project's examples) with blinking, eye contact, head movement and moods, all drawn in the browser.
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
  /** Show this model (a file of FACES) instead of the best one there: for the camera simulator, which needs two different people. */
  face?: string;
  /** Show her from head to toe (the kiosk's full screen) instead of from the waist up. */
  full?: boolean;
};

const BASE = "/talkinghead";
/** Framing of the waist-up view, tuned by eye. */
const VIEW = { cameraDistance: -1.4, cameraX: 0, cameraY: -0.38 };
/**
 * The faces, best first: the first one whose file is there is shown. `avaturn.glb` is licensed for non-commercial use only, so it is not in
 * the repository: a computer that has the file shows it, every other one shows the free `mpfb.glb` (see public/avatars/NOTICE.md).
 * Each is tuned by eye: light (too much washes the skin out), how far the voice opens the mouth, and how dark the tongue and teeth are
 * (bright ones read as a tongue sticking out).
 */
const FACES = [
  { url: "/avatars/avaturn.glb", ambient: 2, direct: 18, environment: 0.8, mouth: 0.35, tongue: 0.65, teeth: 0.8 },
  { url: "/avatars/mpfb.glb", ambient: 1, direct: 12, environment: 0.55, mouth: 0.45, tongue: 0.35, teeth: 0.6 },
];

async function pickFace(): Promise<(typeof FACES)[number]> {
  for (const face of FACES.slice(0, -1)) {
    try {
      if ((await fetch(face.url, { method: "HEAD" })).ok) return face;
    } catch {
      /* not reachable: the next one */
    }
  }
  return FACES[FACES.length - 1];
}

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
  playGesture(name: Gesture, seconds: number): void;
  stopGesture(ms: number): void;
  dispose?(): void;
  stop?(): void;
  mtAvatar?: Record<string, { realtime?: number | null; needsUpdate?: boolean }>;
  scene?: { environmentIntensity?: number };
  armature?: { traverse(fn: (o: { name: string; material?: { color?: { setScalar(v: number): void } } }) => void): void };
  /** TalkingHead's estimate: the model's eye level plus 0.2 m. */
  avatarHeight?: number;
  camera?: { fov: number };
};

/**
 * Framing of the whole figure, from the model's own height: feet just above the bottom edge, and room over her
 * hair (which stands well above that estimate, and was cut flat when the margin was thinner).
 */
function fullView(head: Head) {
  const bottom = -0.07;
  const span = (head.avatarHeight ?? 1.7) + 0.14 - bottom; // metres from the bottom edge to the top one
  const half = Math.tan(((head.camera?.fov ?? 10) * Math.PI) / 360);
  // 12 is the distance TalkingHead adds itself for its "full" view
  return { cameraDistance: span / (2 * half) - 12, cameraX: 0, cameraY: (-2 * bottom) / span };
}

export function TalkingHeadAvatar({ expression, activity, audio = null, synthetic = false, onUnavailable, label = "Assistant", full = false, face }: Props) {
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
    let look = FACES[FACES.length - 1];
    let unsubscribe: (() => void) | undefined;

    (async () => {
      try {
        look = FACES.find((f) => f.url === face) ?? (await pickFace());
        ensureImportMap();
        const url = `${BASE}/talkinghead.mjs`;
        const mod = (await import(/* webpackIgnore: true */ url)) as { TalkingHead: new (node: HTMLElement, opt: Record<string, unknown>) => Head };
        if (dead) return;
        head = new mod.TalkingHead(el, {
          lipsyncModules: ["en"],
          lipsyncLang: "en",
          cameraView: "mid",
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
          lightAmbientIntensity: look.ambient,
          lightDirectIntensity: look.direct,
        });
        await head.showAvatar({ url: look.url, body: "F", avatarMood: "neutral", lipsyncLang: "en" });
        if (dead) {
          head.dispose?.();
          return;
        }
        if (head.scene) head.scene.environmentIntensity = look.environment;
        head.armature?.traverse((o) => {
          if (/tongue/i.test(o.name)) o.material?.color?.setScalar(look.tongue);
          else if (/teeth/i.test(o.name)) o.material?.color?.setScalar(look.teeth);
        });
        // The camera sits below her face, so looking at it lowered her lids until her eyes seemed half shut: keep the eyes level.
        const lids = head.mtAvatar?.eyesLookDown;
        if (lids) Object.assign(lids, { realtime: 0, needsUpdate: true });
        headRef.current = head;
        if (process.env.NODE_ENV !== "production") (window as unknown as { __aivaHead?: Head }).__aivaHead = head; // for tuning the framing in development
        head.setView(full ? "full" : "mid", full ? fullView(head) : VIEW); // the constructor's camera options are applied before the layout is known
        unsubscribe = avatarCues.subscribe((cue) => {
          try {
            if ("gesture" in cue) {
              head?.stopGesture(300); // or the other arm stays where the last gesture left it
              return head?.playGesture(cue.gesture.name, cue.gesture.seconds);
            }
            if (live.current.activity === "thinking") return; // she is looking away to think
            const { x, y } = cue.look;
            const box = el.getBoundingClientRect();
            // Offsets from her own face, not from the middle of the page: she stands to one side of it.
            head?.lookAt(box.left + box.width / 2 + x * window.innerWidth, box.top + box.height * (full ? 0.12 : 0.25) + y * window.innerHeight * 0.5, 2500);
          } catch {
            /* a gesture is never worth a crash */
          }
        });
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
        const voice = mouth.step(dt, act === "speaking", syn);
        const open = voice.open * look.mouth;
        const { wide } = voice;
        if (voice.open > 0.03) {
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
      unsubscribe?.();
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
