"use client";

import { useEffect, useRef, useState } from "react";

/**
 * The kiosk's idle clock (task 2.6b). After `repromptMs` of no customer activity it fires
 * onIdle8s once; after `resetMs` it fires onIdle30s. `secondsLeft` drives the countdown banner
 * in the last 10 s.
 *
 * Only `activityKey` (something the customer did) restarts the clock. Time spent `paused`
 * (assistant speaking, mic listening, waiting on the engine) is not counted, but pausing
 * does not restart it either, so the assistant's own reprompt can't keep the session alive.
 */
export function useIdleClock({
  active,
  paused,
  activityKey,
  repromptMs = 8000,
  resetMs = 30000,
  onIdle8s,
  onIdle30s,
}: {
  active: boolean;
  paused: boolean;
  activityKey: unknown;
  repromptMs?: number;
  resetMs?: number;
  onIdle8s: () => void;
  onIdle30s: () => void;
}) {
  const [secondsLeft, setSecondsLeft] = useState<number | null>(null);
  const cb = useRef({ onIdle8s, onIdle30s });
  cb.current = { onIdle8s, onIdle30s };

  const lastActivity = useRef(0);
  const pausedTotal = useRef(0);
  const pausedSince = useRef<number | null>(null);
  const reprompted = useRef(false);
  const fired = useRef(false);

  // Customer activity (or the clock switching on) starts a fresh idle period.
  useEffect(() => {
    lastActivity.current = Date.now();
    pausedTotal.current = 0;
    pausedSince.current = paused ? Date.now() : null;
    reprompted.current = false;
    fired.current = false;
    setSecondsLeft(null);
    // `paused` is read once here on purpose; its changes are tracked by the effect below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activityKey, active]);

  useEffect(() => {
    if (paused) {
      pausedSince.current ??= Date.now();
    } else if (pausedSince.current !== null) {
      pausedTotal.current += Date.now() - pausedSince.current;
      pausedSince.current = null;
    }
  }, [paused]);

  useEffect(() => {
    if (!active) {
      setSecondsLeft(null);
      return;
    }
    const tick = window.setInterval(() => {
      if (fired.current) return;
      const now = Date.now();
      const pausedNow = pausedSince.current !== null ? now - pausedSince.current : 0;
      const idle = now - lastActivity.current - pausedTotal.current - pausedNow;
      if (!reprompted.current && idle >= repromptMs) {
        reprompted.current = true;
        cb.current.onIdle8s();
      }
      const left = Math.ceil((resetMs - idle) / 1000);
      setSecondsLeft(left <= 10 ? Math.max(left, 0) : null);
      if (idle >= resetMs) {
        fired.current = true;
        setSecondsLeft(null);
        cb.current.onIdle30s();
      }
    }, 250);
    return () => window.clearInterval(tick);
  }, [active, repromptMs, resetMs]);

  return secondsLeft;
}
