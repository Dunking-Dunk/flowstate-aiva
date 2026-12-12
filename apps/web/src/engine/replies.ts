import type { LangCode } from "@/core/types";

/**
 * Reply templates (PLAN 3.3): every spoken line comes from a pack's `replies.json`, in the
 * customer's language, never longer than two sentences. Prices and names are filled in from
 * catalog and slot data by the engine, so a template never contains one.
 */
export type Replies = Record<string, Record<string, string>>;

export const SENTENCE_LIMIT = 2;

/** Paying and receipts read the same at every counter. A pack's replies.json may override any of these. */
export const SHARED_REPLIES: Replies = {
  pay_online: {
    en: "Scan with your phone to pay ₹{total}.",
    hi: "₹{total} चुकाने के लिए अपने फ़ोन से स्कैन करें।",
    hinglish: "₹{total} pay karne ke liye apne phone se scan kariye.",
    ta: "₹{total} செலுத்த உங்கள் தொலைபேசியில் ஸ்கேன் செய்யுங்கள்.",
    thanglish: "₹{total} pay panna unga phone-la scan pannunga.",
  },
  pay_test: {
    en: "Scan with your phone to pay ₹{total}. This is a test, so no money is taken.",
    hi: "₹{total} चुकाने के लिए अपने फ़ोन से स्कैन करें। यह टेस्ट है, पैसे नहीं कटेंगे।",
    hinglish: "₹{total} pay karne ke liye phone se scan kariye. Ye test hai, paise nahi katenge.",
    ta: "₹{total} செலுத்த உங்கள் தொலைபேசியில் ஸ்கேன் செய்யுங்கள். இது சோதனை, பணம் எடுக்கப்படாது.",
    thanglish: "₹{total} pay panna phone-la scan pannunga. Idhu test, panam edukka maatom.",
  },
  pay_counter: {
    en: "Please pay ₹{total} at the counter. Your order number is {order}.",
    hi: "कृपया काउंटर पर ₹{total} चुकाएँ। आपका ऑर्डर नंबर {order} है।",
    hinglish: "Counter pe ₹{total} pay kariye. Aapka order number {order} hai.",
    ta: "கவுண்டரில் ₹{total} செலுத்துங்கள். உங்கள் ஆர்டர் எண் {order}.",
    thanglish: "Counter-la ₹{total} pay pannunga. Unga order number {order}.",
  },
  pay_failed: {
    en: "Phone payment is not working just now. Please pay ₹{total} at the counter.",
    hi: "अभी फ़ोन से भुगतान नहीं हो पा रहा है। कृपया काउंटर पर ₹{total} चुकाएँ।",
    hinglish: "Abhi phone se payment nahi ho pa raha. Counter pe ₹{total} pay kariye.",
    ta: "தற்போது தொலைபேசி கட்டணம் வேலை செய்யவில்லை. கவுண்டரில் ₹{total} செலுத்துங்கள்.",
    thanglish: "Ippo phone payment velai seiyala. Counter-la ₹{total} pay pannunga.",
  },
  results_plain: {
    en: "Here are {count} to pick from. Say which one, or tap it.",
    hi: "ये {count} हैं। बताइए कौन सा, या छू लीजिए।",
    hinglish: "Ye {count} hain. Bataiye kaunsa, ya tap kijiye.",
    ta: "இதோ {count} வகைகள். எது வேண்டும் என்று சொல்லுங்கள், அல்லது தொடுங்கள்.",
    thanglish: "Itho {count} vagai. Edhu venum nu sollunga, illa thodunga.",
  },
  results_plain_one: {
    en: "Here is the one that fits. Tap it if you want it.",
    hi: "यह एक सही है। चाहिए तो इसे छू लीजिए।",
    hinglish: "Ye ek fit hai. Chahiye to ise tap kijiye.",
    ta: "பொருந்தும் ஒன்று இதோ. வேண்டுமென்றால் தொடுங்கள்.",
    thanglish: "Porundhura onnu itho. Venumna thodunga.",
  },
  bill_queued: {
    en: "Your receipt is on its way. It can take a few minutes.",
    hi: "आपकी रसीद भेजी जा रही है। कुछ मिनट लग सकते हैं।",
    hinglish: "Aapki receipt bheji ja rahi hai. Kuch minute lag sakte hain.",
    ta: "உங்கள் ரசீது அனுப்பப்படுகிறது. சில நிமிடங்கள் ஆகலாம்.",
    thanglish: "Unga receipt anuppittu irukom. Konjam nimisham aagalam.",
  },
  bill_none: {
    en: "Done! Your order number is {order}.",
    hi: "हो गया! आपका ऑर्डर नंबर {order} है।",
    hinglish: "Ho gaya! Aapka order number {order} hai.",
    ta: "முடிந்தது! உங்கள் ஆர்டர் எண் {order}.",
    thanglish: "Mudinjuchu! Unga order number {order}.",
  },
  bill_unpaid: {
    en: "Please pay at the counter. Say or type your phone number if you would like the receipt.",
    hi: "कृपया काउंटर पर भुगतान करें। रसीद चाहिए तो अपना फ़ोन नंबर बोलिए या टाइप कीजिए।",
    hinglish: "Counter pe payment kariye. Receipt chahiye to phone number bolo ya type karo.",
    ta: "கவுண்டரில் பணம் செலுத்துங்கள். ரசீது வேண்டுமானால் தொலைபேசி எண்ணைச் சொல்லுங்கள்.",
    thanglish: "Counter-la pay pannunga. Receipt venumna phone number sollunga.",
  },
  bill_failed: {
    en: "I could not send the receipt. Please try again, or skip.",
    hi: "रसीद नहीं भेज पाई। दोबारा कोशिश करें, या छोड़ दें।",
    hinglish: "Receipt nahi bhej payi. Dobara try kariye, ya skip kariye.",
    ta: "ரசீதை அனுப்ப முடியவில்லை. மீண்டும் முயற்சிக்கவும், அல்லது தவிர்க்கவும்.",
    thanglish: "Receipt anuppa mudiyala. Thirumba try pannunga, illa skip pannunga.",
  },
  email_sent: {
    en: "Sent the receipt to your email. Thank you!",
    hi: "रसीद आपके ईमेल पर भेज दी। धन्यवाद!",
    hinglish: "Receipt aapke email pe bhej di. Thank you!",
    ta: "ரசீதை உங்கள் மின்னஞ்சலுக்கு அனுப்பினோம். நன்றி!",
    thanglish: "Receipt unga email-ku anuppitom. Nandri!",
  },
};

