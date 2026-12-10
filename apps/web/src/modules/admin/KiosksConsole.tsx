"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { api, look, slugOf } from "./client";
import Notice from "./Notice";
import { Badge, when } from "./ui";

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
  const [name, setName] = useState("");
  const [pack, setPack] = useState(vertical);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [code, setCode] = useState<{ kiosk: string; code: string; expiresAt: string } | null>(null);
  const [asking, setAsking] = useState<{ id: string; what: "code" | "remove" } | null>(null);

  const kindName = (id: string) => kinds.find((k) => k.id === id)?.name ?? id;

  async function add(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setNote(null);
    let id = `${shopId}-${slugOf(name) || "counter"}`.slice(0, 60);
    if (kiosks.some((k) => k.id === id)) id = `${id}-${kiosks.length + 1}`.slice(0, 60);
    const r = await api("/api/admin/kiosks", "POST", { id, name: name.trim(), shopId, ...(canPickKind && pack !== vertical ? { pack } : {}) });
    setBusy(false);
    if (!r.ok) return setNote({ ok: false, text: r.message });
    setCode({ kiosk: name.trim(), code: r.data.pairingCode, expiresAt: r.data.expiresAt });
    setName("");
    router.refresh();
  }

  async function newCode(k: KioskView) {
    setBusy(true);
    setAsking(null);
    const r = await api(`/api/admin/kiosks/${encodeURIComponent(k.id)}`, "PATCH", { repair: true });
    setBusy(false);
    if (!r.ok) return setNote({ ok: false, text: r.message });
    setCode({ kiosk: k.name, code: r.data.pairingCode, expiresAt: r.data.expiresAt });
    router.refresh();
  }

  async function remove(k: KioskView) {
    setBusy(true);
    setAsking(null);
    const r = await api(`/api/admin/kiosks/${encodeURIComponent(k.id)}`, "DELETE");
    setBusy(false);
    setNote(r.ok ? { ok: true, text: `${k.name} is removed. The device is signed out.` } : { ok: false, text: r.message });
    router.refresh();
  }

  const state = (k: KioskView) => {
    if (k.lastSeenAt && now - new Date(k.lastSeenAt).getTime() < ONLINE_MS) return <Badge tone="blue">Online</Badge>;
    if (!k.paired) return <Badge tone={k.pairingOpen ? "plain" : "soft"}>{k.pairingOpen ? "Waiting for its code" : "Code expired"}</Badge>;
    return <Badge tone="soft">{k.lastSeenAt ? `Seen ${when(new Date(k.lastSeenAt).getTime())}` : "Paired, not seen yet"}</Badge>;
  };

  /** The buttons of one counter: ask for a code, remove it (each asks once more before it does anything). */
  const actions = (k: KioskView) =>
    asking?.id === k.id ? (
      <span className="inline-flex flex-wrap items-center gap-2">
        {asking.what === "code" ? "Sign the device out and make a new code?" : "Remove this counter?"}
        <button type="button" disabled={busy} onClick={() => void (asking.what === "code" ? newCode(k) : remove(k))} className="rounded-lg bg-[#111111] px-3 py-1.5 font-semibold text-white">Yes</button>
        <button type="button" onClick={() => setAsking(null)} className="font-semibold underline">No</button>
      </span>
    ) : (
      <>
        <button type="button" disabled={busy} onClick={() => (k.paired ? setAsking({ id: k.id, what: "code" }) : void newCode(k))} className="mr-3 font-semibold underline">{k.paired ? "New code" : "Show a code"}</button>
        <button type="button" disabled={busy} onClick={() => setAsking({ id: k.id, what: "remove" })} className="font-semibold text-[#5B6270] underline">Remove</button>
      </>
    );

  return (
    <div className="flex flex-col gap-4">
      <form onSubmit={add} className="flex flex-wrap items-end gap-3 rounded-[18px] border-[1.5px] border-[#D5D8DE] bg-white p-5">
        <div>
          <label htmlFor="k-name" className={look.label}>Add a counter to {shopName}</label>
          <input id="k-name" required placeholder="Front counter" value={name} onChange={(e) => setName(e.target.value)} className={`${look.field} w-64`} />
        </div>
        {canPickKind && kinds.length > 1 && (
          <div>
            <label htmlFor="k-kind" className={look.label}>Runs</label>
            <select id="k-kind" value={pack} onChange={(e) => setPack(e.target.value)} className={`${look.field} w-52`}>
              {kinds.map((k) => <option key={k.id} value={k.id}>{k.name}</option>)}
            </select>
          </div>
        )}
        <button type="submit" disabled={busy || !name.trim()} className={look.primary}>{busy ? "Adding..." : "Add and get a code"}</button>
      </form>

      {code && (
        <section role="status" className="rounded-[18px] border-2 border-blue-600 bg-white p-5">
          <p className="text-[15px] font-semibold">Code for {code.kiosk}</p>
          <p className="my-2 font-mono text-[44px] font-bold tracking-[0.2em]" aria-label={`Code ${code.code.split("").join(" ")}`}>{code.code}</p>
          <p className="text-[15px]">
            On the device, open the kiosk page and enter this code. It works once and stops at {new Date(code.expiresAt).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" })}. It is not shown again.
          </p>
          <button type="button" onClick={() => setCode(null)} className={`${look.link} mt-2`}>Hide it</button>
        </section>
      )}

      <Notice note={note} />

      {/* On a phone each counter is a card, so its state and buttons are never off to the side. */}
      <ul className="flex flex-col gap-3 md:hidden">
        {kiosks.length === 0 && <li className="rounded-[18px] border-[1.5px] border-[#D5D8DE] bg-white px-4 py-8 text-center text-[#5B6270]">No counters yet. Add one above and enter its code on the device.</li>}
        {kiosks.map((k) => (
          <li key={k.id} className="rounded-[18px] border-[1.5px] border-[#D5D8DE] bg-white p-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <Link href={`/admin/shops/${encodeURIComponent(shopId)}/counters/${encodeURIComponent(k.id)}`} className="font-semibold underline">{k.name}</Link>
                <span className="block font-mono text-xs text-[#5B6270]">{k.id}</span>
              </div>
              {state(k)}
            </div>
            <p className="mt-2 text-sm text-[#5B6270]">Runs: {kindName(k.pack)}</p>
            <div className="mt-3">{actions(k)}</div>
          </li>
        ))}
      </ul>

      <div className="hidden overflow-x-auto rounded-[18px] border-[1.5px] border-[#D5D8DE] bg-white md:block">
        <table className="w-full min-w-[640px] border-collapse text-left text-[15px]">
          <thead>
            <tr className="text-[#5B6270]">
              {["Counter", "Runs", "State", ""].map((h) => <th key={h} scope="col" className="border-b border-[#E4E6EB] px-4 py-3 font-semibold">{h}</th>)}
            </tr>
          </thead>
          <tbody>
            {kiosks.length === 0 && (
              <tr><td colSpan={4} className="px-4 py-8 text-center text-[#5B6270]">No counters yet. Add one above and enter its code on the device.</td></tr>
            )}
            {kiosks.map((k) => (
              <tr key={k.id}>
                <td className="border-b border-[#E4E6EB] px-4 py-3"><Link href={`/admin/shops/${encodeURIComponent(shopId)}/counters/${encodeURIComponent(k.id)}`} className="font-semibold underline">{k.name}</Link><span className="block font-mono text-xs text-[#5B6270]">{k.id}</span></td>
                <td className="border-b border-[#E4E6EB] px-4 py-3">{kindName(k.pack)}</td>
                <td className="border-b border-[#E4E6EB] px-4 py-3">{state(k)}</td>
                <td className="whitespace-nowrap border-b border-[#E4E6EB] px-4 py-3 text-right">{actions(k)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
