"use client";

import { useState } from "react";

/** Where a new kiosk enters its pairing code (eight digits, made by the shop's manager or the platform admin). After that this device is that counter. */
export default function PairPage() {
  const [code, setCode] = useState("");
  const [state, setState] = useState<"idle" | "busy" | "bad" | "slow" | "ok">("idle");

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setState("busy");
    const res = await fetch("/api/kiosk/pair", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ code }) }).catch(() => null);
    if (res?.ok) {
      setState("ok");
      window.location.href = "/";
    } else setState(res?.status === 429 ? "slow" : "bad");
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-slate-50 p-6">
      <form onSubmit={submit} className="w-full max-w-md rounded-3xl bg-white p-8 shadow-lg">
        <h1 className="text-2xl font-bold text-slate-900">Set up this kiosk</h1>
        <p className="mt-2 text-slate-600">Enter the eight-digit code from your manager. It works once, for ten minutes.</p>
        <input
          value={code}
          onChange={(e) => setCode(e.target.value.replace(/[^\d ]/g, "").slice(0, 10))}
          inputMode="numeric"
          autoComplete="off"
          autoFocus
          aria-label="Pairing code"
          placeholder="1234 5678"
          className="mt-6 w-full rounded-2xl border border-slate-300 px-4 py-4 text-center text-3xl tracking-widest text-slate-900"
        />
        <button
          type="submit"
          disabled={state === "busy" || code.replace(/\s/g, "").length !== 8}
          className="mt-4 w-full rounded-2xl bg-slate-900 px-4 py-4 text-lg font-semibold text-white disabled:opacity-40"
        >
          {state === "busy" ? "Checking…" : "Pair this kiosk"}
        </button>
        {state === "bad" && <p className="mt-3 text-red-700">That code did not work. Check it, or ask for a new one.</p>}
        {state === "slow" && <p className="mt-3 text-red-700">Too many tries. Wait a minute.</p>}
      </form>
    </main>
  );
}
