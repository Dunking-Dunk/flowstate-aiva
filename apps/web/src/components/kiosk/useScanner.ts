"use client";

import { useEffect, useRef } from "react";

/** A scanner types its digits within a few milliseconds of each other and presses Enter. A person does not. */
const MAX_GAP_MS = 60;

/** Reads a USB barcode scanner anywhere on the screen. Typing into a text box is left alone: what is typed there goes to the assistant as it is. */
export function useScanner(onScan: (code: string) => void) {
  const handler = useRef(onScan);
  handler.current = onScan;
  useEffect(() => {
    let digits = "";
    let last = 0;
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.timeStamp - last > MAX_GAP_MS) digits = "";
      last = e.timeStamp;
      if (/^\d$/.test(e.key)) digits += e.key;
      else {
        if (e.key === "Enter" && digits.length >= 8 && digits.length <= 14) {
          e.preventDefault(); // not a click on whatever button has the focus
          handler.current(digits);
        }
        digits = "";
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
}
