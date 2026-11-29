import { cookies } from "next/headers";
import type { ReactNode } from "react";
import { ADMIN_COOKIE, adminAllowed, adminProtected } from "@/core/adminAuth";
import LoginForm from "@/modules/admin/LoginForm";
import Sidebar from "@/modules/admin/Sidebar";

// Every admin page reads live files, so none of them may be built ahead of time.
export const dynamic = "force-dynamic";

export const metadata = { title: "AIVA Store manager" };

/** One gate for every admin page: with ADMIN_PIN set, nothing below is shown without signing in. */
export default async function AdminLayout({ children }: { children: ReactNode }) {
  const cookie = (await cookies()).get(ADMIN_COOKIE)?.value;
  if (!adminAllowed(cookie)) return <LoginForm />;
  const protectedAdmin = adminProtected();
  return (
    <div className="min-h-screen bg-[#FAFAFB] text-[#111111] md:flex">
      <Sidebar signedIn={protectedAdmin} />
      <div className="min-w-0 flex-1">
        {!protectedAdmin && (
          <p role="alert" className="border-b border-[#111111] bg-[#F4F5F7] px-6 py-3 text-[15px] font-medium md:px-10">
            No ADMIN_PIN is set, so anyone who can open this page can change the settings. Fine on this computer. Set ADMIN_PIN before
            sharing a link.
          </p>
        )}
        <main className="mx-auto max-w-[1180px] px-6 py-8 md:px-10">{children}</main>
      </div>
    </div>
  );
}
