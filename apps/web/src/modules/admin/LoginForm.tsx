"use client";

import { useState } from "react";

/** Asks who is signing in: a person (email and password) or, for the platform's own bootstrap, the admin PIN. The secret goes to /api/admin/login once; after that a signed cookie is used. */
export default function LoginForm({ pin: pinOn, accounts }: { pin: boolean; accounts: boolean }) {
  const [mode, setMode] = useState<"person" | "pin">(accounts ? "person" : "pin");
  const [email, setEmail] = useState("");
  const [secret, setSecret] = useState("");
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
        body: JSON.stringify(mode === "person" ? { email, password: secret } : { pin: secret }),
      });
      if (res.ok) {
        window.location.reload();
        return;
      }
      setError(
        res.status === 429 ? "Too many wrong tries. Wait a minute." : res.status === 401 ? (mode === "pin" ? "That PIN is not right." : "That email and password do not match.") : "Could not sign in.",
      );
    } catch {
      setError("Could not reach the server.");
    } finally {
      setBusy(false);
      setSecret("");
    }
  }

  const field = "mb-4 h-12 w-full rounded-xl border-[1.5px] border-[#D5D8DE] px-4 text-lg";
  return (
    <div className="flex min-h-screen items-center justify-center bg-white px-6 text-[#111111]">
      <form onSubmit={submit} className="w-full max-w-[380px] rounded-[18px] border-[1.5px] border-[#D5D8DE] p-8">
        <div className="mb-1 text-[22px] font-bold tracking-wide">AIVA</div>
        <h1 className="mb-6 text-base text-[#5B6270]">Sign in</h1>
        {mode === "person" && (
          <>
            <label htmlFor="email" className="mb-2 block text-sm font-semibold">
              Email
            </label>
            <input id="email" type="email" autoComplete="username" autoFocus value={email} onChange={(e) => setEmail(e.target.value)} className={field} />
          </>
        )}
        <label htmlFor="secret" className="mb-2 block text-sm font-semibold">
          {mode === "person" ? "Password" : "Admin PIN"}
        </label>
        <input id="secret" type="password" autoComplete="current-password" autoFocus={mode === "pin"} value={secret} onChange={(e) => setSecret(e.target.value)} className={field} />
        {error && (
          <p role="alert" className="mb-4 rounded-lg bg-[#F4F5F7] p-3 text-sm font-medium">
            {error}
          </p>
        )}
        <button
          type="submit"
          disabled={busy || secret.length === 0 || (mode === "person" && email.length === 0)}
          className="h-12 w-full rounded-xl bg-[#111111] text-base font-semibold text-white disabled:opacity-40"
        >
          {busy ? "Checking..." : "Sign in"}
        </button>
        {accounts && pinOn && (
          <button type="button" onClick={() => setMode(mode === "pin" ? "person" : "pin")} className="mt-4 w-full text-center text-sm font-semibold text-[#5B6270] underline">
            {mode === "pin" ? "Sign in with email instead" : "Use the platform admin PIN instead"}
          </button>
        )}
      </form>
    </div>
  );
}
