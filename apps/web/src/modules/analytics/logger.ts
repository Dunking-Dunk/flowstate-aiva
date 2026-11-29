import fs from "node:fs";
import path from "node:path";
import type { EventBus } from "@/core/events";
import { DATA_DIR } from "@/core/paths";
import { maskRecord, type LogRecord } from "./records";

export const EVENTS_FILE = path.join(DATA_DIR, "events.jsonl");

function endsMidLine(file: string): boolean {
  if (!fs.existsSync(file)) return false;
  const fd = fs.openSync(file, "r");
  try {
    const { size } = fs.fstatSync(fd);
    const last = Buffer.alloc(1);
    return size > 0 && fs.readSync(fd, last, 0, 1, size - 1) === 1 && last[0] !== 0x0a;
  } finally {
    fs.closeSync(fd);
  }
}

const MAX_LOG_BYTES = (Number(process.env.EVENT_LOG_MAX_MB) || 20) * 1024 * 1024;
const CHECK_EVERY = 200; // appends between size checks
const appended = new Map<string, number>();

/** A log that grows without end fills the disk: past the limit the old log is kept once as `.1` and a new one starts. */
export function rotateIfLarge(file: string, maxBytes: number = MAX_LOG_BYTES): boolean {
  try {
    if (!fs.existsSync(file) || fs.statSync(file).size < maxBytes) return false;
    fs.renameSync(file, `${file}.1`); // replaces the previous .1
    return true;
  } catch (err) {
    console.error(`Could not rotate ${file}: ${(err as Error).message}`);
    return false;
  }
}

/** Appends one JSON line. A logging failure is reported, never thrown at the customer. */
export function appendRecord(record: LogRecord, file: string = EVENTS_FILE): void {
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const n = (appended.get(file) ?? 0) + 1;
    appended.set(file, n % CHECK_EVERY);
    if (n % CHECK_EVERY === 0) rotateIfLarge(file);
    const start = endsMidLine(file) ? "\n" : "";
    fs.appendFileSync(file, start + JSON.stringify(maskRecord(record)) + "\n", "utf8");
  } catch (err) {
    console.error(`Could not write ${file}: ${(err as Error).message}`);
  }
}

/** Logs every bus event except live partial transcripts (noisy, and raw speech). */
export function attachJsonlLogger(
  bus: EventBus,
  file: string = EVENTS_FILE,
  enabled: () => boolean = () => true,
): () => void {
  return bus.onAny((event) => {
    if (enabled() && event.type !== "speech.partial") appendRecord(event, file);
  });
}

/** Reads the log, skipping any half-written or damaged line. */
export function readRecords(file: string = EVENTS_FILE): LogRecord[] {
  if (!fs.existsSync(file)) return [];
  const records: LogRecord[] = [];
  for (const line of fs.readFileSync(file, "utf8").split("\n")) {
    if (!line.trim()) continue;
    try {
      records.push(JSON.parse(line) as LogRecord);
    } catch {
      // ignore
    }
  }
  return records;
}
