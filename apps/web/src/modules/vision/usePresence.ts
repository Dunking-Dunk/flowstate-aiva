"use client";

import { useEffect, useState } from "react";
import { faceFromLandmarks, PresenceTracker } from "./presence";

/**
 * Watches the camera and says whether a customer is at the kiosk. Everything runs in this browser: no picture is stored or sent
 * anywhere. The face library is loaded only when the camera is switched on. Any failure (no camera, refused, no model) gives
 * "failed", and the kiosk then behaves as it does without a camera.
 */
export type CameraStatus = "off" | "starting" | "on" | "failed";

export interface Presence {
  status: CameraStatus;
  /** A customer is here. Always false unless status is "on". */
  present: boolean;
}

const FRAME_MS = 200;
const WASM = "/vendor/mediapipe";
const MODEL = "/vision/face_landmarker.task";

export function usePresence(enabled: boolean): Presence {
  const [status, setStatus] = useState<CameraStatus>("off");
  const [present, setPresent] = useState(false);

  useEffect(() => {
    if (!enabled) return;
    let stopped = false;
    let timer: number | undefined;
    let stream: MediaStream | null = null;
    let landmarker: import("@mediapipe/tasks-vision").FaceLandmarker | null = null;
    const video = document.createElement("video");
    video.muted = true;
    video.playsInline = true;

    const stop = () => {
      window.clearInterval(timer);
      stream?.getTracks().forEach((t) => t.stop());
      stream = null;
      video.srcObject = null;
      landmarker?.close();
      landmarker = null;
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
        stream = await navigator.mediaDevices.getUserMedia({ video: { width: 640, height: 480, facingMode: "user" }, audio: false });
        if (stopped) return stop();
        video.srcObject = stream;
        await video.play();
        const { FaceLandmarker, FilesetResolver } = await import("@mediapipe/tasks-vision");
        const files = await FilesetResolver.forVisionTasks(WASM);
        const made = await FaceLandmarker.createFromOptions(files, { baseOptions: { modelAssetPath: MODEL }, runningMode: "VIDEO", numFaces: 3 });
        if (stopped) {
          made.close();
          return stop();
        }
        landmarker = made;
        stream.getVideoTracks()[0]?.addEventListener("ended", () => fail("the camera was disconnected"));
        const tracker = new PresenceTracker();
        setStatus("on");
        timer = window.setInterval(() => {
          if (document.hidden || !landmarker || video.readyState < 2) return;
          try {
            const now = performance.now();
            const faces = landmarker.detectForVideo(video, now).faceLandmarks.map(faceFromLandmarks);
            if (tracker.update(faces, now)) setPresent(tracker.present);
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
  }, [enabled]);

  return { status, present };
}
