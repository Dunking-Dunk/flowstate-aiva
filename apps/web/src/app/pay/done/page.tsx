import type { Metadata } from "next";

export const metadata: Metadata = { title: "Back to the kiosk", robots: { index: false, follow: false } };

/** Where the payment page sends the customer's phone. It claims nothing: only the kiosk, after asking the provider, says whether it was paid. */
export default function PayDonePage() {
  return (
    <main className="mx-auto max-w-md p-10 text-center">
      <h1 className="text-2xl font-bold">You can go back to the kiosk now.</h1>
      <p className="mt-3 text-gray-600">The screen there shows whether your payment arrived.</p>
    </main>
  );
}
