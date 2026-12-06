"use client";

/** What the admin's screens share: one way to call the admin's API, and the looks of a form. A refused call comes back with the reason, never thrown. */
export interface Reply<T = Record<string, any>> {
  ok: boolean;
  status: number;
  data: T;
  /** The reason in words, when it was refused. */
  message: string;
}

export async function api<T = Record<string, any>>(url: string, method: "GET" | "POST" | "PATCH" | "DELETE" = "GET", body?: unknown): Promise<Reply<T>> {
  try {
    const res = await fetch(url, { method, headers: body === undefined ? undefined : { "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
    if (res.status === 401) {
      window.location.reload(); // the session ended: the sign-in form takes over
    }
    const data = (await res.json().catch(() => ({}))) as T & { message?: string; error?: string };
    return { ok: res.ok, status: res.status, data, message: res.ok ? "" : data.message ?? REASONS[data.error ?? ""] ?? "Could not do that. Nothing was changed." };
  } catch {
    return { ok: false, status: 0, data: {} as T, message: "Could not reach the server. Nothing was changed." };
  }
}

const REASONS: Record<string, string> = {
  forbidden: "You are not allowed to do that.",
  wrong_shop: "That belongs to another shop.",
  unknown_shop: "There is no such shop.",
  no_database: "This needs the database, which is not connected.",
  too_many_tries: "Too many tries. Wait a minute.",
  demo_uses_platform_settings: "The demo shop uses the platform settings.",
};

export const look = {
  field: "h-11 rounded-xl border-[1.5px] border-[#D5D8DE] bg-white px-3 text-[15px]",
  label: "mb-1 block text-sm font-semibold",
  hint: "mt-1 text-sm text-[#5B6270]",
  primary: "h-11 rounded-xl bg-[#111111] px-5 text-[15px] font-semibold text-white disabled:opacity-40",
  secondary: "h-11 rounded-xl border-[1.5px] border-[#D5D8DE] px-4 text-[15px] font-semibold disabled:opacity-40",
  link: "text-[15px] font-semibold underline disabled:opacity-40",
};

export const slugOf = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40);
