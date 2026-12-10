"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { api, look } from "./client";
import Notice from "./Notice";
import { Badge, when } from "./ui";

/** The people who can sign in to a shop's admin: add one, switch one off or on, set a new password (there is no email service yet, so it is done here). */
export interface Person {
  id: string;
  email: string;
  role: "platform_admin" | "shop_manager" | "staff";
  disabled: boolean;
  lastLoginAt: string | null;
}

export default function TeamConsole({ people, you, shopName }: { people: Person[]; you: string | null; shopName: string }) {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [role, setRole] = useState<"shop_manager" | "staff">("shop_manager");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [reset, setReset] = useState<{ id: string; password: string } | null>(null);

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
    router.refresh();
  }

  async function change(p: Person, body: { disabled?: boolean; password?: string }, done: string) {
    setBusy(true);
    const r = await api(`/api/admin/users/${encodeURIComponent(p.id)}`, "PATCH", body);
    setBusy(false);
    setNote(r.ok ? { ok: true, text: done } : { ok: false, text: r.message });
    if (r.ok) setReset(null);
    router.refresh();
  }

  /** The buttons of one person (set a new password, switch off), shared by the table and the phone card. */
  const resetBox = (p: Person) =>
    reset?.id === p.id ? (
      <span className="inline-flex flex-wrap items-center gap-2">
        <input aria-label="New password" type="password" autoComplete="new-password" placeholder="New password" value={reset.password} onChange={(e) => setReset({ id: p.id, password: e.target.value })} className={`${look.field} w-48`} />
        <button type="button" disabled={busy || reset.password.length < 10} onClick={() => void change(p, { password: reset.password }, `New password set for ${p.email}.`)} className="rounded-lg bg-[#111111] px-3 py-2 font-semibold text-white disabled:opacity-40">Set</button>
        <button type="button" onClick={() => setReset(null)} className="font-semibold underline">Cancel</button>
      </span>
    ) : (
      <button type="button" disabled={busy} onClick={() => setReset({ id: p.id, password: "" })} className={look.link}>New password</button>
    );
  const switchBtn = (p: Person) =>
    p.email === you ? null : (
      <button type="button" disabled={busy} onClick={() => void change(p, { disabled: !p.disabled }, p.disabled ? `${p.email} can sign in again.` : `${p.email} is switched off and signed out.`)} className={`${look.link} text-[#5B6270]`}>
        {p.disabled ? "Switch on" : "Switch off"}
      </button>
    );

  return (
    <div className="flex flex-col gap-4">
      <form onSubmit={add} className="flex flex-wrap items-end gap-3 rounded-[18px] border-[1.5px] border-[#D5D8DE] bg-white p-5">
        <div>
          <label htmlFor="t-email" className={look.label}>Add someone to {shopName}</label>
          <input id="t-email" type="email" required autoComplete="off" placeholder="name@example.com" value={email} onChange={(e) => setEmail(e.target.value)} className={`${look.field} w-72`} />
        </div>
        <div>
          <label htmlFor="t-pass" className={look.label}>Password</label>
          <input id="t-pass" type="password" required autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} className={`${look.field} w-56`} />
        </div>
        <div>
          <label htmlFor="t-role" className={look.label}>As</label>
          <select id="t-role" value={role} onChange={(e) => setRole(e.target.value as typeof role)} className={look.field}>
            <option value="shop_manager">Manager</option>
            <option value="staff">Counter staff</option>
          </select>
        </div>
        <button type="submit" disabled={busy || password.length < 10} className={look.primary}>Add</button>
        <p className={`${look.hint} w-full`}>At least 10 characters. A manager can change this shop's menu, settings and counters, and add people. Counter staff only get the <a href="/staff" className="font-semibold underline">staff screen</a>: calls, cash and handing over.</p>
      </form>

      <Notice note={note} />

      {/* On a phone each person is a card, so their buttons are never off to the side. */}
      <ul className="flex flex-col gap-3 md:hidden">
        {people.length === 0 && <li className="rounded-[18px] border-[1.5px] border-[#D5D8DE] bg-white px-4 py-8 text-center text-[#5B6270]">Nobody can sign in to this shop yet. Add someone above.</li>}
        {people.map((p) => (
          <li key={p.id} className={`rounded-[18px] border-[1.5px] border-[#D5D8DE] bg-white p-4 ${p.disabled ? "opacity-60" : ""}`}>
            <span className="break-all font-semibold">{p.email}</span> {p.role === "staff" && <Badge tone="soft">Counter staff</Badge>} {p.email === you && <Badge tone="soft">You</Badge>} {p.disabled && <Badge tone="dark">Switched off</Badge>}
            <p className="mt-1 text-sm text-[#5B6270]">Last signed in: {p.lastLoginAt ? when(new Date(p.lastLoginAt).getTime()) : "Never"}</p>
            <div className="mt-3 flex flex-wrap items-center gap-4">{resetBox(p)}{switchBtn(p)}</div>
          </li>
        ))}
      </ul>

      <div className="hidden overflow-x-auto rounded-[18px] border-[1.5px] border-[#D5D8DE] bg-white md:block">
        <table className="w-full min-w-[640px] border-collapse text-left text-[15px]">
          <thead>
            <tr className="text-[#5B6270]">
              {["Person", "Last signed in", "", ""].map((h, i) => <th key={i} scope="col" className="border-b border-[#E4E6EB] px-4 py-3 font-semibold">{h}</th>)}
            </tr>
          </thead>
          <tbody>
            {people.length === 0 && <tr><td colSpan={4} className="px-4 py-8 text-center text-[#5B6270]">Nobody can sign in to this shop yet. Add someone above.</td></tr>}
            {people.map((p) => {
              const me = p.email === you;
              return (
                <tr key={p.id} className={p.disabled ? "opacity-60" : ""}>
                  <td className="border-b border-[#E4E6EB] px-4 py-3">
                    <span className="font-semibold">{p.email}</span> {p.role === "staff" && <Badge tone="soft">Counter staff</Badge>} {me && <Badge tone="soft">You</Badge>} {p.disabled && <Badge tone="dark">Switched off</Badge>}
                  </td>
                  <td className="border-b border-[#E4E6EB] px-4 py-3 text-[#5B6270]">{p.lastLoginAt ? when(new Date(p.lastLoginAt).getTime()) : "Never"}</td>
                  <td className="border-b border-[#E4E6EB] px-4 py-3">
                    {reset?.id === p.id ? (
                      <span className="inline-flex flex-wrap items-center gap-2">
                        <input aria-label="New password" type="password" autoComplete="new-password" placeholder="New password" value={reset.password} onChange={(e) => setReset({ id: p.id, password: e.target.value })} className={`${look.field} w-48`} />
                        <button type="button" disabled={busy || reset.password.length < 10} onClick={() => void change(p, { password: reset.password }, `New password set for ${p.email}.`)} className="rounded-lg bg-[#111111] px-3 py-2 font-semibold text-white disabled:opacity-40">Set</button>
                        <button type="button" onClick={() => setReset(null)} className="font-semibold underline">Cancel</button>
                      </span>
                    ) : (
                      <button type="button" disabled={busy} onClick={() => setReset({ id: p.id, password: "" })} className={look.link}>New password</button>
                    )}
                  </td>
                  <td className="border-b border-[#E4E6EB] px-4 py-3 text-right">
                    {!me && (
                      <button type="button" disabled={busy} onClick={() => void change(p, { disabled: !p.disabled }, p.disabled ? `${p.email} can sign in again.` : `${p.email} is switched off and signed out.`)} className={`${look.link} text-[#5B6270]`}>
                        {p.disabled ? "Switch on" : "Switch off"}
                      </button>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
