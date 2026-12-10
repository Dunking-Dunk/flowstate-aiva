import type { Metadata } from "next";
import { readReceipt } from "@/modules/payment/receipts";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Your receipt", robots: { index: false, follow: false }, referrer: "no-referrer" };

const rupees = (n: number) => `₹${n.toLocaleString("en-IN")}`;

/** A receipt on the customer's own phone, opened from the code on the kiosk. The long address is the only key. */
export default async function ReceiptPage({ params }: { params: Promise<{ token: string }> }) {
  const receipt = await readReceipt((await params).token);
  if (!receipt) return <main className="mx-auto max-w-md p-8 text-center text-lg">This receipt is not there any more.</main>;
  return (
    <main className="mx-auto max-w-md p-6">
      <div className="rounded-2xl border border-gray-300 bg-white p-5">
        <h1 className="text-2xl font-bold">{receipt.shopName ?? "AIVA"}</h1>
        <p className="text-sm text-gray-500">{receipt.orderId} · {new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" }).format(receipt.createdAt)}</p>
        <ul className="mt-4">
          {receipt.lines.map((l, i) => (
            <li key={i} className="flex justify-between gap-3 border-t border-gray-200 py-3">
              <span>{l.label}{l.qty > 1 ? ` × ${l.qty}` : ""}</span>
              <span>{rupees(l.unitPrice * l.qty)}</span>
            </li>
          ))}
        </ul>
        <p className="flex justify-between border-t border-gray-300 pt-3 text-xl font-bold"><span>Total</span><span>{rupees(receipt.total)}</span></p>
        <p className={`mt-4 rounded-xl px-4 py-3 text-center font-semibold ${receipt.unpaid ? "bg-amber-100 text-amber-900" : "bg-blue-50 text-blue-900"}`}>{receipt.free ? "Nothing to pay" : receipt.unpaid ? "To be paid at the counter" : "Paid"}</p>
        <p className="mt-3 text-center text-xs text-gray-500">Not a tax invoice.</p>
      </div>
    </main>
  );
}
