"use client";

import { useEffect, useRef } from "react";
import type { Expression } from "@/core/providers";

/**
 * The FALLBACK 3D counter assistant (the default is TalkingHeadAvatar): a friendly stylised character, drawn in the browser (three.js), with no model file, no server and no GPU
 * beyond the screen's own. It lives on the same page that plays the voice, so its mouth cannot drift from the sound:
 *   - Tier 1: the agent's voice is analysed as it plays (loudness opens the jaw, brightness widens the mouth);
 *   - Tier 0: the browser's own voice cannot be tapped, so the mouth moves in a speech-like rhythm while it speaks.
 * It blinks, breathes and sways when idle, and shows the flow's states: listening (leans in, eyes wide), thinking (looks up, slow nod),
 * happy, sorry. If WebGL is not available it calls `onUnavailable` and the page falls back to the drawn face.
 */
export type Activity = "idle" | "listening" | "speaking" | "thinking";

type Props = {
  expression: Expression;
  activity: Activity;
  /** The agent's voice as it plays (Tier 1). The mouth follows its loudness and brightness. */
  audio?: MediaStream | null;
  /** True while a voice we cannot analyse is speaking (the browser's): the mouth then follows a speech-like rhythm. */
  synthetic?: boolean;
  onUnavailable?: () => void;
  label?: string;
};

type Live = { expression: Expression; activity: Activity; synthetic: boolean };

