"use client";

import ModeToggle from "@/modules/admin/ModeToggle";
import { Button } from "@/components/ui/button";
import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "./client";
import type { StaffBoard as Board } from "@/modules/postgres/data.mjs";

/** The staff screen on a phone: who needs help, which orders wait for money or to be handed over. It looks again every few seconds. */
const EVERY_MS = 4000;
const rupees = (n: number) => `₹${n.toLocaleString("en-IN")}`;
const time = (at: Date | string) => new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", hour: "numeric", minute: "2-digit" }).format(new Date(at));
const LANGUAGE: Record<string, string> = { en: "English", hi: "Hindi", hinglish: "Hinglish", ta: "Tamil", thanglish: "Thanglish" };

export default function StaffBoard({ shopName, who }: { shopName: string; who: string | null }) {
  const [board, setBoard] = useState<Board | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const [asking, setAsking] = useState(""); // the order whose cash is about to be confirmed
  const latest = useRef(0);

  const load = useCallback(async () => {
    const mine = ++latest.current;
    const r = await api<Board>("/api/admin/staff");
    if (mine !== latest.current) return; // a newer look is on its way
    if (r.ok) setBoard(r.data);
    setError(r.ok ? "" : r.message);
  }, []);

  useEffect(() => {
    void load();
    const timer = setInterval(() => void load(), EVERY_MS);
    return () => clearInterval(timer);
  }, [load]);

  async function act(key: string, body: Record<string, unknown>) {
    setBusy(key);
    const r = await api("/api/admin/staff", "POST", body);
    setBusy("");
    setAsking("");
    await load();
    if (!r.ok) setError(r.message);
  }

  async function signOut() {
    await fetch("/api/admin/logout", { method: "POST" });
    window.location.reload();
  }

  const card = "rounded-2xl border border-border bg-card p-4";
  const waiting = board ? board.calls.length + board.orders.length : 0;

  return (
    <main className="mx-auto flex min-h-screen max-w-[560px] flex-col gap-3 bg-background p-4 text-foreground">
      <header className="flex items-center justify-between gap-3">
        <h1 className="mr-auto text-2xl font-bold">{shopName}</h1>
        <span className="text-sm font-semibold text-muted-foreground" role="status">{board ? (waiting ? `${waiting} waiting` : "Nothing waiting") : "Loading..."}</span>
        <ModeToggle />
      </header>
      {error && <p role="alert" className="rounded-xl bg-warning text-warning-foreground p-3 text-sm font-semibold">{error}</p>}

      {board?.calls.map((c) => (
        <section key={c.id} className={`${card} border-2 border-amber-500`}>
          <p className="text-lg font-bold">{c.counter ?? "A counter"} asks for help</p>
          <p className="mb-3 text-sm text-muted-foreground">{time(c.at)} · customer speaks {LANGUAGE[c.lang] ?? c.lang}{c.claimedBy ? ` · ${c.claimedBy.replace(/^\w+:/, "")} is coming` : ""}</p>
          {c.claimedBy ? (
            <Button disabled={busy === `c${c.id}`} onClick={() => void act(`c${c.id}`, { action: "done", call: c.id })} variant="outline" className="h-12 w-full text-base">Done</Button>
          ) : (
            <Button disabled={busy === `c${c.id}`} onClick={() => void act(`c${c.id}`, { action: "coming", call: c.id })} className="h-12 w-full text-base">I&apos;m coming</Button>
          )}
        </section>
      ))}

      {board?.orders.map((o) => {
        const toPay = o.payMethod === "counter" && !o.paid;
        return (
          <section key={o.orderId} className={card}>
            <p className="flex items-baseline justify-between gap-3">
              <span className="font-mono text-lg font-bold">{o.orderId}</span>
              <span className="text-lg font-bold">{rupees(o.total)}</span>
            </p>
            <ul className="my-1 text-base">
              {o.lines.map((l, i) => <li key={i}>{l.qty > 1 ? `${l.qty} × ` : ""}{l.label}</li>)}
            </ul>
            <p className="mb-3 text-sm text-muted-foreground">{time(o.at)}{o.counter ? ` · ${o.counter}` : ""} · {toPay ? "to pay here" : o.payMethod === "none" ? "nothing to pay" : "paid"}</p>
            {toPay && asking === o.orderId ? (
              <div className="flex gap-2">
                <Button disabled={busy === o.orderId} onClick={() => void act(o.orderId, { action: "paid", order: o.orderId })} className="h-12 w-full text-base">Yes, I got {rupees(o.total)}</Button>
                <Button onClick={() => setAsking("")} variant="outline" className="h-12 w-full text-base">No</Button>
              </div>
            ) : toPay ? (
              <Button onClick={() => setAsking(o.orderId)} className="h-12 w-full text-base">Mark paid</Button>
            ) : (
              <Button disabled={busy === o.orderId} onClick={() => void act(o.orderId, { action: "handed", order: o.orderId })} variant="outline" className="h-12 w-full text-base">Handed over</Button>
            )}
          </section>
        );
      })}

      {board && board.failed.length > 0 && (
        <section className={card}>
          <p className="text-sm font-semibold uppercase tracking-wider text-muted-foreground">Receipts that did not get through</p>
          <ul className="mt-1 text-base">
            {board.failed.map((m) => <li key={m.id}>{m.orderId} · {m.channel === "email" ? "email" : `${m.channel === "sms" ? "SMS" : "WhatsApp"}, number ending ${m.last2}`} · {time(m.at)}</li>)}
          </ul>
        </section>
      )}

      {who && (
        <footer className="mt-auto flex items-center justify-between gap-3 pt-3 text-sm text-muted-foreground">
          <span className="truncate">{who}</span>
          <Button onClick={() => void signOut()} variant="link" className="h-auto p-0">Sign out</Button>
        </footer>
      )}
    </main>
  );
}
