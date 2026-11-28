/**
 * SHARED CONTRACT: the values the kiosk (Part 2) sends as `TurnInput.tap` and the brain
 * (Part 1) maps to flow events. Changing one needs a message to the other owners.
 *
 *  - { kind: "button", value: TAP.* }               the buttons below
 *  - { kind: "option", value: <card or option id> }  choose a card, or pick a recovery option
 *  - { kind: "chip",   value: <slot name> }          the customer wants to change that detail
 *  - { kind: "button", value: "phone:<digits>" }     receipt phone number (confirmed on screen)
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
  done: "done",
} as const;

export type TapButton = (typeof TAP)[keyof typeof TAP];

const PHONE_PREFIX = "phone:";

export const phoneTap = (digits: string) => `${PHONE_PREFIX}${digits}`;

/** The digits of a `phone:<digits>` tap, or null for any other value. */
export const phoneFromTap = (value: string): string | null =>
  value.startsWith(PHONE_PREFIX) ? value.slice(PHONE_PREFIX.length) : null;
