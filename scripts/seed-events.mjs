// Writes invented sample sessions to data/events.jsonl so the admin dashboard can be built
// and shown with no engine (PLAN task 1.1b). Every session id starts with "seed-".
//
// Usage:  node scripts/seed-events.mjs [--force] [--sessions 40] [--out <file>]
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const option = (name, fallback) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : fallback;
};
const out = path.resolve(option("--out", path.join(root, "data", "events.jsonl")));
const count = Number(option("--sessions", 40));

if (!Number.isInteger(count) || count < 1) {
  console.error("--sessions must be a positive whole number");
  process.exit(1);
}
if (fs.existsSync(out) && !args.includes("--force")) {
  console.error(`${out} already exists. Use --force to replace it.`);
  process.exit(1);
}

// Small seeded generator: the same sample data every run.
let seed = 42;
const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
const pick = (list) => list[Math.floor(random() * list.length)];

const STEPS = ["DISCOVER", "BROWSE", "UPSELL", "CONFIRM", "PAY", "BILL", "END"];
const CONTINUE = [0.9, 0.85, 0.8, 0.75, 0.9, 0.95]; // chance of reaching the next step
const TOTALS = { ticketing: [40, 75, 120, 150, 240], "tv-retail": [28000, 42000, 46000, 49500] };

const DETAILS = {
  ticketing: {
    destination: ["central", "central", "central", "airport", "airport", "old-fort", "university"],
    passengers: [1, 1, 2, 2, 3],
  },
  "tv-retail": {
    size: [55, 55, 55, 50, 50, 43],
    budget: [28000, 45000, 50000, 50000, 70000],
    use_case: ["cricket", "cricket", "movies", "gaming"],
  },
};

const lines = [];
const start = Date.now() - 8 * 60 * 60 * 1000;

for (let n = 1; n <= count; n++) {
  const pack = random() < 0.65 ? "ticketing" : "tv-retail";
  const base = { sessionId: `seed-${n}`, pack, lang: pick(["en", "hi", "hinglish", "hinglish"]) };
  let ts = start + Math.floor((n / count) * 7 * 60 * 60 * 1000);
  const add = (event) => lines.push(JSON.stringify({ ...base, ts: (ts += 4000), ...event }));
  const total = pick(TOTALS[pack]);
  const orderId = `AIVA-S${1000 + n}`;

  let reached = 0;
  while (reached < STEPS.length - 1 && random() < CONTINUE[reached]) reached++;

  for (let i = 0; i <= reached; i++) {
    const state = STEPS[i];
    add({ type: "turn.state", state });
    if (state === "DISCOVER") {
      const details = Object.entries(DETAILS[pack]);
      for (const [slot, values] of details) add({ type: "slot.filled", slot, value: pick(values) });
      const [slot, values] = pick(details);
      if (random() < 0.2) add({ type: "recovery.options_shown", slot });
      if (random() < 0.2) add({ type: "slot.corrected", slot, from: values[0], to: pick(values) });
    }
    if (state === "UPSELL") add({ type: "cart.updated", total, lines: 1 });
    if (state === "PAY") add({ type: "order.created", orderId, total });
    if (state === "BILL") add({ type: "payment.success", orderId });
  }
  if (reached === STEPS.length - 1) add({ type: "session.closed", reason: "completed" });
  else if (random() < 0.25) {
    add({ type: "handoff.requested" });
    add({ type: "session.closed", reason: "staff" });
  } else add({ type: "session.closed", reason: "timeout" });
}

fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, lines.join("\n") + "\n", "utf8");
console.log(`Wrote ${lines.length} sample events for ${count} sessions to ${out}`);
