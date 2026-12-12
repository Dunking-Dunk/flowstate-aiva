import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => undefined }) }));

/** The two new admin screens render (server side) with and without saved data, and show what the platform team needs to see. */
describe("the Agent and Tools screens", () => {
  it("the tools screen shows the switches, the approved hosts, and a saved tool with its secret state", async () => {
    const { default: ToolsConsole } = await import("@/modules/admin/ToolsConsole");
    const empty = renderToString(createElement(ToolsConsole, { shop: { id: "s", name: "Shop S" }, initial: {}, allowedHosts: [], secrets: {} }));
    expect(empty).toContain("Use this shop&#x27;s own tools");
    expect(empty).toContain("Nothing can be called until the platform team approves a host");
    expect(empty).toContain("No tools yet");

    const initial = {
      custom: true,
      list: [{
        name: "check_stock", description: "Ask the warehouse how many units are in stock.", enabled: true, method: "GET" as const, url: "https://stock.example.com/api", timeoutMs: 3000,
        headers: [{ name: "Authorization", secret: "TOOL_SECRET_STOCK", prefix: "Bearer " }],
        params: [{ name: "product", type: "string" as const, description: "the product", required: true }],
        returns: [{ path: "stock.count", label: "Units in stock" }],
      }],
    };
    const html = renderToString(createElement(ToolsConsole, { shop: { id: "s", name: "Shop S" }, initial, allowedHosts: ["stock.example.com"], secrets: { TOOL_SECRET_STOCK: false } }));
    expect(html).toContain("check_stock");
    expect(html).toContain("stock.example.com is approved.");
    expect(html).toContain("Not set on the server yet");
    expect(html).toContain("stock.count");
    expect(html).not.toMatch(/stock-key|sk-/);
  });

  it("the agent screen shows five sections, the real assembled prompt and the lines with their standard wording", async () => {
    const { default: AgentConsole } = await import("@/modules/admin/AgentConsole");
    const html = renderToString(
      createElement(AgentConsole, {
        shop: { id: "s", name: "Shop S" },
        initial: { sections: { talk: "Warm and brief." }, phrases: { en: { greet: "Welcome!" } } },
        kinds: [{ id: "tv-retail", name: "TV shop", standard: "STANDARD MANNER OF THE TV SHOP." }],
        defaults: { greet: { en: "Hello there!", hi: "Namaste", hinglish: "Namaste ji", ta: "Vanakkam", thanglish: "Vanakkam" } },
      }),
    );
    for (const label of ["Who it is", "How it talks", "How it sells", "What it never does", "What the shop knows"]) expect(html).toContain(label);
    expect(html).toContain("STANDARD MANNER OF THE TV SHOP.");
    expect(html).toContain("How you talk: Warm and brief.");
    expect(html).toContain('placeholder="Hello there!"');
    expect(html).toContain('value="Welcome!"');
    expect(html).not.toContain("Asking the budget"); // this shop's counters have no such line
  });

  it("the persona screen lists the voices and keeps the saved choices", async () => {
    const { default: PersonaConsole } = await import("@/modules/admin/PersonaConsole");
    const html = renderToString(createElement(PersonaConsole, { shop: { id: "s", name: "Shop S" }, initial: { name: "Meena", warmth: "formal", pace: "slow", voice: { sarvam: "priya" } }, face: "photoreal" }));
    expect(html).toContain('value="Meena"');
    expect(html).toContain("Priya (woman)");
    expect(html).toContain("Photoreal video");
    expect(html).toContain("Standard voice");
  });

  it("the data screen shows the mode, the retention, the consent line and the destination state", async () => {
    const { default: DataConsole } = await import("@/modules/admin/DataConsole");
    const html = renderToString(
      createElement(DataConsole, {
        shop: { id: "s", name: "Shop S" },
        initial: { save: "summary", retentionDays: 30, consentText: "We keep a short record.", webhook: { enabled: true, url: "https://orders.example.com/o", headerName: "Authorization", secret: "TOOL_SECRET_ORDERS", prefix: "Bearer " } },
        managerSaves: false,
        allowedHosts: ["orders.example.com"],
        secretSet: true,
        ready: { whatsapp: false, email: false },
      }),
    );
    expect(html).toContain("The shop manager has switched");
    expect(html).toContain('value="30"');
    expect(html).toContain("We keep a short record.");
    expect(html).toContain("orders.example.com is approved.");
    expect(html).toContain("Set on the server.");
    expect(html).toContain("Delete all conversations of Shop S");
    expect(html).not.toMatch(/sk-|k-123/);
  });
});
