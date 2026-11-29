import { describe, expect, it } from "vitest";
import { createEngine } from "@/engine";
import { createHarness } from "@/engine/testing/harness";
import { createMockPorts, MOCK_ITEMS } from "@/engine/testing/mocks";
import { digitsFromSpeech, indianMobile } from "@/core/phone";

async function atTheReceipt() {
  const ports = createMockPorts(MOCK_ITEMS);
  const engine = createEngine({ ports, defaultPack: "ticketing", newOrderId: () => "AIVA-1000" });
  const h = createHarness(engine.handleTurn, { lang: "en" });
  await h.say("Two tickets to Central");
  await h.tap("option", "single");
  await h.say("no");
  await h.tap("button", "yes");
  const r = await h.tap("button", "pay_success");
  expect(r.view.state).toBe("BILL");
  return { ports, h, first: r };
}

describe("the receipt asks for a phone number, by voice or by typing, and sends the ticket details", () => {
  it("asks for the number in words, not only a button", async () => {
    const { first } = await atTheReceipt();
    expect(first.reply.text).toMatch(/phone number/i);
  });

  it("a number said digit by digit is read back and sent only after a yes", async () => {
    const { ports, h } = await atTheReceipt();
    let r = await h.say("9 8 7 6 5 4 3 2 1 0");
    expect(r.view.state).toBe("BILL");
    expect(r.reply.text).toContain("9 8 7 6 5 4 3 2 1 0");
    expect(ports.notify.sent).toHaveLength(0); // nothing is sent on a number that might be misheard
    r = await h.say("yes");
    expect(r.view.state).toBe("END");
    expect(ports.notify.sent).toHaveLength(1);
    const sent = ports.notify.sent[0];
    expect(sent.to).toBe("9876543210");
    expect(sent.payload.message).toContain("AIVA-1000");
    expect(sent.payload.message).toContain("Single journey");
    expect(sent.payload.message).toContain("Total: Rs 80");
    expect(r.reply.text).toMatch(/receipt and your ticket details.*10/);
  });

  it("a typed number works the same way, with a phone-style spelling too", async () => {
    const { ports, h } = await atTheReceipt();
    await h.say("+91 98765-43210");
    await h.tap("button", "yes");
    expect(ports.notify.sent[0].to).toBe("9876543210");
  });

  it("number words work, and 'no' asks again instead of sending to a wrong number", async () => {
    const { ports, h } = await atTheReceipt();
    await h.say("nine eight seven six five four three two one zero");
    let r = await h.say("no");
    expect(r.view.state).toBe("BILL");
    expect(ports.notify.sent).toHaveLength(0);
    r = await h.say("double nine eight seven six five four three two one");
    expect(r.reply.text).toContain("9 9 8 7 6 5 4 3 2 1");
    await h.say("yes");
    expect(ports.notify.sent[0].to).toBe("9987654321");
  });

  it("too few digits are not sent: the customer is asked for the full number", async () => {
    const { ports, h } = await atTheReceipt();
    const r = await h.say("98765");
    expect(r.view.state).toBe("BILL");
    expect(r.reply.text).toMatch(/5 digits/);
    expect(ports.notify.sent).toHaveLength(0);
  });

  it("skipping still works", async () => {
    const { ports, h } = await atTheReceipt();
    const r = await h.tap("button", "skip_bill");
    expect(r.view.state).toBe("END");
    expect(ports.notify.sent).toHaveLength(0);
  });
});

describe("phone number parsing", () => {
  it("turns many spellings into digits", () => {
    expect(digitsFromSpeech("98765 43210")).toBe("9876543210");
    expect(digitsFromSpeech("nine eight seven six five four three two one zero")).toBe("9876543210");
    expect(digitsFromSpeech("double nine eight seven six five four three two one")).toBe("9987654321");
    expect(digitsFromSpeech("९८७६५४३२१०")).toBe("9876543210");
    expect(digitsFromSpeech("नौ आठ सात छह पांच चार तीन दो एक शून्य")).toBe("9876543210");
    expect(digitsFromSpeech("my number is 98765 43210 thanks")).toBe("9876543210");
  });

  it("accepts only a real Indian mobile number", () => {
    expect(indianMobile("9876543210")).toBe("9876543210");
    expect(indianMobile("919876543210")).toBe("9876543210");
    expect(indianMobile("09876543210")).toBe("9876543210");
    expect(indianMobile("1234567890")).toBeNull(); // does not start with 6 to 9
    expect(indianMobile("987654321")).toBeNull();
    expect(indianMobile("98765432100")).toBeNull();
  });
});

describe("a number said in words is hidden from the log and from the language model", () => {
  it("masks it", async () => {
    const { maskText } = await import("@/modules/analytics/records");
    const { maskPII } = await import("@/modules/llm/pii");
    for (const said of ["nine eight seven six five four three two one zero", "नौ आठ सात छह पांच चार तीन दो एक शून्य"]) {
      expect(maskText(said)).toBe("[number]");
      expect(maskPII(said)).toBe("[number]");
    }
    expect(maskText("two tickets to Central")).toBe("two tickets to Central");
  });
});
