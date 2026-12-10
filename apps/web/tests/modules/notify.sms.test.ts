import { describe, expect, it, vi } from "vitest";
import { ReceiptNotify, smsConfig } from "@/modules/notify/providers";

const env = { MSG91_AUTH_KEY: "k-test", MSG91_TEMPLATE_ID: "t-1" };
const answers = (status: number, body: unknown) => vi.fn(async (_url: string, _init?: RequestInit) => new Response(JSON.stringify(body), { status }));
const bill = { orderId: "AIVA-123456", total: 440, message: "Your bill. Receipt: https://shop.test/r/abc" };

describe("a receipt by SMS (MSG91)", () => {
  it("is off without both values", () => {
    expect(smsConfig({})).toBeNull();
    expect(smsConfig({ MSG91_AUTH_KEY: "k-test" })).toBeNull();
    expect(smsConfig(env)).toEqual({ authKey: "k-test", templateId: "t-1" });
  });

  it("sends the template's three places to an Indian number", async () => {
    const fetcher = answers(200, { type: "success" });
    await expect(new ReceiptNotify(null, null, fetcher, smsConfig(env)).send("sms", "9876543210", bill)).resolves.toEqual({ simulated: false });
    const [url, init] = fetcher.mock.calls[0];
    expect(url).toBe("https://control.msg91.com/api/v5/flow");
    expect((init!.headers as Record<string, string>).authkey).toBe("k-test");
    expect(JSON.parse(String(init!.body))).toEqual({ template_id: "t-1", recipients: [{ mobiles: "919876543210", VAR1: "AIVA-123456", VAR2: "440", VAR3: "https://shop.test/r/abc" }] });
  });

  it("counts a refusal as final and a server fault as worth another try", async () => {
    const send = (fetcher: ReturnType<typeof answers>) => new ReceiptNotify(null, null, fetcher, smsConfig(env)).send("sms", "9876543210", bill);
    await expect(send(answers(200, { type: "error", message: "no such template" }))).rejects.toMatchObject({ status: 400 });
    await expect(send(answers(503, {}))).rejects.toMatchObject({ status: 503 });
  });

  it("is only pretended without keys", async () => {
    const fetcher = answers(200, {});
    await expect(new ReceiptNotify(null, null, fetcher, null).send("sms", "9876543210", bill)).resolves.toEqual({ simulated: true });
    expect(fetcher).not.toHaveBeenCalled();
  });
});
