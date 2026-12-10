"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { loadFaceModel, type FaceModel } from "./faceModel";
import { FaceBook } from "./faces";
import { People, type SeenPerson } from "./people";
import { faceFromLandmarks, PresenceTracker } from "./presence";

/**
 * Watches the camera and says whether a customer is at the kiosk. Everything runs in this browser: no picture is stored or sent
 * anywhere. People are told apart by their faces for one visit (faces.ts); `forgetFaces` ends it. The face library is loaded only when the camera is switched on. Any failure (no camera, refused, no model) gives
 * "failed", and the kiosk then behaves as it does without a camera.
 */
export type CameraStatus = "off" | "starting" | "on" | "failed";

export interface Presence {
  status: CameraStatus;
  /** A customer is here. Always false unless status is "on". */
  present: boolean;
  /** Every camera frame, without redrawing the kiosk. Returns how to stop listening. */
  subscribe: (listener: FrameListener) => () => void;
  /** The judge view says when it is open, so the debugging picture is made only then. */
  showPicture: (on: boolean) => void;
  /** The visit is over: no face is remembered. */
  forgetFaces: () => void;
}

export interface Frame {
  camera: "on" | "off";
  people: SeenPerson[];
  /** The camera picture, for the judge view on this screen only. */
  stream: MediaStream | null;
  /** How the face detector is doing, for the judge view: frames it looked at, frames it could not look at, frames with a face, and the picture's size. */
  stats?: { analysed: number; skipped: number; withFace: number; stale: number; size: string; brightness: number; seen: string };
}
export type FrameListener = (frame: Frame, now: number) => void;

const FRAME_MS = 100; // lips move fast: ten looks a second
const WASM = "/vendor/mediapipe";
const MODEL = "/vision/face_landmarker.task";

