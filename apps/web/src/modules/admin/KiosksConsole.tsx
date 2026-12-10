"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Check, ChevronRight, Copy, KeyRound, MonitorSmartphone, MoreHorizontal, Plus, SlidersHorizontal, Trash2 } from "lucide-react";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Button, buttonVariants } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { api, look, slugOf } from "./client";
import Notice from "./Notice";
import { Badge, Empty, when } from "./ui";

/**
 * Each counter's name opens its page (preset, station, preview).
 * A shop's counters (the screens customers talk to). Add one and it shows an 8-digit code, once, for ten minutes: the person at the device types it in and the
 * device is signed in as that counter. A new code signs the old device out; removing a counter does too.
 */
export interface KioskView {
  id: string;
  name: string;
  pack: string;
  paired: boolean;
  pairingOpen: boolean;
  lastSeenAt: string | null;
}
type Kind = { id: string; name: string };
const ONLINE_MS = 3 * 60_000;

export default function KiosksConsole({ shopId, shopName, kiosks, kinds, vertical, canPickKind, now }: { shopId: string; shopName: string; kiosks: KioskView[]; kinds: Kind[]; vertical: string; canPickKind: boolean; now: number }) {
  const router = useRouter();
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState("");
  const [pack, setPack] = useState(vertical);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [code, setCode] = useState<{ kiosk: string; code: string; expiresAt: string } | null>(null);
  const [asking, setAsking] = useState<{ kiosk: KioskView; what: "code" | "remove" } | null>(null);
  const [copied, setCopied] = useState(false);

  const kindName = (id: string) => kinds.find((k) => k.id === id)?.name ?? id;
  const page = (k: KioskView) => `/admin/shops/${encodeURIComponent(shopId)}/counters/${encodeURIComponent(k.id)}`;

  async function add(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setNote(null);
    let id = `${shopId}-${slugOf(name) || "counter"}`.slice(0, 60);
    if (kiosks.some((k) => k.id === id)) id = `${id}-${kiosks.length + 1}`.slice(0, 60);
    const r = await api("/api/admin/kiosks", "POST", { id, name: name.trim(), shopId, ...(canPickKind && pack !== vertical ? { pack } : {}) });
    setBusy(false);
    if (!r.ok) return setNote({ ok: false, text: r.message });
    setCopied(false);
    setAdding(false);
    setCode({ kiosk: name.trim(), code: r.data.pairingCode, expiresAt: r.data.expiresAt });
    setName("");
    router.refresh();
  }

  async function newCode(k: KioskView) {
    setBusy(true);
    setNote(null);
    const r = await api(`/api/admin/kiosks/${encodeURIComponent(k.id)}`, "PATCH", { repair: true });
    setBusy(false);
    if (!r.ok) return setNote({ ok: false, text: r.message });
    setCopied(false);
    setCode({ kiosk: k.name, code: r.data.pairingCode, expiresAt: r.data.expiresAt });
    router.refresh();
  }

  async function remove(k: KioskView) {
    setBusy(true);
    setNote(null);
    const r = await api(`/api/admin/kiosks/${encodeURIComponent(k.id)}`, "DELETE");
    setBusy(false);
    setNote(r.ok ? { ok: true, text: `${k.name} is removed. The device is signed out.` } : { ok: false, text: r.message });
    router.refresh();
  }

  const state = (k: KioskView) => {
    if (k.lastSeenAt && now - new Date(k.lastSeenAt).getTime() < ONLINE_MS) return <Badge tone="good">Online</Badge>;
    if (!k.paired) return <Badge tone={k.pairingOpen ? "warn" : "soft"}>{k.pairingOpen ? "Waiting for its code" : "Code expired"}</Badge>;
    return <Badge tone="soft">{k.lastSeenAt ? `Seen ${when(new Date(k.lastSeenAt).getTime())}` : "Paired, not seen yet"}</Badge>;
  };

  const addDialog = (
    <Dialog open={adding} onOpenChange={(open) => (setAdding(open), setNote(null))}>
      <DialogTrigger asChild>
        <Button type="button">
          <Plus aria-hidden="true" />
          Add a counter
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Add a counter to {shopName}</DialogTitle>
          <DialogDescription>You get an eight-digit code to type into the screen that will stand at this counter.</DialogDescription>
        </DialogHeader>
        <form onSubmit={add} className="flex flex-col gap-4">
          <div>
            <label htmlFor="k-name" className={look.label}>Name</label>
            <Input id="k-name" required placeholder="Front counter" value={name} onChange={(e) => setName(e.target.value)} className="w-full" />
          </div>
          {canPickKind && kinds.length > 1 && (
            <div>
              <label htmlFor="k-kind" className={look.label}>Runs</label>
              <NativeSelect id="k-kind" value={pack} onChange={(e) => setPack(e.target.value)} className="w-full">
                {kinds.map((k) => <option key={k.id} value={k.id}>{k.name}</option>)}
              </NativeSelect>
            </div>
          )}
          {adding && <Notice note={note} />}
          <DialogFooter>
            <Button type="submit" disabled={busy || !name.trim()}>{busy ? "Adding..." : "Add and get a code"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground">
          {kiosks.length} {kiosks.length === 1 ? "counter" : "counters"}. Open one to choose how it sells.
        </p>
        {addDialog}
      </div>

      {!adding && <Notice note={note} />}

      {kiosks.length === 0 ? (
        <Empty icon={<MonitorSmartphone />}>No counters yet. Add one, then enter its code on the screen that will stand there.</Empty>
      ) : (
        <ul className="grid gap-4 md:grid-cols-2">
          {kiosks.map((k) => (
            <li key={k.id} className="flex flex-col rounded-xl border border-border bg-card shadow-sm">
              <div className="flex items-start gap-3 p-4">
                <span aria-hidden="true" className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
                  <MonitorSmartphone className="h-5 w-5" />
                </span>
                <div className="min-w-0 flex-1">
                  <Link href={page(k)} className="font-semibold hover:underline">{k.name}</Link>
                  <p className="truncate text-sm text-muted-foreground">{kindName(k.pack)}</p>
                  <p className="truncate font-mono text-xs text-muted-foreground">{k.id}</p>
                </div>
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button type="button" variant="ghost" size="icon" disabled={busy} aria-label={`Actions for ${k.name}`}>
                      <MoreHorizontal aria-hidden="true" />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    <DropdownMenuItem asChild>
                      <Link href={page(k)}>
                        <SlidersHorizontal aria-hidden="true" className="mr-2 h-4 w-4" />
                        Settings and preview
                      </Link>
                    </DropdownMenuItem>
                    <DropdownMenuItem onSelect={() => (k.paired ? setAsking({ kiosk: k, what: "code" }) : void newCode(k))}>
                      <KeyRound aria-hidden="true" className="mr-2 h-4 w-4" />
                      {k.paired ? "New code" : "Show a code"}
                    </DropdownMenuItem>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem className="text-destructive focus:text-destructive" onSelect={() => setAsking({ kiosk: k, what: "remove" })}>
                      <Trash2 aria-hidden="true" className="mr-2 h-4 w-4" />
                      Remove
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>
              <div className="mt-auto flex items-center justify-between gap-2 border-t border-border px-4 py-2">
                {state(k)}
                <Link href={page(k)} className="flex items-center gap-1 text-sm font-semibold text-muted-foreground hover:text-foreground">
                  Open
                  <ChevronRight aria-hidden="true" className="h-4 w-4" />
                </Link>
              </div>
            </li>
          ))}
        </ul>
      )}

      <Dialog open={!!code} onOpenChange={(open) => !open && setCode(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Code for {code?.kiosk}</DialogTitle>
            <DialogDescription>
              On the device, open the kiosk page and enter this code. It works once and stops at{" "}
              {code && new Date(code.expiresAt).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" })}. It is not shown again.
            </DialogDescription>
          </DialogHeader>
          <p role="status" className="rounded-lg bg-muted py-5 text-center font-mono text-[40px] font-bold tracking-[0.18em]" aria-label={`Code ${code?.code.split("").join(" ")}`}>
            {code?.code}
          </p>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => void navigator.clipboard?.writeText(code?.code ?? "").then(() => setCopied(true))}
            >
              {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
              {copied ? "Copied" : "Copy"}
            </Button>
            <Button type="button" onClick={() => setCode(null)}>Done</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AlertDialog open={!!asking} onOpenChange={(open) => !open && setAsking(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{asking?.what === "code" ? `Make a new code for ${asking.kiosk.name}?` : `Remove ${asking?.kiosk.name}?`}</AlertDialogTitle>
            <AlertDialogDescription>
              {asking?.what === "code" ? "The device that is paired now is signed out at once." : "The counter is deleted and its device is signed out."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className={asking?.what === "remove" ? buttonVariants({ variant: "destructive" }) : undefined}
              onClick={() => asking && void (asking.what === "code" ? newCode(asking.kiosk) : remove(asking.kiosk))}
            >
              {asking?.what === "code" ? "New code" : "Remove"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
