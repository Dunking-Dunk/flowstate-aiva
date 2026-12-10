/**
 * SHARED CONTRACT: the values the kiosk (Part 2) sends as `TurnInput.tap` and the brain
 * (Part 1) maps to flow events. Changing one needs a message to the other owners.
 *
 *  - { kind: "button", value: TAP.* }               the buttons below
 *  - { kind: "option", value: <card or option id> }  choose a card, or pick a recovery option
 *  - { kind: "chip",   value: <slot name> }          the customer wants to change that detail
 *  - { kind: "button", value: "phone:<digits>" }     receipt phone number (confirmed on screen)
 *  - { kind: "button", value: "line:<more|less|remove>:<key>" }  an order of several products: change one line
 *
 * The phone number travels in the tap value, so anything that logs a TurnInput must mask it
 * (see PLAN 4.5 and the logger task 1.1).
 */
export const TAP = {
  start: "start",
  yes: "yes",
  no: "no",
  addonYes: "addon_yes",
  addonNo: "addon_no",
  staff: "staff",
  staffCancel: "staff_cancel",
  restart: "restart",
  paySuccess: "pay_success",
  back: "back",
  skipBill: "skip_bill",
  /** Paying at the counter: the customer has read the order number. */
  atCounter: "pay_at_counter",
  /** An order of several products: nothing more to add, show it and ask to confirm. */
  checkout: "checkout",
  done: "done",
  /** The seat map: these seats are right. */
  seatsDone: "seats_done",
} as const;

/** The seat map's other taps: one seat, a show time, how many tickets. */
export const seatTap = (seat: string) => `seat:${seat}`;
export const showTap = (time: string) => `show:${time}`;
export const ticketsTap = (n: number) => `tickets:${n}`;
export const scanTap = (code: string) => `scan:${code}`;

export type TapButton = (typeof TAP)[keyof typeof TAP];

export type LineChange = "more" | "less" | "remove";

export const lineTap = (change: LineChange, key: string) => `line:${change}:${key}`;

/** The change and the line of a `line:<change>:<key>` tap, or null for any other value. */
export const lineFromTap = (value: string): { change: LineChange; key: string } | null => {
  const m = /^line:(more|less|remove):(.+)$/.exec(value);
  return m ? { change: m[1] as LineChange, key: m[2] } : null;
};

const PHONE_PREFIX = "phone:";

export const phoneTap = (digits: string) => `${PHONE_PREFIX}${digits}`;

const EMAIL_PREFIX = "email:";
export const emailTap = (address: string) => `${EMAIL_PREFIX}${address}`;
/** The address of an `email:<address>` tap, or null for any other value. */
export const emailFromTap = (value: string): string | null => (value.startsWith(EMAIL_PREFIX) ? value.slice(EMAIL_PREFIX.length).trim().toLowerCase() : null);

/** The digits of a `phone:<digits>` tap, or null for any other value. */
export const phoneFromTap = (value: string): string | null =>
  value.startsWith(PHONE_PREFIX) ? value.slice(PHONE_PREFIX.length) : null;
