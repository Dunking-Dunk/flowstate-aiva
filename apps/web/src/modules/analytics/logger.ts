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

/** Appends one JSON line. A logging failure is reported, never thrown at the customer. */
export function appendRecord(record: LogRecord, file: string = EVENTS_FILE): void {
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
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
