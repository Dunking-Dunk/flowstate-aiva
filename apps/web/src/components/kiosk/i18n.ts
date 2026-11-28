import type { LangCode } from "@/core/types";

/**
 * Screen chrome only (buttons, labels). What the assistant SAYS comes from the brain's
 * reply text, never from here. Tamil and Thanglish fall back to English until reviewed.
 */
const en = {
  demoData: "Demo data",
  callStaff: "Call staff",
  greetingTitle: "Namaste. How can I help you?",
  greetingSub: "Speak, type or tap. Choose your language first.",
  tapToSpeak: "Tap to speak",
  listening: "Listening",
  speaking: "Speaking",
  thinking: "Thinking",
  trySaying: "Try saying",
  typeHere: "Type here, it works without a microphone",
  orType: "Or type",
  send: "Send",
  startOver: "Start over",
  youSaid: "You said",
  iHeard: "I heard",
  privacy: "Nothing is saved after you leave. It clears after 30 s of silence.",
  details: "Your details · tap to change",
  didYouMean: "Did you mean",
  noneOfThese: "None of these? A person can help you.",
  order: "Your order",
  total: "Total",
  oneAddOn: "One add-on",
  add: "Add",
  noThanks: "No thanks",
  yesPay: "Yes, pay",
  noChange: "No, change",
  clearYes: "Only a clear “yes” continues.",
  demoNoMoney: "DEMO: no money is taken",
  simulatePay: "Simulate payment success",
  back: "Back",
  receipt: "Receipt",
  sampleReceipt: "Sample receipt, not a tax invoice",
  totalPaid: "Total paid",
  print: "Print receipt",
  phoneOptional: "WhatsApp number (optional)",
  sendReceipt: "Send receipt",
  skip: "Skip",
  sendingSimulated: "Sending is simulated in this demo. Only the last 2 digits are kept.",
  clear: "Clear",
  staffComing: "A staff member is on the way.",
  staffWait: "Please wait here. What you told me is saved, so you won’t repeat it.",
  continueAssistant: "Continue with assistant",
  forStaff: "For the staff member",
  stillThere: "Are you still there? Tap the mic or a card.",
  resetIn: (s: number) => `Starting over in ${s} s`,
  imHere: "I’m here",
  thanks: "Thank you!",
  compare: "Compare",
  choose: "Choose",
  holdCallStaff: "Hold this and call staff",
  aiAssistant: "AI assistant",
  live: "Live",
  connecting: "Connecting",
  simpleMode: "Simple mode",
  micBlocked: "Microphone is off. Please type or tap.",
};

type Strings = typeof en;

const hi: Strings = {
  ...en,
  callStaff: "स्टाफ़ को बुलाएँ",
  greetingTitle: "नमस्ते। मैं आपकी क्या मदद करूँ?",
  greetingSub: "बोलिए, लिखिए या छूइए। पहले अपनी भाषा चुनें।",
  tapToSpeak: "बोलने के लिए छूएँ",
  listening: "सुन रहे हैं",
  speaking: "बोल रहे हैं",
  trySaying: "ऐसे बोलें",
  typeHere: "यहाँ लिखें, माइक के बिना भी चलता है",
  orType: "या लिखें",
  send: "भेजें",
  startOver: "फिर से शुरू करें",
  youSaid: "आपने कहा",
  iHeard: "मैंने सुना",
  details: "आपकी जानकारी · बदलने के लिए छूएँ",
  didYouMean: "क्या आपका मतलब था",
  order: "आपका ऑर्डर",
  total: "कुल",
  noThanks: "नहीं, धन्यवाद",
  yesPay: "हाँ, भुगतान करें",
  noChange: "नहीं, बदलें",
  back: "वापस",
  skip: "छोड़ें",
  staffComing: "स्टाफ़ आ रहे हैं।",
  stillThere: "क्या आप अभी भी हैं? माइक या कार्ड छूएँ।",
  thanks: "धन्यवाद!",
};

const hinglish: Strings = {
  ...en,
  greetingTitle: "Namaste. Main aapki kya madad karun?",
  greetingSub: "Boliye, type kariye ya tap kariye. Pehle bhasha chuniye.",
  tapToSpeak: "Bolne ke liye tap karein",
  trySaying: "Aise boliye",
  typeHere: "Yahan type karein, mic ke bina bhi chalta hai",
  startOver: "Phir se shuru",
  youSaid: "Aapne kaha",
  didYouMean: "Kya aapka matlab tha",
  noThanks: "Nahi, thanks",
  yesPay: "Haan, pay karein",
  noChange: "Nahi, badlein",
  staffComing: "Staff aa rahe hain.",
  stillThere: "Kya aap abhi bhi hain? Mic ya card tap karein.",
};

export function strings(lang: LangCode): Strings {
  if (lang === "hi") return hi;
  if (lang === "hinglish") return hinglish;
  return en;
}

export type { Strings };
