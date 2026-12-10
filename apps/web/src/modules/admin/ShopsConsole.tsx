"use client";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import type { FleetRow } from "@/core/fleet";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { ArrowRight, Plus, Power, PowerOff, Store } from "lucide-react";
import { api, look, slugOf } from "./client";
import Confirm from "./Confirm";
import Searchable from "./Searchable";
import Notice from "./Notice";
import { Badge, Empty, inr } from "./ui";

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

  const power = (s: FleetRow) =>
    s.status === "active" ? (
      <Confirm title={`Switch off ${s.name}?`} detail="Its counters stop being served until you switch it on again." action="Switch off" danger onConfirm={() => void setStatus(s, "suspended")}>
        <Button type="button" variant="ghost" size="icon" disabled={busy === s.id} aria-label={`Switch off ${s.name}`} title="Switch off" className="text-muted-foreground">
          <PowerOff aria-hidden="true" />
        </Button>
      </Confirm>
    ) : (
      <Button type="button" variant="ghost" size="icon" disabled={busy === s.id} aria-label={`Switch on ${s.name}`} title="Switch on" onClick={() => void setStatus(s, "active")}>
        <Power aria-hidden="true" />
      </Button>
    );

  const newShop = (
    <Dialog open={wizard} onOpenChange={setWizard}>
      <DialogTrigger asChild>
        <Button type="button">
          <Plus aria-hidden="true" />
          New shop
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>New shop</DialogTitle>
          <DialogDescription>What it is, who manages it, then what is left to do.</DialogDescription>
        </DialogHeader>
        <NewShopWizard kinds={kinds} onDone={() => router.refresh()} onOpen={(id) => void openShop(id)} />
      </DialogContent>
    </Dialog>
  );

  return (
    <div className="flex flex-col gap-4">
      <Notice note={note} />

      <Searchable
        label="Search shops"
        aside={
          <>
            <NativeSelect aria-label="Show" value={filter} onChange={(e) => setFilter(e.target.value)} className="h-10 w-48">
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
            {newShop}
          </>
        }
      >
        {shown.length === 0 ? (
          <Empty icon={<Store />}>No shops here yet.</Empty>
        ) : (
          <ul className="grid gap-4 lg:grid-cols-2">
            {shown.map((s) => (
              <li key={s.id} data-row className={`flex flex-col rounded-xl border border-border bg-card shadow-sm ${s.status === "suspended" ? "opacity-70" : ""}`}>
                <div className="flex items-start gap-3 p-4">
                  <span aria-hidden="true" className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg bg-muted text-lg font-bold uppercase text-muted-foreground">
                    {s.name.slice(0, 1)}
                  </span>
                  <div className="min-w-0 flex-1">
                    <Link href={`/admin/shops/${encodeURIComponent(s.id)}`} className="font-semibold hover:underline">{s.name}</Link>
                    <p className="truncate font-mono text-xs text-muted-foreground">
                      {s.id} · {kinds.find((k) => k.id === s.vertical)?.name ?? s.vertical}
                    </p>
                    <p className="mt-1.5 flex flex-wrap gap-1">
                      {s.status === "suspended" ? <Badge tone="warn">Switched off</Badge> : s.online > 0 ? <Badge tone="good">Online</Badge> : <Badge tone="soft">Offline</Badge>}
                      {s.templateUpdate && <Badge tone="blue">Menu update waiting</Badge>}
                      {s.tags.map((t) => (
                        <Badge key={t} tone="soft">{t}</Badge>
                      ))}
                    </p>
                  </div>
                  {power(s)}
                </div>
                <dl className="grid grid-cols-3 border-t border-border px-4 py-3 text-sm">
                  <div>
                    <dt className="text-xs text-muted-foreground">Counters online</dt>
                    <dd className="font-semibold tabular-nums">{s.kiosks === 0 ? "None yet" : `${s.online} of ${s.kiosks}`}</dd>
                  </div>
                  <div>
                    <dt className="text-xs text-muted-foreground">Chats, 30 days</dt>
                    <dd className="font-semibold tabular-nums">{s.conversations30d} <span className="font-normal text-muted-foreground">({s.conversationsToday} today)</span></dd>
                  </div>
                  <div>
                    <dt className="text-xs text-muted-foreground">Cost, 30 days</dt>
                    <dd className="font-semibold tabular-nums">{inr(Math.round(s.cost30d))}</dd>
                  </div>
                </dl>
                <div className="mt-auto flex justify-end border-t border-border px-4 py-2">
                  <Button type="button" variant="ghost" size="sm" disabled={busy === s.id} onClick={() => void openShop(s.id)}>
                    Open
                    <ArrowRight aria-hidden="true" />
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Searchable>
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
    <section aria-label="New shop">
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
