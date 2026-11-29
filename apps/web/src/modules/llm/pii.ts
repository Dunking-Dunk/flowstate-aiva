/**
 * Nothing personal leaves the server for a language model (PLAN 6.5): emails and any run of seven or
 * more digits (a phone number, a card, an OTP) are replaced before the text is sent. The phone number
 * itself is entered on the keypad and handled by rules, never by the model.
 */
import { digitsFromSpeech } from "@/core/phone";

export function maskPII(text: string): string {
  // A number said in words ("nine eight seven six ...") has no digits for the pattern below to see.
  if (digitsFromSpeech(text, true).length >= 7) return "[number]";
  return text
    .replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, "[email]")
    .replace(/\d(?:[\s-]?\d){6,}/g, "[number]"); // digits and the separators between them, not the space after
}