const PLACEHOLDERS = /\{(\w+)\}/g;

/**
 * The pack's replies with a shop's own wording laid over them: `phrases[lang][key]` replaces that language's line of that reply. A line is taken only if the
 * reply exists, it holds no {placeholder} the original lacks (the engine would leave it empty), and it is at most two sentences. Anything else is ignored,
 * so a stored line can never break a turn.
 */
export function overlayPhrases(replies: Replies, phrases: Record<string, Record<string, string>> | undefined): Replies {
  if (!phrases) return replies;
  let out: Replies | null = null;
  for (const [lang, lines] of Object.entries(phrases)) {
    for (const [key, text] of Object.entries(lines ?? {})) {
      const entry = replies[key];
      const line = typeof text === "string" ? text.trim() : "";
      if (!entry || !line || limitSentences(line) !== line) continue;
      const original = new Set([...(entry.en ?? "").matchAll(PLACEHOLDERS)].map((m) => m[1]));
      if ([...line.matchAll(PLACEHOLDERS)].some((m) => !original.has(m[1]))) continue;
      out ??= { ...replies };
      out[key] = { ...(out[key] ?? entry), [lang]: line };
    }
  }
  return out ?? replies;
}

/** Keeps the first `max` sentences. Sentences end with . ! ? or the Devanagari danda. */
export function limitSentences(text: string, max: number = SENTENCE_LIMIT): string {
  return text.trim().split(/(?<=[.!?।])\s+/).slice(0, max).join(" ");
}

/**
 * The key a language uses in `replies.json`, `slots.json` names, labels and formats. Every language has its own
 * key; a template or label missing in it falls back to English (see `renderReply`, `chipsFor`, `displayValue`).
 */
export function replyLang(lang: LangCode): LangCode {
  return lang;
}

export const hasReply = (replies: Replies, key: string): boolean => key in replies;

export function renderReply(
  replies: Replies,
  key: string,
  lang: LangCode,
  vars: Record<string, string | number> = {},
): string {
  const entry = replies[key];
  if (!entry) throw new Error(`missing reply template "${key}"`);
  const template = entry[replyLang(lang)] ?? entry.en ?? "";
  return limitSentences(template.replace(/\{(\w+)\}/g, (_, name: string) => String(vars[name] ?? "")));
}

/** Rupees with Indian digit grouping: 150000 -> "1,50,000". */
export const inr = (n: number): string => n.toLocaleString("en-IN");
