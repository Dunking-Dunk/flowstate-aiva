"use client";

import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import type { FleetRow } from "@/core/fleet";
import { api, look, slugOf } from "./client";
import Notice from "./Notice";
import { Badge, inr } from "./ui";

/**
 * The platform admin's list of shops: how each is doing (counters online, chats, estimated cost, a template update waiting), open one as its manager would see it,
 * switch one off, and the guided steps for a new shop (what kind, who manages it, then what is left to do).
 */
type Kind = { id: string; name: string };

export default function ShopsConsole({ shops, kinds, tags }: { shops: FleetRow[]; kinds: Kind[]; tags: string[] }) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [wizard, setWizard] = useState(false);
  const [filter, setFilter] = useState("");

  async function openShop(id: string) {
    setBusy(id);
    const r = await api("/api/admin/view-shop", "POST", { shop: id });
    if (r.ok) window.location.href = "/admin";
    else setNote({ ok: false, text: r.message });
    setBusy(null);
  }

  async function setStatus(shop: FleetRow, status: "active" | "suspended") {
    setBusy(shop.id);
    const r = await api(`/api/admin/shops/${encodeURIComponent(shop.id)}`, "PATCH", { status });
    setNote(r.ok ? { ok: true, text: status === "suspended" ? `${shop.name} is switched off: its counters stop being served.` : `${shop.name} is switched on again.` } : { ok: false, text: r.message });
    setBusy(null);
    router.refresh();
  }

  const shown = shops.filter((s) => !filter || s.tags.includes(filter) || s.vertical === filter);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <label className="flex items-center gap-2 text-[15px]">
          <span className="font-semibold">Show</span>
          <NativeSelect value={filter} onChange={(e) => setFilter(e.target.value)} className="w-48">
            <option value="">All shops</option>
            {kinds.map((k) => (
              <option key={k.id} value={k.id}>
                {k.name}
              </option>
            ))}
            {tags.map((t) => (
              <option key={t} value={t}>
                Tag: {t}
              </option>
            ))}
          </NativeSelect>
        </label>
        <Button type="button" onClick={() => setWizard((w) => !w)} >
          {wizard ? "Close" : "New shop"}
        </Button>
      </div>

      <Notice note={note} />
      {wizard && <NewShopWizard kinds={kinds} onDone={() => router.refresh()} onOpen={(id) => void openShop(id)} />}

      {/* On a phone each shop is a card, so Open and Switch off are never off to the side. */}
      <ul className="flex flex-col gap-3 md:hidden">
        {shown.length === 0 && <li className="rounded-[18px] border border-border bg-card px-4 py-8 text-center text-muted-foreground">No shops here yet.</li>}
        {shown.map((s) => (
          <li key={s.id} className={`rounded-[18px] border border-border bg-card p-4 ${s.status === "suspended" ? "opacity-60" : ""}`}>
            <Link href={`/admin/shops/${encodeURIComponent(s.id)}`} className="font-semibold underline">{s.name}</Link>
            <span className="block font-mono text-xs text-muted-foreground">{s.id} · {kinds.find((k) => k.id === s.vertical)?.name ?? s.vertical}</span>
            <span className="mt-1 flex flex-wrap gap-1">
              {s.status === "suspended" && <Badge tone="dark">Switched off</Badge>}
              {s.templateUpdate && <Badge tone="blue">Menu update waiting</Badge>}
              {s.tags.map((t) => <Badge key={t} tone="soft">{t}</Badge>)}
            </span>
            <p className="mt-2 text-sm text-muted-foreground">
              {s.kiosks === 0 ? "No counters yet" : `${s.online} of ${s.kiosks} ${s.kiosks === 1 ? "counter" : "counters"} online`} · {s.conversations30d} {s.conversations30d === 1 ? "chat" : "chats"} in 30 days ({s.conversationsToday} today) · {inr(Math.round(s.cost30d))}
            </p>
            <div className="mt-3 flex gap-4">
              <Button type="button" disabled={busy === s.id} onClick={() => void openShop(s.id)} variant="link" className="h-auto p-0">Open</Button>
              <Button type="button" disabled={busy === s.id} onClick={() => void setStatus(s, s.status === "active" ? "suspended" : "active")} variant="link" className="h-auto p-0 text-muted-foreground">{s.status === "active" ? "Switch off" : "Switch on"}</Button>
            </div>
          </li>
        ))}
      </ul>

      <div className="hidden overflow-x-auto rounded-[18px] border border-border bg-card md:block">
        <Table className="w-full min-w-[820px] text-[15px]">
          <TableHeader>
            <TableRow className="text-muted-foreground">
              {["Shop", "Counters", "Chats (30 days)", "Cost (30 days)", "", ""].map((h, i) => (
                <TableHead key={i} scope="col" className="border-b border-border px-4 py-3 font-semibold">
                  {h}
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {shown.length === 0 && (
              <TableRow>
                <TableCell colSpan={6} className="px-4 py-8 text-center text-muted-foreground">
                  No shops here yet.
                </TableCell>
              </TableRow>
            )}
            {shown.map((s) => (
              <TableRow key={s.id} className={s.status === "suspended" ? "opacity-60" : ""}>
                <TableCell className="border-b border-border px-4 py-3">
                  <Link href={`/admin/shops/${encodeURIComponent(s.id)}`} className="font-semibold underline">{s.name}</Link>
                  <span className="block font-mono text-xs text-muted-foreground">
                    {s.id} · {kinds.find((k) => k.id === s.vertical)?.name ?? s.vertical}
                  </span>
                  <span className="mt-1 flex flex-wrap gap-1">
                    {s.status === "suspended" && <Badge tone="dark">Switched off</Badge>}
                    {s.templateUpdate && <Badge tone="blue">Menu update waiting</Badge>}
                    {s.tags.map((t) => (
                      <Badge key={t} tone="soft">
                        {t}
                      </Badge>
                    ))}
                  </span>
                </TableCell>
                <TableCell className="border-b border-border px-4 py-3 tabular-nums">
                  {s.kiosks === 0 ? <span className="text-muted-foreground">None yet</span> : `${s.online} of ${s.kiosks} online`}
                </TableCell>
                <TableCell className="border-b border-border px-4 py-3 tabular-nums">
                  {s.conversations30d}
                  <span className="block text-sm text-muted-foreground">{s.conversationsToday} today</span>
                </TableCell>
                <TableCell className="border-b border-border px-4 py-3 tabular-nums">{inr(Math.round(s.cost30d))}</TableCell>
                <TableCell className="border-b border-border px-4 py-3">
                  <Button type="button" disabled={busy === s.id} onClick={() => void openShop(s.id)} variant="link" className="h-auto p-0">
                    Open
                  </Button>
                </TableCell>
                <TableCell className="border-b border-border px-4 py-3">
                  <Button type="button" disabled={busy === s.id} onClick={() => void setStatus(s, s.status === "active" ? "suspended" : "active")} variant="link" className="h-auto p-0 text-muted-foreground">
                    {s.status === "active" ? "Switch off" : "Switch on"}
                  </Button>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      <p className="text-sm text-muted-foreground">Cost is an estimate from saved chats at published rates, not the vendors' bill.</p>
    </div>
  );
}

/** Three steps: what it is, who manages it, what is left. Nothing is made until the second step is confirmed. */
function NewShopWizard({ kinds, onDone, onOpen }: { kinds: Kind[]; onDone: () => void; onOpen: (id: string) => void }) {
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [name, setName] = useState("");
  const [id, setId] = useState("");
  const [idTouched, setIdTouched] = useState(false);
  const [vertical, setVertical] = useState(kinds[0]?.id ?? "");
  const [tags, setTags] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);

  const shopId = idTouched ? id : slugOf(name);

  async function create() {
    setBusy(true);
    setNote(null);
    const r = await api("/api/admin/shops", "POST", {
      id: shopId,
      name: name.trim(),
      vertical,
      tags: tags.split(",").map((t) => t.trim()).filter(Boolean),
      ...(email.trim() ? { manager: { email: email.trim(), password } } : {}),
    });
    setBusy(false);
    if (!r.ok) return setNote({ ok: false, text: r.message });
    setPassword("");
    setStep(3);
    onDone();
  }

  const steps = ["What it is", "Who manages it", "What is left"];
  return (
    <section className="rounded-[18px] border-2 border-blue-600 bg-card p-5" aria-label="New shop">
      <ol className="mb-4 flex flex-wrap gap-2 text-sm font-semibold">
        {steps.map((s, i) => (
          <li key={s} aria-current={step === i + 1 ? "step" : undefined} className={`rounded-full px-3 py-1 ${step === i + 1 ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground"}`}>
            {i + 1}. {s}
          </li>
        ))}
      </ol>

      {step === 1 && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            setStep(2);
          }}
          className="grid gap-4 md:grid-cols-2"
        >
          <div>
            <label htmlFor="w-name" className={look.label}>Shop name</label>
            <Input id="w-name" required value={name} onChange={(e) => setName(e.target.value)} className="w-full" />
          </div>
          <div>
            <label htmlFor="w-id" className={look.label}>Short code</label>
            <Input id="w-id" required value={shopId} onChange={(e) => { setId(e.target.value); setIdTouched(true); }} className="w-full font-mono" />
            <p className={look.hint}>Lowercase letters, digits and dashes. It cannot be changed later.</p>
          </div>
          <div>
            <label htmlFor="w-kind" className={look.label}>What kind of shop</label>
            <NativeSelect id="w-kind" value={vertical} onChange={(e) => setVertical(e.target.value)} className="w-full">
              {kinds.map((k) => (
                <option key={k.id} value={k.id}>
                  {k.name}
                </option>
              ))}
            </NativeSelect>
            <p className={look.hint}>It starts with that kind's menu, which the shop then makes its own.</p>
          </div>
          <div>
            <label htmlFor="w-tags" className={look.label}>Tags (optional)</label>
            <Input id="w-tags" value={tags} onChange={(e) => setTags(e.target.value)} placeholder="north, mall" className="w-full" />
            <p className={look.hint}>Separate with commas. Tags let you change many shops at once.</p>
          </div>
          <div className="md:col-span-2">
            <Button type="submit" disabled={!name.trim() || !shopId || !vertical} >Next</Button>
          </div>
        </form>
      )}

      {step === 2 && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void create();
          }}
          className="grid gap-4 md:grid-cols-2"
        >
          <p className="md:col-span-2 text-[15px]">The manager signs in at this same address with an email and a password. You can add them later from the shop's Team page.</p>
          <div>
            <label htmlFor="w-email" className={look.label}>Manager's email</label>
            <Input id="w-email" type="email" autoComplete="off" value={email} onChange={(e) => setEmail(e.target.value)} className="w-full" />
          </div>
          <div>
            <label htmlFor="w-pass" className={look.label}>Password</label>
            <Input id="w-pass" type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} className="w-full" />
            <p className={look.hint}>At least 10 characters. Tell them in person; there is no email service yet.</p>
          </div>
          <div className="md:col-span-2">
            <Notice note={note} />
          </div>
          <div className="flex gap-3 md:col-span-2">
            <Button type="submit" disabled={busy || (!!email.trim() && password.length < 10)} >
              {busy ? "Creating..." : `Create ${name.trim() || "the shop"}`}
            </Button>
            <Button type="button" onClick={() => setStep(1)} variant="outline">Back</Button>
          </div>
        </form>
      )}

      {step === 3 && (
        <div className="flex flex-col gap-3">
          <p className="text-[15px] font-semibold">{name} is created. It is not serving customers yet:</p>
          <ol className="list-decimal space-y-1 pl-5 text-[15px]">
            <li>Open the shop and look over its menu and prices.</li>
            <li>Add a counter and enter the 8-digit code on the device.</li>
            <li>Order something at the counter, as a customer would.</li>
            <li>Have the manager sign in once.</li>
          </ol>
          <p className={look.hint}>The shop's Overview page keeps this list and ticks each step as it happens.</p>
          <div>
            <Button type="button" onClick={() => onOpen(shopId)} >Open {name}</Button>
          </div>
        </div>
      )}
    </section>
  );
}