export function usePresence(enabled: boolean, cameraId = ""): Presence {
  const [status, setStatus] = useState<CameraStatus>("off");
  const [present, setPresent] = useState(false);
  const listeners = useRef(new Set<FrameListener>());
  const judging = useRef(false); // the judge view is open: only then is the small copy of the picture made
  const showPicture = useCallback((on: boolean) => void (judging.current = on), []);
  const faces$ = useRef<FaceBook | null>(null);
  const forgetFaces = useCallback(() => faces$.current?.forget(), []);
  const subscribe = useCallback((listener: FrameListener) => {
    listeners.current.add(listener);
    return () => void listeners.current.delete(listener);
  }, []);

  useEffect(() => {
    if (!enabled) return;
    let stopped = false;
    let timer: number | undefined;
    let stream: MediaStream | null = null;
    let landmarker: import("@mediapipe/tasks-vision").FaceLandmarker | null = null;
    let signer: FaceModel | null = null;
    let signing = false; // one signature at a time
    const book = (faces$.current = new FaceBook());
    const video = document.createElement("video");
    video.muted = true;
    video.playsInline = true;
    // In the page, not detached: a video the browser does not show may be given old or no frames by the camera driver. Out of sight, but a real, playing element.
    video.setAttribute("aria-hidden", "true");
    video.style.cssText = "position:fixed;left:0;top:0;width:320px;height:240px;opacity:0;pointer-events:none;z-index:-1";
    document.body.appendChild(video);

    const stats = { analysed: 0, skipped: 0, withFace: 0, stale: 0, size: "", brightness: 0, seen: "" };
    // The detector is given a copy of the picture drawn on a canvas, not the video itself: some cameras give a video element pictures that look right on screen but that the detector reads as blank.
    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    const tiny = document.createElement("canvas");
    tiny.width = 32;
    tiny.height = 24;
    const tinyCtx = tiny.getContext("2d", { willReadFrequently: true });
    const thumb = document.createElement("canvas");
    thumb.width = 160;
    thumb.height = 120;
    let looks = 0;
    let lastTime = -1;
    const tell = (frame: Frame) => listeners.current.forEach((l) => l(frame, performance.now()));
    const stop = () => {
      if (timer !== undefined) tell({ camera: "off", people: [], stream: null });
      window.clearInterval(timer);
      timer = undefined;
      stream?.getTracks().forEach((t) => t.stop());
      stream = null;
      video.srcObject = null;
      video.remove();
      landmarker?.close();
      landmarker = null;
      signer?.close();
      signer = null;
      book.forget();
    };
    const fail = (why: unknown) => {
      console.warn("camera presence is off:", why);
      stop();
      if (stopped) return;
      setPresent(false);
      setStatus("failed");
    };

    void (async () => {
      setStatus("starting");
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { width: 640, height: 480, ...(cameraId ? { deviceId: { ideal: cameraId } } : { facingMode: "user" }) }, audio: false });
        if (stopped) return stop();
        video.srcObject = stream;
        await video.play();
        const { FaceLandmarker, FilesetResolver } = await import("@mediapipe/tasks-vision");
        const files = await FilesetResolver.forVisionTasks(WASM);
        const made = await FaceLandmarker.createFromOptions(files, { baseOptions: { modelAssetPath: MODEL }, runningMode: "IMAGE", // each frame on its own: in "VIDEO" mode the library follows a face from frame to frame and, once it loses it, can keep following a patch of wall
          numFaces: 3,
          // glasses and headphones hide parts of the face: accept a less sure match than the default 0.5
          minFaceDetectionConfidence: 0.3,
          minFacePresenceConfidence: 0.3,
          minTrackingConfidence: 0.3,
        });
        if (stopped) {
          made.close();
          return stop();
        }
        landmarker = made;
        stream.getVideoTracks()[0]?.addEventListener("ended", () => fail("the camera was disconnected"));
        const tracker = new PresenceTracker();
        const people = new People();
        setStatus("on");
        // Telling faces apart is an extra: without it people are followed by their place in the picture, as before.
        void loadFaceModel().then(
          (m) => (stopped ? m.close() : void (signer = m)),
          (e) => console.warn("faces are not told apart:", e),
        );
        timer = window.setInterval(() => {
          if (document.hidden || !landmarker || video.readyState < 2) {
            stats.skipped++;
            return;
          }
          try {
            const now = performance.now();
            if (video.currentTime === lastTime) stats.stale++; // the camera has not given a new picture since the last look
            lastTime = video.currentTime;
            if (!ctx || !tinyCtx) throw new Error("no canvas");
            if (canvas.width !== video.videoWidth || canvas.height !== video.videoHeight) {
              canvas.width = video.videoWidth;
              canvas.height = video.videoHeight;
            }
            ctx.drawImage(video, 0, 0);
            const faces = landmarker.detect(canvas).faceLandmarks.map(faceFromLandmarks);
            stats.analysed++;
            if (judging.current && looks++ % 10 === 0) {
              // once a second: how bright the picture is (0 to 255; near 0 is a black picture) and a small copy of it, so the judge view shows what the detector really got
              tinyCtx.drawImage(canvas, 0, 0, 32, 24);
              const px = tinyCtx.getImageData(0, 0, 32, 24).data;
              let sum = 0;
              for (let i = 0; i < px.length; i += 4) sum += px[i] * 0.3 + px[i + 1] * 0.59 + px[i + 2] * 0.11;
              stats.brightness = Math.round(sum / (px.length / 4));
              thumb.getContext("2d")?.drawImage(canvas, 0, 0, 160, 120);
              stats.seen = thumb.toDataURL("image/jpeg", 0.6);
            }
            if (faces.length) stats.withFace++;
            stats.size = `${video.videoWidth}x${video.videoHeight}`;
            if (tracker.update(faces, now)) setPresent(tracker.present);
            const tracked = people.update(faces, now);
            const { names, look } = book.frame(tracked.map((p, i) => ({ track: p.id, width: faces[i].width, clear: p.facing && !!faces[i].marks })), now);
            if (look && signer && !signing) {
              const marks = faces[tracked.findIndex((p) => p.id === look.track)].marks!;
              const made = signer.signature(canvas, marks.map((m) => ({ x: m.x * canvas.width, y: m.y * canvas.height })));
              if (made) {
                signing = true;
                made
                  .then((print) => book.saw(look, print, performance.now()))
                  .catch((e) => console.warn("a face signature failed:", e))
                  .finally(() => (signing = false));
              }
            }
            tell({ camera: "on", people: tracked.map((p, i) => ({ ...p, id: names[i].id, face: names[i].score })), stream, stats: { ...stats } });
          } catch (e) {
            fail(e);
          }
        }, FRAME_MS);
      } catch (e) {
        fail(e);
      }
    })();

    return () => {
      stopped = true;
      stop();
      setPresent(false);
      setStatus("off");
    };
  }, [enabled, cameraId]);

  return { status, present, subscribe, showPicture, forgetFaces };
}
