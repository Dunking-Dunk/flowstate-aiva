"use client";

import { useState } from "react";

/** Asks for ADMIN_PIN. The PIN goes to /api/admin/login once; after that a signed cookie is used. */
export default function LoginForm() {
  const [pin, setPin] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/admin/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pin }),
      });
      if (res.ok) {
        window.location.reload();
        return;
      }
      setError(
        res.status === 429 ? "Too many wrong tries. Wait a minute." : res.status === 401 ? "That PIN is not right." : "Could not sign in.",
      );
    } catch {
      setError("Could not reach the server.");
    } finally {
      setBusy(false);
      setPin("");
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-white px-6 text-[#111111]">
      <form onSubmit={submit} className="w-full max-w-[380px] rounded-[18px] border-[1.5px] border-[#D5D8DE] p-8">
        <div className="mb-1 text-[22px] font-bold tracking-wide">AIVA</div>
        <h1 className="mb-6 text-base text-[#5B6270]">Store manager sign-in</h1>
        <label htmlFor="pin" className="mb-2 block text-sm font-semibold">
          Admin PIN
        </label>
        <input
          id="pin"
          type="password"
          autoComplete="current-password"
          autoFocus
          value={pin}
          onChange={(e) => setPin(e.target.value)}
          className="mb-4 h-12 w-full rounded-xl border-[1.5px] border-[#D5D8DE] px-4 text-lg"
        />
        {error && (
          <p role="alert" className="mb-4 rounded-lg bg-[#F4F5F7] p-3 text-sm font-medium">
            {error}
          </p>
        )}
        <button
          type="submit"
          disabled={busy || pin.length === 0}
          className="h-12 w-full rounded-xl bg-[#111111] text-base font-semibold text-white disabled:opacity-40"
        >
          {busy ? "Checking..." : "Sign in"}
        </button>
      </form>
    </div>
  );
}
