import { describe, expect, it } from "vitest";
import { describeChanges } from "@/core/changeWords";
import { loadConfig } from "@/core/config";
import { examine } from "@/core/doctor";

describe("saying what changed", () => {
  it("names the box, the line and the tool, and never prints a number or address", () => {
    const before = { agent: { sections: { talk: "Short." } }, tools: { list: [{ name: "stock", url: "https://a.example.com" }] }, data: { webhook: { whatsapp: "9876543210" } } };
    const after = {
      agent: { sections: { talk: "Warm.", identity: "" }, phrases: { en: { greet: "Hello!" } } },
      persona: { warmth: "formal" },
      tools: { list: [{ name: "booking", url: "https://a.example.com" }] },
      data: { webhook: { whatsapp: "9000000000" } },
    };
    const said = describeChanges(before, after);
    expect(said).toEqual(expect.arrayContaining(['Instructions "How it talks"', 'Counter line "Greeting" (English)', "Manner: formal", "Tool added: booking", "Tool removed: stock", "Orders: the shop's WhatsApp"]));
    expect(said.join(" ")).not.toMatch(/9000000000|9876543210|example\.com/);
    // A box saved empty is not a change.
    expect(said).not.toContain('Instructions "Who it is"');
    expect(describeChanges(after, after)).toEqual([]);
  });
});

describe("the settings check", () => {
  const facts = { env: { TOOL_ALLOWED_HOSTS: "ok.example.com" }, delivery: "never" as const };
  const find = (more: Record<string, unknown>) => examine({ ...loadConfig(), ...more } as never, "tv-retail", "TV showroom", facts);
  it("is quiet for the standard settings", () => {
    expect(find({ languages: ["en", "hi"] }).filter((f) => f.level === "red")).toEqual([]);
  });
  it("is red for what a customer would find broken", () => {
    const red = find({
      tools: { custom: true, list: [{ name: "stock", url: "https://bad.example.com/x", enabled: true, headers: [{ name: "Authorization", secret: "TOOL_SECRET_NONE" }] }] },
      data: { webhook: { enabled: true, url: "https://ok.example.com/o", email: "shop@example.com" } },
    }).filter((f) => f.level === "red").map((f) => f.text);
    expect(red.join("\n")).toContain('Tool "stock" cannot be called: bad.example.com is not an approved host.');
    expect(red.join("\n")).toContain("no setting TOOL_SECRET_NONE");
    expect(red.join("\n")).toContain("Orders cannot go by email");
  });
  it("is amber for what is only worth a look", () => {
    const got = find({ data: { webhook: { enabled: true, url: "https://ok.example.com/o" } } });
    expect(got).toContainEqual({ level: "amber", text: "Sending orders has not been tried. Send a test order." });
  });
});
