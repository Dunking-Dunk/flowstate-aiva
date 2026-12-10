"use client";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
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
    <main className="flex min-h-screen items-center justify-center bg-background p-6">
      <form onSubmit={submit} className="w-full max-w-md rounded-3xl bg-card p-8 shadow-lg">
        <h1 className="text-2xl font-bold text-foreground">Set up this kiosk</h1>
        <p className="mt-2 text-foreground">Enter the eight-digit code from your manager. It works once, for ten minutes.</p>
        <Input
          value={code}
          onChange={(e) => setCode(e.target.value.replace(/[^\d ]/g, "").slice(0, 10))}
          inputMode="numeric"
          autoComplete="off"
          autoFocus
          aria-label="Pairing code"
          placeholder="1234 5678"
          className="mt-6 w-full text-center text-3xl tracking-widest"
        />
        <Button
          type="submit"
          disabled={state === "busy" || code.replace(/\s/g, "").length !== 8}
          size="lg" className="mt-4 w-full"
        >
          {state === "busy" ? "Checking…" : "Pair this kiosk"}
        </Button>
        {state === "bad" && <p className="mt-3 text-destructive">That code did not work. Check it, or ask for a new one.</p>}
        {state === "slow" && <p className="mt-3 text-destructive">Too many tries. Wait a minute.</p>}
      </form>
    </main>
  );
}
