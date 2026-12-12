"use client";

import ModeToggle from "@/modules/admin/ModeToggle";
import { AivaMark, AivaWordmark } from "@/components/AivaLogo";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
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

  return (
    <div className="relative flex min-h-screen items-center justify-center bg-background px-6 text-foreground">
      <ModeToggle className="absolute right-4 top-4" />
      <form onSubmit={submit} className="w-full max-w-[380px] rounded-xl border bg-card p-8 shadow-sm">
        <div className="mb-3 flex items-center gap-3">
          <AivaMark className="h-11 w-11" />
          <AivaWordmark className="h-[19px]" />
        </div>
        <h1 className="mb-6 text-base text-muted-foreground">Sign in</h1>
        {mode === "person" && (
          <>
            <label htmlFor="email" className="mb-2 block text-sm font-semibold">
              Email
            </label>
            <Input id="email" type="email" autoComplete="username" autoFocus value={email} onChange={(e) => setEmail(e.target.value)} className="mb-4 h-12 w-full text-lg" />
          </>
        )}
        <label htmlFor="secret" className="mb-2 block text-sm font-semibold">
          {mode === "person" ? "Password" : "Admin PIN"}
        </label>
        <Input id="secret" type="password" autoComplete="current-password" autoFocus={mode === "pin"} value={secret} onChange={(e) => setSecret(e.target.value)} className="mb-4 h-12 w-full text-lg" />
        {error && (
          <p role="alert" className="mb-4 rounded-lg bg-muted p-3 text-sm font-medium">
            {error}
          </p>
        )}
        <Button
          type="submit"
          disabled={busy || secret.length === 0 || (mode === "person" && email.length === 0)}
          size="lg" className="w-full"
        >
          {busy ? "Checking..." : "Sign in"}
        </Button>
        {accounts && pinOn && (
          <Button type="button" onClick={() => setMode(mode === "pin" ? "person" : "pin")} variant="link" className="h-auto p-0 mt-4 w-full text-center text-muted-foreground">
            {mode === "pin" ? "Sign in with email instead" : "Use the platform admin PIN instead"}
          </Button>
        )}
      </form>
    </div>
  );
}
