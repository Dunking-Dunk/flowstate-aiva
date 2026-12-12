"use client";

/** What the admin's screens share: one way to call the admin's API, and how a form words its labels (the controls are shadcn/ui's, in components/ui). A refused call comes back with the reason, never thrown. */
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

/**
 * The keys whose value differs from what the page opened with. A settings page saves only these: a value the shop never chose stays the pack's or the standard one,
 * and keeps following it.
 */
export function onlyChanged<T extends Record<string, unknown>>(now: T, before: T): Partial<T> {
  return Object.fromEntries(Object.entries(now).filter(([key, value]) => JSON.stringify(value) !== JSON.stringify(before[key]))) as Partial<T>;
}

export const look = {
  label: "mb-1 block text-sm font-semibold",
  hint: "mt-1 text-sm text-muted-foreground",
};

export const slugOf = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40);
