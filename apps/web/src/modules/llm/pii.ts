/**
 * Nothing personal leaves the server for a language model (PLAN 6.5): emails and any run of seven or
 * more digits (a phone number, a card, an OTP) are replaced before the text is sent. The phone number
 * itself is entered on the keypad and handled by rules, never by the model.
 */
export function maskPII(text: string): string {
  return text
    .replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, "[email]")
    .replace(/\d(?:[\s-]?\d){6,}/g, "[number]"); // digits and the separators between them, not the space after
}
