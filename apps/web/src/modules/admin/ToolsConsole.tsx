"use client";

import { builtInWords } from "@/core/toolNames";
import { Plus, Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { PARAM_TYPES, RESERVED_TOOL_NAMES, SECRET_PREFIX, TestToolSchema, ToolsSettingsSchema, type ToolsSettings } from "@/core/customTools";
import { api, look } from "./client";
import { SaveBar, Section, SwitchRow } from "./form";
import Notice from "./Notice";

/** A tool as the form holds it: every field a string or a simple value, so a half-typed tool can be kept; it is checked by the schema when it is tested or saved. */
interface Draft {
  name: string;
  description: string;
  enabled: boolean;
  method: "GET" | "POST";
  url: string;
  timeoutMs: number;
  headers: { name: string; secret: string; prefix: string }[];
  params: { name: string; type: (typeof PARAM_TYPES)[number]; description: string; required: boolean; values: string }[];
  returns: { path: string; label: string }[];
}

const blank = (): Draft => ({ name: "", description: "", enabled: true, method: "GET", url: "https://", timeoutMs: 3000, headers: [], params: [], returns: [] });

const fromStored = (t: NonNullable<ToolsSettings["list"]>[number]): Draft => ({
  name: t.name,
  description: t.description,
  enabled: t.enabled,
  method: t.method,
  url: t.url,
  timeoutMs: t.timeoutMs,
  headers: t.headers.map((h) => ({ name: h.name, secret: h.secret, prefix: h.prefix ?? "" })),
  params: t.params.map((p) => ({ name: p.name, type: p.type, description: p.description, required: p.required, values: (p.values ?? []).join(", ") })),
  returns: t.returns.map((r) => ({ ...r })),
});

const toStored = (d: Draft) => ({
  name: d.name.trim(),
  description: d.description.trim(),
  enabled: d.enabled,
  method: d.method,
  url: d.url.trim(),
  timeoutMs: d.timeoutMs,
  headers: d.headers.map((h) => ({ name: h.name.trim(), secret: h.secret.trim(), ...(h.prefix ? { prefix: h.prefix } : {}) })),
  params: d.params.map((p) => ({
    name: p.name.trim(),
    type: p.type,
    description: p.description.trim(),
    required: p.required,
    ...(p.type === "string" && p.values.trim() ? { values: p.values.split(",").map((v) => v.trim()).filter(Boolean) } : {}),
  })),
  returns: d.returns.map((r) => ({ path: r.path.trim(), label: r.label.trim() })),
});

interface TestResult {
  ok: boolean;
  message?: string;
  detail?: string;
  status?: number;
  ms?: number;
  raw?: unknown;
  paths?: { path: string; value: string }[];
  truncated?: boolean;
}

const labelFor = (path: string) => {
  const last = path.split(/[.[\]]+/).filter(Boolean).pop() ?? path;
  const text = last.replace(/[_-]+/g, " ").trim();
  return (text.charAt(0).toUpperCase() + text.slice(1)).slice(0, 40);
};

/**
 * The shop's own tools. The platform team adds a web service (address, optional secret header, what the assistant may send), presses Test to see a real
 * answer, and ticks the fields the assistant may use. Only those fields ever reach the assistant. The secret itself is never typed here: only the NAME of a
 * setting on the server, which the platform team fills in there.
 */
export default function ToolsConsole({ shop, initial, allowedHosts, secrets, kinds = [], drafting = false }: { shop: { id: string; name: string }; initial: ToolsSettings; allowedHosts: string[]; secrets: Record<string, boolean>; kinds?: { id: string; name: string; tools: string[] }[]; drafting?: boolean }) {
  const router = useRouter();
  const [custom, setCustom] = useState(initial.custom ?? false);
  const [explainOff, setExplainOff] = useState(initial.off?.includes("explain") ?? false);
  const [list, setList] = useState<Draft[]>((initial.list ?? []).map(fromStored));
  const [open, setOpen] = useState<number | null>(list.length ? 0 : null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [args, setArgs] = useState<Record<string, string>>({});
  const [test, setTest] = useState<TestResult | null>(null);
  const [testing, setTesting] = useState(false);

  const tool = open !== null ? list[open] : null;
  const update = (patch: Partial<Draft>) => setList((l) => l.map((t, i) => (i === open ? { ...t, ...patch } : t)));
  const host = (() => {
    try {
      return new URL(tool?.url ?? "").hostname.toLowerCase();
    } catch {
      return "";
    }
  })();
  const hostApproved = host !== "" && allowedHosts.includes(host);

  function add() {
    if (list.length >= 8) return;
    setList([...list, blank()]);
    setOpen(list.length);
    setTest(null);
    setArgs({});
  }
  function remove(i: number) {
    setList(list.filter((_, j) => j !== i));
    setOpen(null);
    setTest(null);
  }

  async function runTest() {
    if (!tool) return;
    setTesting(true);
    setTest(null);
    const values: Record<string, unknown> = {};
    for (const p of tool.params) {
      const raw = args[p.name]?.trim();
      if (raw) values[p.name] = p.type === "string" ? raw : p.type === "boolean" ? raw === "true" : Number(raw);
    }
    const { name: _n, description: _d, ...rest } = toStored(tool);
    const r = await api<TestResult>("/api/admin/tools/test", "POST", { tool: rest, args: values });
    setTesting(false);
    setTest(r.ok ? r.data : { ok: false, message: r.message });
  }

  function tick(path: string, on: boolean) {
    if (!tool) return;
    update({ returns: on ? [...tool.returns, { path, label: labelFor(path) }].slice(0, 12) : tool.returns.filter((r) => r.path !== path) });
  }

  async function save(e?: React.FormEvent, asked = false) {
    const draft = drafting || asked; // the form shows the draft, so a plain save must not send it live
    e?.preventDefault();
    setBusy(true);
    setNote(null);
    const tools = { custom, list: list.map(toStored), off: explainOff ? ["explain"] : [] };
    const parsed = ToolsSettingsSchema.safeParse(tools);
    if (!parsed.success) {
      setBusy(false);
      const issue = parsed.error.issues[0];
      const where = typeof issue.path[1] === "number" ? `Tool ${Number(issue.path[1]) + 1} (${list[Number(issue.path[1])].name || "no name yet"}): ` : "";
      return setNote({ ok: false, text: `${where}${issue.message}` });
    }
    const r = await api("/api/admin/tools", "PATCH", { tools, ...(draft ? { draft } : {}) });
    setBusy(false);
    setNote(r.ok ? { ok: true, text: draft ? "Saved as a draft. Try it, then publish it." : "Saved. The next customer gets it." } : { ok: false, text: r.message });
    if (r.ok) router.refresh();
  }

  const preview = tool ? TestToolSchema.safeParse(toStored(tool)) : null;

  return (
    <form onSubmit={save} className="flex flex-col gap-6">
      {kinds.length > 0 && (
        <Section title="Built in" note="What the assistant can already do at each type of counter, before any tool of the shop's own. This comes with the type.">
          {kinds.map((k) => (
            <div key={k.id} className="mt-3 first:mt-0">
              <p className={look.label}>{k.name}</p>
              <p className={`${look.hint} mt-0`}>{builtInWords(k.tools) || "Nothing"}</p>
            </div>
          ))}
        </Section>
      )}

      <Section title="Switches" note={`These apply to ${shop.name} only and reach the next customer.`}>
        <SwitchRow label="Use this shop's own tools" hint="One switch for every tool below. Turn it off and the assistant stops calling them at once." checked={custom} onChange={setCustom} />
        <SwitchRow label="Turn off the web look-up" hint="The assistant can look up general product knowledge on trusted websites. Turn it off for a shop that wants answers only from its own data." checked={explainOff} onChange={setExplainOff} />
      </Section>

      <Section title="Tools" note={`Up to 8. Approved web addresses: ${allowedHosts.length ? allowedHosts.join(", ") : "none yet. Nothing can be called until the platform team approves a host on the server (TOOL_ALLOWED_HOSTS)."}`}>
        <div className="flex flex-wrap items-center gap-2">
          {list.map((t, i) => (
            <Button key={i} type="button" variant={open === i ? "default" : "outline"} size="sm" onClick={() => { setOpen(i); setTest(null); setArgs({}); }}>
              {t.name || "New tool"}{!t.enabled && " (off)"}
            </Button>
          ))}
          <Button type="button" variant="ghost" size="sm" onClick={add} disabled={list.length >= 8}><Plus className="mr-1 h-4 w-4" aria-hidden="true" />Add a tool</Button>
        </div>
        {list.length === 0 && <p className={look.hint}>No tools yet. A tool is one web service, for example "how many are in stock".</p>}
      </Section>

      {tool && open !== null && (
        <>
          <Section title={tool.name || "New tool"} note="What the assistant is told about this tool, and where it goes to ask.">
            <SwitchRow label="This tool is on" checked={tool.enabled} onChange={(v) => update({ enabled: v })} />
            <div className="mt-3 grid gap-4 md:grid-cols-2">
              <div>
                <label htmlFor="t-name" className={look.label}>Name</label>
                <Input id="t-name" value={tool.name} onChange={(e) => update({ name: e.target.value })} placeholder="check_stock" />
                <p className={look.hint}>Lower-case letters, digits and _. Not one of: {RESERVED_TOOL_NAMES.slice(0, 4).join(", ")} and the other built-in names.</p>
              </div>
              <div>
                <label htmlFor="t-url" className={look.label}>Address</label>
                <Input id="t-url" value={tool.url} onChange={(e) => update({ url: e.target.value })} placeholder="https://stock.example.com/api/stock" />
                <p className={`${look.hint} ${host && !hostApproved ? "text-destructive" : ""}`}>
                  {host && !hostApproved ? `${host} is not an approved host yet: calls to it are refused.` : host ? `${host} is approved.` : "Starts with https://. No name or password in it."}
                </p>
              </div>
            </div>
            <div className="mt-4">
              <label htmlFor="t-desc" className={look.label}>When should the assistant use it?</label>
              <Input id="t-desc" value={tool.description} maxLength={300} onChange={(e) => update({ description: e.target.value })} placeholder="Ask the warehouse how many units of a product are in stock." />
            </div>
            <div className="mt-4 flex flex-wrap items-end gap-4">
              <div>
                <label htmlFor="t-method" className={look.label}>Method</label>
                <NativeSelect id="t-method" value={tool.method} onChange={(e) => update({ method: e.target.value as "GET" | "POST" })} className="w-28">
                  <option>GET</option>
                  <option>POST</option>
                </NativeSelect>
              </div>
              <div>
                <label htmlFor="t-time" className={look.label}>Give up after (seconds)</label>
                <Input id="t-time" inputMode="decimal" className="w-28" value={String(tool.timeoutMs / 1000)} onChange={(e) => update({ timeoutMs: Math.round(Number(e.target.value) * 1000) || 0 })} />
                <p className={look.hint}>Between 0.5 and 3. A customer is waiting.</p>
              </div>
            </div>
          </Section>

          <Section title="What the assistant sends" note="The details it fills in from what the customer said. Anything else it tries to send is dropped.">
            {tool.params.map((p, i) => {
              const set = (patch: Partial<Draft["params"][number]>) => update({ params: tool.params.map((x, j) => (j === i ? { ...x, ...patch } : x)) });
              return (
                <div key={i} className="mb-3 grid items-end gap-2 border-b border-border pb-3 md:grid-cols-[1fr_8rem_2fr_auto_auto]">
                  <div><label className="text-xs font-medium text-muted-foreground" htmlFor={`p-n-${i}`}>Name</label><Input id={`p-n-${i}`} value={p.name} onChange={(e) => set({ name: e.target.value })} placeholder="product" /></div>
                  <div><label className="text-xs font-medium text-muted-foreground" htmlFor={`p-t-${i}`}>Kind</label><NativeSelect id={`p-t-${i}`} value={p.type} onChange={(e) => set({ type: e.target.value as Draft["params"][number]["type"] })}>{PARAM_TYPES.map((t) => <option key={t}>{t}</option>)}</NativeSelect></div>
                  <div><label className="text-xs font-medium text-muted-foreground" htmlFor={`p-d-${i}`}>What it is</label><Input id={`p-d-${i}`} value={p.description} maxLength={120} onChange={(e) => set({ description: e.target.value })} placeholder="the product name the customer said" /></div>
                  <label className="flex items-center gap-2 pb-2 text-sm"><Checkbox checked={p.required} onCheckedChange={(v) => set({ required: v === true })} aria-label="Required" />Required</label>
                  <Button type="button" variant="ghost" size="icon" aria-label={`Remove ${p.name || "parameter"}`} onClick={() => update({ params: tool.params.filter((_, j) => j !== i) })}><Trash2 className="h-4 w-4" aria-hidden="true" /></Button>
                  {p.type === "string" && (
                    <div className="md:col-span-5"><label className="text-xs font-medium text-muted-foreground" htmlFor={`p-v-${i}`}>Only these values (optional, separated by commas)</label><Input id={`p-v-${i}`} value={p.values} onChange={(e) => set({ values: e.target.value })} placeholder="north, south" /></div>
                  )}
                </div>
              );
            })}
            <Button type="button" variant="outline" size="sm" disabled={tool.params.length >= 6} onClick={() => update({ params: [...tool.params, { name: "", type: "string", description: "", required: true, values: "" }] })}><Plus className="mr-1 h-4 w-4" aria-hidden="true" />Add a detail</Button>
          </Section>

          <Section title="Secret header" note={`If the service needs a key. You never type the key here: give the NAME of a setting on the server (it starts with ${SECRET_PREFIX}) and fill that in on the server.`}>
            {tool.headers.map((h, i) => {
              const set = (patch: Partial<Draft["headers"][number]>) => update({ headers: tool.headers.map((x, j) => (j === i ? { ...x, ...patch } : x)) });
              const known = secrets[h.secret];
              return (
                <div key={i} className="mb-3 grid items-end gap-2 md:grid-cols-[1fr_2fr_8rem_auto]">
                  <div><label className="text-xs font-medium text-muted-foreground" htmlFor={`h-n-${i}`}>Header</label><Input id={`h-n-${i}`} value={h.name} onChange={(e) => set({ name: e.target.value })} placeholder="Authorization" /></div>
                  <div>
                    <label className="text-xs font-medium text-muted-foreground" htmlFor={`h-s-${i}`}>Server setting</label>
                    <Input id={`h-s-${i}`} value={h.secret} onChange={(e) => set({ secret: e.target.value.toUpperCase() })} placeholder={`${SECRET_PREFIX}STOCK`} />
                    {h.secret && secrets[h.secret] !== undefined && <p className={`${look.hint} ${known ? "" : "text-destructive"}`}>{known ? "Set on the server." : "Not set on the server yet: calls will fail."}</p>}
                  </div>
                  <div><label className="text-xs font-medium text-muted-foreground" htmlFor={`h-p-${i}`}>In front</label><Input id={`h-p-${i}`} value={h.prefix} onChange={(e) => set({ prefix: e.target.value })} placeholder="Bearer " /></div>
                  <Button type="button" variant="ghost" size="icon" aria-label="Remove header" onClick={() => update({ headers: tool.headers.filter((_, j) => j !== i) })}><Trash2 className="h-4 w-4" aria-hidden="true" /></Button>
                </div>
              );
            })}
            <Button type="button" variant="outline" size="sm" disabled={tool.headers.length >= 5} onClick={() => update({ headers: [...tool.headers, { name: "Authorization", secret: SECRET_PREFIX, prefix: "Bearer " }] })}><Plus className="mr-1 h-4 w-4" aria-hidden="true" />Add a secret header</Button>
          </Section>

          <Section title="Try it, and choose what the assistant may use" note="Test makes the real request now. Tick the values the assistant may say; everything else in the answer is dropped before it sees it.">
            {tool.params.length > 0 && (
              <div className="mb-3 grid gap-3 md:grid-cols-3">
                {tool.params.filter((p) => p.name).map((p) => (
                  <div key={p.name}><label className="text-xs font-medium text-muted-foreground" htmlFor={`a-${p.name}`}>{p.name}</label><Input id={`a-${p.name}`} value={args[p.name] ?? ""} onChange={(e) => setArgs({ ...args, [p.name]: e.target.value })} /></div>
                ))}
              </div>
            )}
            <Button type="button" onClick={runTest} disabled={testing || !preview?.success}>{testing ? "Asking..." : "Test"}</Button>
            {preview && !preview.success && <span className="ml-3 text-sm text-muted-foreground">{preview.error.issues[0]?.message}</span>}
            {test && !test.ok && <p role="alert" className="mt-3 text-sm text-destructive">{test.message}{test.detail ? ` (${test.detail})` : ""}</p>}
            {test?.ok && (
              <div className="mt-4">
                <p className={look.hint}>Answered with status {test.status} in {test.ms} ms{test.truncated ? ", cut at the size limit" : ""}.</p>
                <ul className="mt-2 divide-y divide-border rounded-lg border border-border">
                  {(test.paths ?? []).map((p) => {
                    const on = tool.returns.some((r) => r.path === p.path);
                    return (
                      <li key={p.path} className="flex items-center gap-3 px-3 py-2 text-sm">
                        <Checkbox checked={on} onCheckedChange={(v) => tick(p.path, v === true)} aria-label={`Allow ${p.path}`} />
                        <code className="shrink-0 text-xs">{p.path}</code>
                        <span className="min-w-0 flex-1 truncate text-muted-foreground">{p.value}</span>
                      </li>
                    );
                  })}
                </ul>
              </div>
            )}
            {tool.returns.length > 0 && (
              <div className="mt-4">
                <p className={look.label}>What the assistant may say</p>
                {tool.returns.map((r, i) => (
                  <div key={r.path} className="mb-2 flex items-center gap-2">
                    <code className="w-48 shrink-0 truncate text-xs">{r.path}</code>
                    <label className="sr-only" htmlFor={`r-${i}`}>Name for {r.path}</label>
                    <Input id={`r-${i}`} value={r.label} maxLength={40} onChange={(e) => update({ returns: tool.returns.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)) })} />
                    <Button type="button" variant="ghost" size="icon" aria-label={`Do not allow ${r.path}`} onClick={() => tick(r.path, false)}><Trash2 className="h-4 w-4" aria-hidden="true" /></Button>
                  </div>
                ))}
              </div>
            )}
            <div className="mt-6 border-t border-border pt-4">
              <Button type="button" variant="ghost" className="text-destructive" onClick={() => remove(open)}><Trash2 className="mr-1 h-4 w-4" aria-hidden="true" />Remove this tool</Button>
            </div>
          </Section>
        </>
      )}

      <SaveBar>
        <Button type="submit" disabled={busy}>{busy ? "Saving..." : drafting ? "Save to the draft" : "Save"}</Button>
        {!drafting && <Button type="button" variant="outline" disabled={busy} onClick={() => void save(undefined, true)}>Save as draft</Button>}
        <div className="min-w-0 flex-1 empty:hidden"><Notice note={note} /></div>
      </SaveBar>
    </form>
  );
}