export function ProceduralCharacter({ expression, activity, audio = null, synthetic = false, onUnavailable, label = "Assistant" }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const live = useRef<Live>({ expression, activity, synthetic });
  const setAudio = useRef<(s: MediaStream | null) => void>(() => {});
  live.current = { expression, activity, synthetic };

  useEffect(() => {
    setAudio.current(audio);
  }, [audio]);

  useEffect(() => {
    const el = host.current;
    if (!el) return;
    let stop = () => {};
    let dead = false;

    (async () => {
      let THREE: typeof import("three");
      try {
        THREE = await import("three");
      } catch {
        onUnavailable?.();
        return;
      }
      if (dead) return;

      let renderer: import("three").WebGLRenderer;
      try {
        renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
      } catch {
        onUnavailable?.();
        return;
      }
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      renderer.domElement.style.cssText = "position:absolute;inset:0;width:100%;height:100%;display:block";
      el.appendChild(renderer.domElement);

      const scene = new THREE.Scene();
      const camera = new THREE.PerspectiveCamera(28, 1, 0.1, 50);
      scene.add(new THREE.AmbientLight(0xffffff, 1.15));
      const key = new THREE.DirectionalLight(0xfff1e0, 2.0);
      key.position.set(2.5, 3.5, 5);
      scene.add(key);
      const rim = new THREE.DirectionalLight(0xbcd2ff, 0.9);
      rim.position.set(-3, 2, -3);
      scene.add(rim);

      const own: { dispose(): void }[] = [];
      const mat = (color: number, rough = 0.7) => {
        const m = new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: 0 });
        own.push(m);
        return m;
      };
      const geo = <G extends import("three").BufferGeometry>(g: G): G => {
        own.push(g);
        return g;
      };
      const SKIN = 0xd9a07a;
      const skin = mat(SKIN, 0.62);
      const hairM = mat(0x17161d, 0.45);
      const white = mat(0xfafafa, 0.35);
      const dark = mat(0x2a1812, 0.4);
      const suit = mat(0x1d2a4a, 0.55);
      const lipM = mat(0xa8473f, 0.5);
      const cavityM = new THREE.MeshBasicMaterial({ color: 0x3b1117 });
      own.push(cavityM);
      const blushM = new THREE.MeshBasicMaterial({ color: 0xe0605a, transparent: true, opacity: 0.16 });
      own.push(blushM);

      const rig = new THREE.Group();
      scene.add(rig);
      const head = new THREE.Group();
      rig.add(head);

      const sphere = (r: number, m: import("three").Material, sx = 1, sy = 1, sz = 1) => {
        const mesh = new THREE.Mesh(geo(new THREE.SphereGeometry(r, 40, 28)), m);
        mesh.scale.set(sx, sy, sz);
        return mesh;
      };

      // head, ears, nose, cheeks
      head.add(sphere(1, skin, 0.9, 1.0, 0.92));
      for (const s of [-1, 1]) {
        const ear = sphere(0.2, skin, 0.5, 1, 0.6);
        ear.position.set(s * 0.9, -0.02, -0.02);
        head.add(ear);
        const blush = new THREE.Mesh(geo(new THREE.CircleGeometry(0.17, 24)), blushM);
        blush.position.set(s * 0.5, -0.28, 0.82);
        blush.rotation.y = s * 0.45;
        head.add(blush);
      }
      const nose = sphere(0.11, mat(0xcb8c68, 0.6), 0.9, 1.15, 0.9);
      nose.position.set(0, -0.12, 0.92);
      head.add(nose);

      // hair: a cap, a fringe, and sideburns
      const cap = new THREE.Mesh(geo(new THREE.SphereGeometry(1.025, 40, 28, 0, Math.PI * 2, 0, 1.08)), hairM);
      cap.scale.set(0.925, 1.03, 0.95);
      cap.position.set(0, 0.015, -0.05);
      cap.rotation.x = -0.12;
      head.add(cap);
      const fringe = sphere(0.6, hairM, 1.1, 0.3, 0.62);
      fringe.position.set(-0.1, 0.72, 0.5);
      fringe.rotation.z = 0.2;
      head.add(fringe);
      for (const s of [-1, 1]) {
        const burn = sphere(0.14, hairM, 0.6, 1.5, 0.7);
        burn.position.set(s * 0.82, 0.18, 0.28);
        head.add(burn);
      }

      // eyes: white, iris, pupil, a catch-light, and a lid that closes from the top
      type Eye = { lid: import("three").Mesh; gaze: import("three").Group };
      const eyes: Eye[] = [];
      for (const s of [-1, 1]) {
        const eye = new THREE.Group();
        eye.position.set(s * 0.36, 0.14, 0.78);
        eye.add(sphere(0.17, white, 1, 1, 0.55));
        const gaze = new THREE.Group();
        gaze.position.z = 0.07;
        const iris = sphere(0.095, dark, 1, 1, 0.5);
        gaze.add(iris);
        const pupil = sphere(0.05, mat(0x050505, 0.3), 1, 1, 0.5);
        pupil.position.z = 0.03;
        gaze.add(pupil);
        const spark = sphere(0.022, white, 1, 1, 1);
        spark.position.set(0.035, 0.04, 0.06);
        gaze.add(spark);
        eye.add(gaze);
        const lidGeo = geo(new THREE.CircleGeometry(0.19, 24));
        lidGeo.translate(0, -0.19, 0); // pivot at the top, so scaling Y closes it downward
        const lid = new THREE.Mesh(lidGeo, skin);
        lid.position.set(0, 0.19, 0.115);
        lid.scale.y = 0.001;
        eye.add(lid);
        head.add(eye);
        eyes.push({ lid, gaze });
      }

      // brows
      const brows: import("three").Mesh[] = [];
      for (const s of [-1, 1]) {
        const brow = new THREE.Mesh(geo(new THREE.BoxGeometry(0.3, 0.05, 0.05)), hairM);
        brow.position.set(s * 0.36, 0.45, 0.84);
        head.add(brow);
        brows.push(brow);
      }

      // mouth: a lip line (smile or frown), or, when open, lips around a dark cavity with teeth
      const mouth = new THREE.Group();
      mouth.position.set(0, -0.45, 0.86);
      head.add(mouth);
      const rim2 = new THREE.Mesh(geo(new THREE.CircleGeometry(1, 32)), lipM);
      rim2.position.z = 0.0;
      mouth.add(rim2);
      const cavity = new THREE.Mesh(geo(new THREE.CircleGeometry(1, 32)), cavityM);
      cavity.position.z = 0.004;
      mouth.add(cavity);
      const teeth = new THREE.Mesh(geo(new THREE.PlaneGeometry(1.5, 0.5)), white);
      teeth.position.z = 0.006;
      mouth.add(teeth);
      let lipLine: import("three").Mesh | null = null;
      let builtSmile = 99;
      const buildLip = (smile: number) => {
        if (lipLine) {
          mouth.remove(lipLine);
          lipLine.geometry.dispose();
        }
        const curve = new THREE.QuadraticBezierCurve3(
          new THREE.Vector3(-0.16, 0.02 * smile, 0),
          new THREE.Vector3(0, -0.07 * smile, 0),
          new THREE.Vector3(0.16, 0.02 * smile, 0),
        );
        lipLine = new THREE.Mesh(new THREE.TubeGeometry(curve, 20, 0.02, 8, false), lipM);
        lipLine.position.z = 0.012;
        mouth.add(lipLine);
        builtSmile = smile;
      };
      buildLip(0.4);
      own.push({ dispose: () => lipLine?.geometry.dispose() });

      // neck, shoulders, shirt collar and tie
      const neck = new THREE.Mesh(geo(new THREE.CylinderGeometry(0.36, 0.42, 0.7, 24)), skin);
      neck.position.set(0, -1.1, -0.02);
      rig.add(neck);
      const body = sphere(1, suit, 1.7, 0.85, 0.95);
      body.position.set(0, -2.2, -0.05);
      rig.add(body);
      const collar = new THREE.Mesh(geo(new THREE.ConeGeometry(0.5, 0.75, 4)), white);
      collar.rotation.set(Math.PI, Math.PI / 4, 0);
      collar.scale.set(1.15, 1, 0.55);
      collar.position.set(0, -1.6, 0.7);
      rig.add(collar);
      const tie = new THREE.Mesh(geo(new THREE.ConeGeometry(0.17, 0.95, 4)), mat(0x2b6cd9, 0.5));
      tie.rotation.set(Math.PI, Math.PI / 4, 0);
      tie.scale.set(1, 1, 0.5);
      tie.position.set(0, -1.86, 0.8);
      rig.add(tie);

      // ---- the voice ----
      let ctx: AudioContext | null = null;
      let analyser: AnalyserNode | null = null;
      let source: MediaStreamAudioSourceNode | null = null;
      const time = new Uint8Array(512);
      const freq = new Uint8Array(256);
      const attach = (stream: MediaStream | null) => {
        try {
          source?.disconnect();
        } catch {
          /* already gone */
        }
        source = null;
        analyser = null;
        if (!stream || stream.getAudioTracks().length === 0) return;
        try {
          ctx ??= new AudioContext();
          void ctx.resume();
          analyser = ctx.createAnalyser();
          analyser.fftSize = 512;
          analyser.smoothingTimeConstant = 0.35;
          source = ctx.createMediaStreamSource(stream); // analysed only: the page's own audio element still plays it
          source.connect(analyser);
        } catch {
          analyser = null;
        }
      };
      setAudio.current = attach;
      attach(audio);

      // ---- sizing ----
      const resize = () => {
        const w = Math.max(1, el.clientWidth);
        const h = Math.max(1, el.clientHeight);
        renderer.setSize(w, h, false);
        camera.aspect = w / h;
        const fov = (camera.fov * Math.PI) / 180;
        const needW = 4.1; // world width that must fit: head and ears, with the shoulders cropped by the frame
        const needH = 5.0;
        camera.position.set(0, -0.42, Math.max(needH / 2 / Math.tan(fov / 2), needW / 2 / Math.tan(fov / 2) / camera.aspect));
        camera.lookAt(0, -0.42, 0);
        camera.updateProjectionMatrix();
      };
      const ro = new ResizeObserver(resize);
      ro.observe(el);
      resize();

      // ---- the animation ----
      const clamp = (v: number, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, v));
      const st = { mouth: 0, wide: 0.5, smile: 0.4, brow: 0, tilt: 0, lean: 0, lookX: 0, lookY: 0, open: 1, blink: 0, nextBlink: 2.2, blinkT: -1, phase: 0 };
      let last = performance.now();
      const t0 = last;
      let raf = 0;

      const tick = (now: number) => {
        raf = requestAnimationFrame(tick);
        const dt = Math.min(0.05, (now - last) / 1000);
        last = now;
        const t = (now - t0) / 1000;
        const { expression: ex, activity: act, synthetic: syn } = live.current;
        const k = (rate: number) => 1 - Math.exp(-dt * rate);

        // what the face feels
        const smileT = ex === "happy" ? 0.95 : ex === "sorry" ? -0.35 : act === "thinking" ? 0.1 : act === "listening" ? 0.3 : 0.42;
        const browT = ex === "sorry" ? 0.5 : ex === "happy" ? 0.15 : act === "listening" ? 0.25 : act === "thinking" ? 0.35 : 0;
        const openT = act === "listening" ? 1.12 : act === "thinking" ? 0.88 : 1;
        const tiltT = act === "listening" ? 0.07 : act === "thinking" ? -0.06 : 0;
        const leanT = act === "listening" ? 0.18 : 0;
        const lookXT = act === "thinking" ? 0.5 : 0;
        const lookYT = act === "thinking" ? 0.55 : 0;
        st.smile += (smileT - st.smile) * k(5);
        st.brow += (browT - st.brow) * k(6);
        st.open += (openT - st.open) * k(6);
        st.tilt += (tiltT - st.tilt) * k(3);
        st.lean += (leanT - st.lean) * k(3);
        st.lookX += (lookXT - st.lookX) * k(5);
        st.lookY += (lookYT - st.lookY) * k(5);

        // the voice -> the mouth
        let openTarget = 0;
        let wideTarget = 0.5;
        if (syn && act === "speaking") {
          st.phase += dt * Math.PI * 2 * 6.4;
          const env = 0.5 + 0.5 * Math.sin(st.phase) * Math.sin(st.phase * 0.31 + 1.3);
          openTarget = 0.22 + 0.6 * Math.pow(clamp(env), 1.3);
          wideTarget = 0.5 + 0.35 * Math.sin(st.phase * 0.47);
        } else if (analyser) {
          analyser.getByteTimeDomainData(time);
          let sum = 0;
          for (let i = 0; i < time.length; i++) {
            const v = (time[i] - 128) / 128;
            sum += v * v;
          }
          const rms = Math.sqrt(sum / time.length);
          openTarget = clamp((rms - 0.012) * 7.5);
          if (openTarget > 0.05) {
            analyser.getByteFrequencyData(freq);
            let num = 0;
            let den = 0;
            for (let i = 2; i < 100; i++) {
              num += i * freq[i];
              den += freq[i];
            }
            const centroid = den > 0 ? num / den : 30; // bins of ~31 Hz at 16 kHz sampling, ~47 Hz at 48 kHz
            wideTarget = clamp((centroid - 12) / 40);
          }
        }
        st.mouth += (openTarget - st.mouth) * k(openTarget > st.mouth ? 28 : 16);
        st.wide += (wideTarget - st.wide) * k(10);

        // blinking
        if (st.blinkT < 0 && t > st.nextBlink) {
          st.blinkT = 0;
          st.nextBlink = t + 2.4 + Math.random() * 3.2;
        }
        if (st.blinkT >= 0) {
          st.blinkT += dt;
          const p = st.blinkT / 0.17;
          st.blink = p < 0.5 ? p * 2 : Math.max(0, 2 - p * 2);
          if (p >= 1) {
            st.blinkT = -1;
            st.blink = 0;
          }
        }

        // pose: sway and breathe, lean in to listen, nod slowly when thinking
        const nod = act === "thinking" ? Math.sin(t * 1.6) * 0.04 : act === "speaking" ? Math.sin(t * 3.1) * 0.012 * st.mouth : 0;
        head.rotation.y = Math.sin(t * 0.55) * 0.07 + st.lookX * 0.06;
        head.rotation.x = Math.sin(t * 0.8 + 1) * 0.03 + nod - st.lookY * 0.05;
        head.rotation.z = st.tilt + Math.sin(t * 0.43) * 0.02;
        rig.position.z = st.lean;
        rig.position.y = Math.sin(t * 1.25) * 0.018;
        body.scale.y = 0.95 + Math.sin(t * 1.25) * 0.012;

        // face
        for (const [i, e] of eyes.entries()) {
          const closed = clamp(st.blink + (1 - st.open) * 0.6 + (ex === "happy" ? 0.18 : 0));
          e.lid.scale.y = Math.max(0.001, closed);
          e.gaze.position.x = st.lookX * 0.05 * (i === 0 ? 1 : 1);
          e.gaze.position.y = st.lookY * 0.045;
        }
        brows.forEach((b, i) => {
          const s = i === 0 ? -1 : 1;
          const oddRaise = act === "thinking" && s === 1 ? 0.06 : 0;
          b.position.y = 0.45 + st.brow * 0.07 + oddRaise;
          b.rotation.z = s * -st.brow * 0.38 * (ex === "sorry" ? 1 : 0.3) + (ex === "sorry" ? 0 : s * 0.04 * Math.sin(t * 0.7));
        });
        const openness = st.mouth;
        const w = 0.15 + st.wide * 0.07 - openness * 0.025 + (ex === "happy" ? 0.03 : 0);
        const h = 0.012 + openness * 0.17;
        const isOpen = openness > 0.07;
        rim2.visible = cavity.visible = isOpen;
        teeth.visible = isOpen && openness > 0.2;
        if (lipLine) lipLine.visible = !isOpen;
        rim2.scale.set(w * 1.0 + 0.02, h + 0.022, 1);
        cavity.scale.set(w, h, 1);
        teeth.scale.set(w * 0.62, Math.min(0.32, h * 0.55), 1);
        teeth.position.y = h * 0.52;
        if (!isOpen && Math.abs(st.smile - builtSmile) > 0.03) buildLip(st.smile);
        if (lipLine) lipLine.scale.x = 1 + (ex === "happy" ? 0.12 : 0);
        mouth.position.y = -0.45 - (isOpen ? openness * 0.02 : 0);

        renderer.render(scene, camera);
      };
      raf = requestAnimationFrame(tick);

      // A kiosk runs for days: the browser may drop the graphics context (a GPU reset, memory pressure). Let it restore; only if it does
      // not come back within a few seconds does the page fall back to the drawn face.
      let giveUp: number | undefined;
      const lost = (e: Event) => {
        e.preventDefault();
        giveUp = window.setTimeout(() => onUnavailable?.(), 4000);
      };
      const restored = () => window.clearTimeout(giveUp);
      renderer.domElement.addEventListener("webglcontextlost", lost);
      renderer.domElement.addEventListener("webglcontextrestored", restored);

      stop = () => {
        cancelAnimationFrame(raf);
        ro.disconnect();
        window.clearTimeout(giveUp);
        renderer.domElement.removeEventListener("webglcontextlost", lost);
        renderer.domElement.removeEventListener("webglcontextrestored", restored);
        setAudio.current = () => {};
        try {
          source?.disconnect();
        } catch {
          /* already gone */
        }
        void ctx?.close();
        own.forEach((o) => o.dispose());
        renderer.dispose();
        renderer.domElement.remove();
      };
    })();

    return () => {
      dead = true;
      stop();
    };
    // the scene is built once; props flow through refs
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return <div ref={host} role="img" aria-label={`${label}, ${expression}`} className="absolute inset-0" />;
}
