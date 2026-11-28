/**
 * Text normalisation for the parser (PLAN 5.4). Pure and language-neutral:
 * the same function runs before aliases, number words and intents.
 *
 * - NFC, lowercase, zero-width characters removed
 * - Devanagari nukta removed, so हज़ार and हजार match (and ड़ -> ड)
 * - chandrabindu -> anusvara, so पाँच and पांच match
 * - Devanagari and Tamil digits -> ASCII digits
 */
export function normaliseText(input: string): string {
  return input
    .normalize("NFC")
    .toLowerCase()
    .replace(/[​‌‍﻿]/g, "")
    .replace(/़/g, "")
    .replace(/ँ/g, "ं")
    .replace(/[०-९]/g, (c) => String(c.charCodeAt(0) - 0x0966))
    .replace(/[௦-௯]/g, (c) => String(c.charCodeAt(0) - 0x0be6));
}
