"use client";

import { useEffect, useRef, useState } from "react";

/**
 * The kiosk's idle clock (task 2.6b). After `repromptMs` of no activity it fires onIdle8s once;
 * after `resetMs` it fires onIdle30s. `secondsLeft` drives the countdown banner in the last 10 s.
 * Paused while the assistant speaks or the mic listens. Thresholds come from tenant.config.json.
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

  useEffect(() => {
    setSecondsLeft(null);
    if (!active || paused) return;
    const start = Date.now();
    let reprompted = false;
    const tick = window.setInterval(() => {
      const idle = Date.now() - start;
      if (!reprompted && idle >= repromptMs) {
        reprompted = true;
        cb.current.onIdle8s();
      }
      const left = Math.ceil((resetMs - idle) / 1000);
      setSecondsLeft(left <= 10 ? Math.max(left, 0) : null);
      if (idle >= resetMs) {
        window.clearInterval(tick);
        setSecondsLeft(null);
        cb.current.onIdle30s();
      }
    }, 250);
    return () => window.clearInterval(tick);
  }, [active, paused, activityKey, repromptMs, resetMs]);

  return secondsLeft;
}
