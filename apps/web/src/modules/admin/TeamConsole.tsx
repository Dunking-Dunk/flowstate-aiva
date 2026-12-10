"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { KeyRound, MoreHorizontal, UserCheck, UserPlus, UserX, Users } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { api, look } from "./client";
import Notice from "./Notice";
import { Badge, Empty, when } from "./ui";

/** The people who can sign in to a shop's admin: add one, switch one off or on, set a new password (there is no email service yet, so it is done here). */
export interface Person {
  id: string;
  email: string;
  role: "platform_admin" | "shop_manager" | "staff";
  disabled: boolean;
  lastLoginAt: string | null;
}

const ROLE: Record<Person["role"], string> = { platform_admin: "Platform admin", shop_manager: "Manager", staff: "Counter staff" };

export default function TeamConsole({ people, you, shopName }: { people: Person[]; you: string | null; shopName: string }) {
  const router = useRouter();
  const [adding, setAdding] = useState(false);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [role, setRole] = useState<"shop_manager" | "staff">("shop_manager");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [reset, setReset] = useState<{ person: Person; password: string } | null>(null);

  async function add(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setNote(null);
    const r = await api("/api/admin/users", "POST", { email: email.trim(), password, role });
    setBusy(false);
    if (!r.ok) return setNote({ ok: false, text: r.message });
    setNote({ ok: true, text: `${email.trim()} can sign in now. Tell them the password in person.` });
    setEmail("");
    setPassword("");
    setAdding(false);
    router.refresh();
  }

  async function change(p: Person, body: { disabled?: boolean; password?: string }, done: string) {
    setBusy(true);
    setNote(null);
    const r = await api(`/api/admin/users/${encodeURIComponent(p.id)}`, "PATCH", body);
    setBusy(false);
    setNote(r.ok ? { ok: true, text: done } : { ok: false, text: r.message });
    if (r.ok) setReset(null);
    router.refresh();
  }

  const addDialog = (
    <Dialog open={adding} onOpenChange={(open) => (setAdding(open), setNote(null))}>
      <DialogTrigger asChild>
        <Button type="button">
          <UserPlus aria-hidden="true" />
          Add someone
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Add someone to {shopName}</DialogTitle>
          <DialogDescription>
            A manager can change this shop's menu, settings and counters, and add people. Counter staff only get the staff screen: calls, cash and handing over.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={add} className="flex flex-col gap-4">
          <div>
            <label htmlFor="t-email" className={look.label}>Email</label>
            <Input id="t-email" type="email" required autoComplete="off" placeholder="name@example.com" value={email} onChange={(e) => setEmail(e.target.value)} className="w-full" />
          </div>
          <div>
            <label htmlFor="t-pass" className={look.label}>Password</label>
            <Input id="t-pass" type="password" required autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} className="w-full" />
            <p className={look.hint}>At least 10 characters. {password.length > 0 && password.length < 10 ? `${10 - password.length} more to go.` : ""}</p>
          </div>
          <div>
            <label htmlFor="t-role" className={look.label}>As</label>
            <NativeSelect id="t-role" value={role} onChange={(e) => setRole(e.target.value as typeof role)} className="w-full">
              <option value="shop_manager">Manager</option>
              <option value="staff">Counter staff</option>
            </NativeSelect>
          </div>
          {adding && <Notice note={note} />}
          <DialogFooter>
            <Button type="submit" disabled={busy || password.length < 10 || !email.trim()}>{busy ? "Adding..." : "Add"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground">
          {people.length} {people.length === 1 ? "person" : "people"} can sign in. Counter staff use the <a href="/staff" className="font-semibold underline">staff screen</a>.
        </p>
        {addDialog}
      </div>

      {!adding && !reset && <Notice note={note} />}

      {people.length === 0 ? (
        <Empty icon={<Users />}>Nobody can sign in to this shop yet. Add a manager or someone for the counter.</Empty>
      ) : (
        <ul className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-card">
          {people.map((p) => (
            <li key={p.id} className="flex items-center gap-3 px-4 py-3">
              <span aria-hidden="true" className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-muted text-sm font-bold uppercase ${p.disabled ? "opacity-50" : ""}`}>
                {p.email.slice(0, 1)}
              </span>
              <div className="min-w-0 flex-1">
                <p className="flex flex-wrap items-center gap-2">
                  <span className={`break-all font-semibold ${p.disabled ? "text-muted-foreground" : ""}`}>{p.email}</span>
                  <Badge tone={p.role === "staff" ? "soft" : "blue"}>{ROLE[p.role]}</Badge>
                  {p.email === you && <Badge tone="plain">You</Badge>}
                  {p.disabled && <Badge tone="warn">Switched off</Badge>}
                </p>
                <p className="text-sm text-muted-foreground">Last signed in: {p.lastLoginAt ? when(new Date(p.lastLoginAt).getTime()) : "never"}</p>
              </div>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button type="button" variant="ghost" size="icon" disabled={busy} aria-label={`Actions for ${p.email}`}>
                    <MoreHorizontal aria-hidden="true" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem onSelect={() => (setNote(null), setReset({ person: p, password: "" }))}>
                    <KeyRound aria-hidden="true" className="mr-2 h-4 w-4" />
                    New password
                  </DropdownMenuItem>
                  {p.email !== you && (
                    <DropdownMenuItem onSelect={() => void change(p, { disabled: !p.disabled }, p.disabled ? `${p.email} can sign in again.` : `${p.email} is switched off and signed out.`)}>
                      {p.disabled ? <UserCheck aria-hidden="true" className="mr-2 h-4 w-4" /> : <UserX aria-hidden="true" className="mr-2 h-4 w-4" />}
                      {p.disabled ? "Switch on" : "Switch off"}
                    </DropdownMenuItem>
                  )}
                </DropdownMenuContent>
              </DropdownMenu>
            </li>
          ))}
        </ul>
      )}

      <Dialog open={!!reset} onOpenChange={(open) => !open && setReset(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>New password</DialogTitle>
            <DialogDescription>{reset?.person.email}. At least 10 characters; tell them in person.</DialogDescription>
          </DialogHeader>
          <form
            className="flex flex-col gap-4"
            onSubmit={(e) => {
              e.preventDefault();
              if (reset) void change(reset.person, { password: reset.password }, `New password set for ${reset.person.email}.`);
            }}
          >
            <Input aria-label="New password" type="password" autoComplete="new-password" value={reset?.password ?? ""} onChange={(e) => setReset((r) => (r ? { ...r, password: e.target.value } : r))} className="w-full" />
            {reset && <Notice note={note} />}
            <DialogFooter>
              <Button type="submit" disabled={busy || (reset?.password.length ?? 0) < 10}>Set password</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
