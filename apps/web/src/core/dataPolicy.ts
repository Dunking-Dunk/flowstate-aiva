import { z } from "zod";
import { SECRET_PREFIX } from "./customTools";

/**
 * What a shop keeps of its customers' conversations, for how long, what the customer is told, and where finished orders are sent. Pure: no files, no database.
 * The shop manager's own "Save conversations" switch stays and always wins when it says no: the stricter of the two applies.
 */

export const SAVE_MODES = ["off", "summary", "full"] as const;
export type SaveMode = (typeof SAVE_MODES)[number];

/** The longest a shop may ask conversations to be kept. A platform limit, so a shop cannot keep customers' words for ever. */
export const RETENTION_MAX_DAYS = 365;
export const CONSENT_MAX = 300;

/** Where a finished order is sent as JSON: the shop's own system. Only the order (lines, total), never a customer's name or number. The address goes through the same approved-host list as the tools. */
/** off: not asked. ask: may be skipped. required: the card has no skip (the customer can still walk away). */
export const CAPTURE_MODES = ["off", "ask", "required"] as const;
export type CaptureMode = (typeof CAPTURE_MODES)[number];
export type Capture = { name: CaptureMode; phone: CaptureMode };
/** What is to be asked, or nothing when neither is. */
export function capturing(data: DataSettings | undefined): Capture | undefined {
  const c = { name: data?.capture?.name ?? "off", phone: data?.capture?.phone ?? "off" };
  return c.name === "off" && c.phone === "off" ? undefined : c;
}
/** A name and number are personal data, so they are never kept for ever: the shop's retention, or this many days when it has none. */
export const CONTACT_DEFAULT_DAYS = 30;

export const WebhookSchema = z
  .strictObject({
    enabled: z.boolean(),
    /** "" clears the address. */
    url: z.union([z.literal(""), z.string().trim().url().max(300)]),
    /** The header that carries the key, and the NAME of the server setting that holds it ("" sends no key). The key itself is never stored here. */
    headerName: z.string().regex(/^[A-Za-z][A-Za-z0-9-]{0,39}$/).refine((n) => !/^(host|content-length|connection|transfer-encoding|cookie|authority)$/i.test(n), "that header cannot be set"),
    secret: z.union([z.literal(""), z.string().regex(new RegExp(`^${SECRET_PREFIX}[A-Z0-9_]{1,50}$`), `name a server setting that starts with ${SECRET_PREFIX}`)]),
    /** When the order is sent: as soon as it is placed (the standard), or only once its payment has succeeded. */
    sendOn: z.enum(["placed", "paid"]),
    prefix: z.string().max(20).regex(/^[\x20-\x7e]*$/, "plain characters only"),
    /** The shop's own phone and mailbox, told of each order as a message, beside or instead of the address. "" clears one. */
    whatsapp: z.union([z.literal(""), z.string().regex(/^[6-9]\d{9}$/, "a 10-digit Indian mobile number")]),
    email: z.union([z.literal(""), z.string().trim().email().max(200)]),
  })
  .partial();

export const DataSettingsSchema = z
  .strictObject({
    /** off: nothing is kept. summary: what happened (the steps, the products, the total) without the words. full: the words too, with phone numbers and emails hidden. */
    save: z.enum(SAVE_MODES),
    /** Conversations older than this are deleted. 0 means "keep until deleted by hand". */
    retentionDays: z.number().int().min(0).max(RETENTION_MAX_DAYS),
    /** Shown on the welcome screen: what is kept and why. "" shows nothing. */
    consentText: z.string().trim().max(CONSENT_MAX),
    webhook: WebhookSchema,
    /** What the kiosk's own screen asks the customer for once there is an order. Typed on the screen, never heard by the model. */
    capture: z.strictObject({ name: z.enum(CAPTURE_MODES), phone: z.enum(CAPTURE_MODES) }).partial(),
  })
  .partial();
export type DataSettings = z.infer<typeof DataSettingsSchema>;

/** What is saved for a turn: the manager's switch can only tighten what our team chose. */
export function effectiveSave(saveConversations: boolean, data: DataSettings | undefined): SaveMode {
  if (!saveConversations) return "off";
  return data?.save ?? "full";
}

/** A saved turn without the words of either side: what happened, not what was said. */
export function summaryOf<T extends { said?: string; reply: string }>(turn: T): T {
  const { said: _said, ...rest } = turn;
  return { ...rest, reply: "" } as T;
}

/** The oldest time a conversation may be kept, or null when there is no limit. */
export function retentionCutoff(days: number | undefined, now: number): number | null {
  return days && days > 0 ? now - days * 86_400_000 : null;
}
