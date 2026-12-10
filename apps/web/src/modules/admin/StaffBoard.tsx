"use client";

import ModeToggle from "@/modules/admin/ModeToggle";
import { Button } from "@/components/ui/button";
import { useCallback, useEffect, useRef, useState } from "react";
import { Banknote, BellRing, Check, CircleCheckBig, Footprints, LogOut, MailWarning, PackageCheck } from "lucide-react";
import { api } from "./client";
import type { StaffBoard as Board } from "@/modules/postgres/data.mjs";

/** The staff screen on a phone: who needs help, which orders wait for money or to be handed over. It looks again every few seconds. */
const EVERY_MS = 4000;
const rupees = (n: number) => `₹${n.toLocaleString("en-IN")}`;
const time = (at: Date | string) => new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", hour: "numeric", minute: "2-digit" }).format(new Date(at));
const ago = (at: Date | string) => {
  const mins = Math.floor((Date.now() - new Date(at).getTime()) / 60_000);
  return mins < 1 ? "just now" : mins < 60 ? `${mins} min ago` : time(at);
};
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

  const card = "rounded-2xl border border-border bg-card p-4 shadow-sm";
  const waiting = board ? board.calls.length + board.orders.length : 0;

  return (
    <main className="mx-auto flex min-h-screen max-w-[560px] flex-col gap-3 bg-background p-4 text-foreground">
      <header className="sticky top-0 z-10 -mx-4 -mt-4 flex items-center justify-between gap-3 border-b border-border bg-background/95 px-4 py-3 backdrop-blur">
        <div className="mr-auto min-w-0">
          <h1 className="truncate text-xl font-bold leading-tight">{shopName}</h1>
          <p className="text-sm text-muted-foreground" role="status">
            {board ? (waiting ? `${waiting} waiting` : "Nothing waiting") : "Loading..."}
          </p>
        </div>
        <ModeToggle />
      </header>
      {error && <p role="alert" className="rounded-xl bg-warning text-warning-foreground p-3 text-sm font-semibold">{error}</p>}

      {!board && !error && (
        <div aria-hidden="true" className="flex flex-col gap-3">
          <div className="h-32 animate-pulse rounded-2xl bg-muted" />
          <div className="h-32 animate-pulse rounded-2xl bg-muted" />
        </div>
      )}
      {board && waiting === 0 && (
        <div className="flex flex-col items-center gap-3 px-6 py-16 text-center">
          <CircleCheckBig aria-hidden="true" className="h-12 w-12 text-success-foreground" />
          <p className="text-lg font-semibold">All caught up</p>
          <p className="text-sm text-muted-foreground">A call for help or a new order shows up here by itself.</p>
        </div>
      )}

      {board?.calls.map((c) => (
        <section key={c.id} className={`${card} border-2 border-amber-500`}>
          <p className="flex items-center gap-2 text-lg font-bold">
            <BellRing aria-hidden="true" className="h-5 w-5 text-amber-500" />
            {c.counter ?? "A counter"} asks for help
          </p>
          <p className="mb-3 text-sm text-muted-foreground">{ago(c.at)} · customer speaks {LANGUAGE[c.lang] ?? c.lang}{c.claimedBy ? ` · ${c.claimedBy.replace(/^\w+:/, "")} is coming` : ""}</p>
          {c.claimedBy ? (
            <Button disabled={busy === `c${c.id}`} onClick={() => void act(`c${c.id}`, { action: "done", call: c.id })} variant="outline" className="h-12 w-full text-base"><Check aria-hidden="true" />Done</Button>
          ) : (
            <Button disabled={busy === `c${c.id}`} onClick={() => void act(`c${c.id}`, { action: "coming", call: c.id })} className="h-12 w-full text-base"><Footprints aria-hidden="true" />I&apos;m coming</Button>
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
            <p className="mb-3 flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
              <span className={`rounded-md px-2 py-0.5 text-xs font-semibold ${toPay ? "bg-warning text-warning-foreground" : "bg-success text-success-foreground"}`}>
                {toPay ? "to pay here" : o.payMethod === "none" ? "nothing to pay" : "paid"}
              </span>
              {ago(o.at)}{o.counter ? ` · ${o.counter}` : ""}
            </p>
            {toPay && asking === o.orderId ? (
              <div className="flex gap-2">
                <Button disabled={busy === o.orderId} onClick={() => void act(o.orderId, { action: "paid", order: o.orderId })} className="h-12 w-full text-base">Yes, I got {rupees(o.total)}</Button>
                <Button onClick={() => setAsking("")} variant="outline" className="h-12 w-full text-base">No</Button>
              </div>
            ) : toPay ? (
              <Button onClick={() => setAsking(o.orderId)} className="h-12 w-full text-base"><Banknote aria-hidden="true" />Mark paid</Button>
            ) : (
              <Button disabled={busy === o.orderId} onClick={() => void act(o.orderId, { action: "handed", order: o.orderId })} variant="outline" className="h-12 w-full text-base"><PackageCheck aria-hidden="true" />Handed over</Button>
            )}
          </section>
        );
      })}

      {board && board.failed.length > 0 && (
        <section className={card}>
          <p className="flex items-center gap-2 text-sm font-semibold"><MailWarning aria-hidden="true" className="h-4 w-4 text-warning-foreground" />Receipts that did not get through</p>
          <ul className="mt-1 text-base">
            {board.failed.map((m) => <li key={m.id}>{m.orderId} · {m.channel === "email" ? "email" : `${m.channel === "sms" ? "SMS" : "WhatsApp"}, number ending ${m.last2}`} · {time(m.at)}</li>)}
          </ul>
        </section>
      )}

      {who && (
        <footer className="mt-auto flex items-center justify-between gap-3 pt-3 text-sm text-muted-foreground">
          <span className="truncate">{who}</span>
          <Button onClick={() => void signOut()} variant="ghost" size="sm"><LogOut aria-hidden="true" />Sign out</Button>
        </footer>
      )}
    </main>
  );
}
