/**
 * Values the kiosk sends as TurnInput.tap. The brain (Part 1) maps them to flow events.
 * Changing one needs a message to Part 1.
 *
 *  - { kind: "button", value: TAP.* }              the buttons below
 *  - { kind: "option", value: <card or option id> } choose a card, or pick a recovery option
 *  - { kind: "chip",   value: <slot name> }         the customer wants to change that detail
 *  - { kind: "button", value: "phone:<digits>" }    receipt phone number (confirmed on screen)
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

export const phoneTap = (digits: string) => `phone:${digits}`;
